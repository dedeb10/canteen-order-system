package com.canteen.service;

import java.sql.SQLException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import com.canteen.config.SessionIdentity;
import com.canteen.entity.Account.Role;
import com.canteen.entity.Schedule.Day;
import com.canteen.exception.ApiException;
import com.canteen.mapper.AccountMapper;
import com.canteen.mapper.CapacityMapper;
import com.canteen.vo.CatalogVO;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.NestedRuntimeException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.ConnectionHolder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionTimedOutException;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class ScheduleTransactions {
    // JDBC 以整秒向上取整。预留取整误差及提交、回滚和响应时间。
    private static final long FINISH_MS = 1500;
    private final long borrowMillis;
    private final Semaphore writers;
    private final PlatformTransactionManager manager;
    private final JdbcTemplate jdbc;
    private final AccountMapper accounts;
    private final CapacityMapper capacity;

    public ScheduleTransactions(PlatformTransactionManager manager, JdbcTemplate jdbc,
                                AccountMapper accounts, CapacityMapper capacity,
                                @Value("${spring.datasource.hikari.maximum-pool-size:10}") int poolSize,
                                @Value("${spring.datasource.hikari.connection-timeout}") long borrowMillis) {
        // 同一天的锁等待不能占光连接，否则连 Session 写回和到期扫描都无法进行。
        this.writers = new Semaphore(Math.max(1, poolSize - 2), true);
        this.borrowMillis = borrowMillis;
        this.manager = manager;
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.capacity = capacity;
    }

    public static long deadline() {
        return System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
    }

    private static long remaining(long deadline) {
        return TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime()) - FINISH_MS;
    }

    public <T> T write(long deadline, Supplier<T> action) {
        long wait = remaining(deadline) - borrowMillis;
        try {
            if (wait <= 0 || !writers.tryAcquire(Math.min(wait, borrowMillis), TimeUnit.MILLISECONDS)) {
                throw ApiException.busy();
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw ApiException.busy();
        }
        try {
            return writeWithRetry(deadline, action);
        } finally {
            writers.release();
        }
    }

    private <T> T writeWithRetry(long deadline, Supplier<T> action) {
        for (int attempt = 0; ; attempt++) {
            if (remaining(deadline) < borrowMillis) {
                throw ApiException.busy();
            }
            var tx = new TransactionTemplate(manager);
            tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
            tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            var outcome = new Outcome();
            try {
                return tx.execute(status -> {
                    TransactionSynchronizationManager.registerSynchronization(outcome);
                    return execute(deadline, action);
                });
            } catch (CannotCreateTransactionException ex) {
                throw ApiException.busy();
            } catch (RuntimeException ex) {
                // 提交结果未知时不能重试，也不能向客户端宣称已回滚。
                if (!outcome.rolledBack) {
                    throw ex;
                }
                // MyBatis 可能将 JDBC 或 Spring 超时包装为 MyBatisSystemException。
                if (ex instanceof NestedRuntimeException nested && (nested.contains(QueryTimeoutException.class)
                        || nested.contains(TransactionTimedOutException.class))) {
                    throw ApiException.busy();
                }
                if (!lockConflict(ex)) {
                    throw ex;
                }
                if (attempt == 2) {
                    throw ApiException.busy();
                }
                try {
                    var random = ThreadLocalRandom.current();
                    int delay = attempt == 0 ? random.nextInt(20, 51) : random.nextInt(50, 151);
                    if (remaining(deadline) < delay + borrowMillis) {
                        throw ApiException.busy();
                    }
                    Thread.sleep(delay);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw ApiException.busy();
                }
            }
        }
    }

    private static class Outcome implements TransactionSynchronization {
        private boolean rolledBack;

        @Override
        public void afterCompletion(int status) {
            rolledBack = status == STATUS_ROLLED_BACK;
        }
    }

    private <T> T execute(long deadline, Supplier<T> action) {
        // 事务已取到连接。按实际剩余时间设置 Spring 和 MyBatis 共用的 SQL 截止时间。
        long millis = remaining(deadline);
        if (millis < 1000) {
            throw ApiException.busy();
        }
        var holder = (ConnectionHolder) TransactionSynchronizationManager.getResource(jdbc.getDataSource());
        holder.setTimeoutInMillis(millis);
        T result = withLockTimeout(action, Math.min(2, millis / 1000));
        // 最后一条 SQL 之后 Spring 不会主动核对超时，必须在 JDBC commit 前否决过期提交。
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void beforeCommit(boolean readOnly) {
                if (remaining(deadline) <= 0) {
                    throw ApiException.busy();
                }
                holder.getTimeToLiveInMillis();
            }
        });
        return result;
    }

    private <T> T withLockTimeout(Supplier<T> action, long seconds) {
        return jdbc.execute((ConnectionCallback<T>) connection -> {
            try (var statement = connection.createStatement()) {
                statement.setQueryTimeout(1);
                int original;
                try (var row = statement.executeQuery("SELECT @@SESSION.innodb_lock_wait_timeout")) {
                    row.next();
                    original = row.getInt(1);
                }
                statement.execute("SET SESSION innodb_lock_wait_timeout = " + seconds);
                try {
                    return action.get();
                } finally {
                    statement.execute("SET SESSION innodb_lock_wait_timeout = " + original);
                }
            }
        });
    }

    private static boolean lockConflict(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sql && (sql.getErrorCode() == 1205 || sql.getErrorCode() == 1213)) {
                return true;
            }
        }
        return false;
    }

    // 账号共享锁与 M1 改权的账号排他锁互斥，包括成功命令重放。
    public void authorize(SessionIdentity actor, Long managedStall) {
        var account = accounts.share(actor.id());
        if (account == null || !account.enabled() || account.role() != actor.role()
                || account.sessionRevision() != actor.revision()) {
            throw ApiException.loginFailed();
        }
        if (managedStall == null) {
            if (account.role() != Role.STUDENT) {
                throw ApiException.denied();
            }
        } else if (account.role() != Role.ADMIN && (account.role() != Role.STAFF
                || !accounts.stalls(actor.id()).contains(managedStall))) {
            throw ApiException.denied();
        }
    }

    public CatalogVO.Stall lock(Day day, boolean requireOpen) {
        long canteenId = require(capacity.canteenId(day.stallId()));
        boolean open = require(capacity.shareCanteen(canteenId));
        var stall = require(capacity.shareStall(day.stallId()));
        if (requireOpen && (!open || !stall.enabled())) {
            throw ApiException.notFound();
        }
        lockDay(day);
        return stall;
    }

    public void lockDay(Day day) {
        capacity.ensureDay(day);
        capacity.lockDay(day);
    }

    static <T> T require(T value) {
        if (value == null) {
            throw ApiException.notFound();
        }
        return value;
    }

    static void changed(int rows) {
        if (rows != 1) {
            throw new IllegalStateException("排程写入行数异常，需检查资源一致性");
        }
    }

    static void checkVersion(long current, long expected) {
        if (current != expected) {
            throw ApiException.versionConflict();
        }
    }
}

package com.canteen.service;

import java.sql.SQLException;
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
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionTimedOutException;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class ScheduleTransactions {
    private final PlatformTransactionManager manager;
    private final JdbcTemplate jdbc;
    private final AccountMapper accounts;
    private final CapacityMapper capacity;

    public ScheduleTransactions(PlatformTransactionManager manager, JdbcTemplate jdbc,
                                AccountMapper accounts, CapacityMapper capacity) {
        this.manager = manager;
        this.jdbc = jdbc;
        this.accounts = accounts;
        this.capacity = capacity;
    }

    public static long deadline() {
        return System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
    }

    public <T> T write(long deadline, Supplier<T> action) {
        for (int attempt = 0; ; attempt++) {
            long seconds = TimeUnit.NANOSECONDS.toSeconds(deadline - System.nanoTime());
            if (seconds < 1) {
                throw ApiException.busy();
            }
            var tx = new TransactionTemplate(manager);
            tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
            tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            tx.setTimeout((int) seconds);
            try {
                return tx.execute(status -> withLockTimeout(action, Math.min(2, seconds)));
            } catch (TransactionTimedOutException | QueryTimeoutException ex) {
                // JDBC 可能先于 InnoDB 取消语句，事务回滚后按超时返回，不再重试。
                throw ApiException.busy();
            } catch (RuntimeException ex) {
                // 事务模板已完成整笔回滚，才可重取锁和快照。通信错误不能视为已回滚。
                if (!lockConflict(ex)) {
                    throw ex;
                }
                if (attempt == 2) {
                    throw ApiException.busy();
                }
                try {
                    var random = ThreadLocalRandom.current();
                    Thread.sleep(attempt == 0 ? random.nextInt(20, 51) : random.nextInt(50, 151));
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw ApiException.busy();
                }
            }
        }
    }

    private <T> T withLockTimeout(Supplier<T> action, long seconds) {
        return jdbc.execute((ConnectionCallback<T>) connection -> {
            try (var statement = connection.createStatement()) {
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

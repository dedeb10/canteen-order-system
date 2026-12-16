package com.canteen;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import com.canteen.exception.ApiException;
import com.canteen.service.OrderLifecycle;
import com.canteen.service.ScheduleTransactions;
import org.apache.ibatis.executor.Executor;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Intercepts;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.plugin.Signature;
import org.apache.ibatis.session.ResultHandler;
import org.apache.ibatis.session.RowBounds;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.datasource.ConnectionHolder;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

class M2TransactionTest extends M2HttpSupport {
    @Autowired SqlSessionFactory factory;
    @Autowired DataSource dataSource;
    @Autowired OrderLifecycle lifecycle;
    @Autowired ScheduleTransactions transactions;
    private final Probe probe = new Probe();

    @BeforeAll
    void installProbe() {
        factory.getConfiguration().addInterceptor(probe);
    }

    @AfterEach
    void resetProbe() {
        probe.reset();
    }

    @FunctionalInterface
    interface Hook {
        void run(String method) throws Exception;
    }

    // 在真实 MyBatis 执行边界同步或注入失败，生产代码无需测试开关。
    @Intercepts({
            @Signature(type = Executor.class, method = "update", args = {MappedStatement.class, Object.class}),
            @Signature(type = Executor.class, method = "query", args = {
                    MappedStatement.class, Object.class, RowBounds.class, ResultHandler.class})
    })
    static class Probe implements Interceptor {
        volatile Hook before;
        volatile Hook after;
        volatile boolean pauseScan;

        void reset() {
            before = null;
            after = null;
            pauseScan = false;
        }

        @Override
        public Object intercept(Invocation invocation) throws Throwable {
            String id = ((MappedStatement) invocation.getArgs()[0]).getId();
            if (pauseScan && id.endsWith("OrderMapper.due")) {
                return List.of();
            }
            Hook enter = before;
            Hook exit = after;
            if (enter != null) {
                enter.run(id);
            }
            var result = invocation.proceed();
            if (exit != null) {
                exit.run(id);
            }
            return result;
        }
    }

    private void failAfter(String method) {
        probe.after = id -> {
            if (id.endsWith(method)) {
                throw ApiException.conflict("验收故障注入");
            }
        };
    }

    private List<Map<String, Object>> resources() {
        var rows = new ArrayList<Map<String, Object>>();
        for (String table : List.of("orders", "order_item", "menu_item", "pickup_slot", "prep_batch",
                "batch_item", "command_record")) {
            rows.addAll(jdbc.queryForList("SELECT * FROM " + table + " ORDER BY 1,2,3"));
        }
        return rows;
    }

    @Test
    void missingShiftRejectsTheWholeCartAndRepeatedOffersLeaveNoWrites() {
        String date = day();
        var rice = item(menu(date, riceVariant, 1200, 20), 1, 1200);
        var broth = item(menu(date, soupVariant, 300, 20), 1, 300);
        shift(date, wok, "11:30", "12:30");
        var early = slot(date, "12:00", "12:05", 2);
        var small = slot(date, "12:05", "12:10", 1);
        var later = slot(date, "12:10", "12:15", 2);
        var last = slot(date, "12:15", "12:20", 2);
        var cart = cart(date, rice, broth);
        var body = order(later, rice, broth);
        var key = key();
        var before = resources();
        assertThat(alice.post(OFFERS, cart).ok().at("/2/reasonCode").asText()).isEqualTo("NO_PLAN");
        alice.command(ORDERS, body, key).error(409, "NO_PLAN");
        assertThat(resources()).usingRecursiveComparison().isEqualTo(before);

        shift(date, soup, "12:00", "12:30");
        var offers = alice.post(OFFERS, cart).ok();
        assertThat(offers.at("/0/slot/id").asText()).isEqualTo(id(early));
        assertThat(offers.at("/0/reasonCode").asText()).isEqualTo("NO_PLAN");
        assertThat(offers.at("/1/reasonCode").asText()).isEqualTo("SLOT_FULL");
        assertThat(offers.at("/2/canBook").asBoolean()).isTrue();
        assertThat(offers.at("/3/canBook").asBoolean()).isTrue();
        assertThat(alice.post(OFFERS, cart).ok()).isEqualTo(offers);
        var full = alice.command(ORDERS, order(small, rice, broth)).error(409, "SLOT_FULL");
        assertThat(full.path("alternativeSlotIds")).isEqualTo(json.valueToTree(List.of(id(later), id(last))));
        assertThat(resources()).usingRecursiveComparison().isEqualTo(before);
        alice.command(ORDERS, body, key).ok();
        assertThat(slotQty(later)).isEqualTo(2);
    }

    @ParameterizedTest
    @ValueSource(strings = {"OrderMapper.takeMenu", "OrderMapper.takeSlot", "BatchMapper.insert",
            "BatchMapper.allocate", "CommandMapper.complete"})
    void failureAfterEachReservationWriteRollsBackEverything(String method) {
        var m = meal();
        alice.command(ORDERS, order(m.slot(), rice(m, 3))).ok();
        var input = order(m.slot(), rice(m, 3), item(m.broth(), 1, 300));
        var before = resources();
        var key = key();
        failAfter(method);
        bob.command(ORDERS, input, key).error(409, "STATE_CHANGED");
        probe.reset();
        assertThat(resources()).usingRecursiveComparison().isEqualTo(before);
        bob.command(ORDERS, input, key).ok();
        assertThat(occupied(m.rice())).isEqualTo(6);
        assertThat(slotQty(m.slot())).isEqualTo(7);
    }

    @Test
    void failureAfterReleasingAllocationRestoresOrderSlotMenuAndBothBatchVersions() {
        var m = meal();
        String id = id(alice.command(ORDERS, order(m.slot(), rice(m, 2), item(m.broth(), 1, 300))).ok());
        bob.command(ORDERS, order(m.slot(), rice(m, 2))).ok();
        var before = resources();
        String key = key();
        failAfter("BatchMapper.afterRelease");
        alice.command(cancel(id), V0, key).error(409, "STATE_CHANGED");
        probe.reset();
        assertThat(resources()).usingRecursiveComparison().isEqualTo(before);
        alice.command(cancel(id), V0, key).ok();
        assertThat(occupied(m.rice())).isEqualTo(2);
        assertThat(slotQty(m.slot())).isEqualTo(2);
    }

    @ParameterizedTest
    @ValueSource(strings = {"/cancel", "/start"})
    void forceBothSerialOrdersBeforeRacingCancelAndStart(String first) throws Exception {
        var meal = meal();
        var id = id(alice.command(ORDERS, order(meal.slot(), rice(meal, 1))).ok());
        confirm(id);
        long batch = batch(meal);
        var bothReady = new CyclicBarrier(2);
        var firstLocked = new CountDownLatch(1);
        var events = new CopyOnWriteArrayList<String>();
        probe.before = method -> {
            if (method.endsWith("CapacityMapper.ensureDay")) {
                bothReady.await(5, SECONDS);
                if (!route().endsWith(first)) {
                    assertThat(firstLocked.await(5, SECONDS)).isTrue();
                }
            }
        };
        probe.after = method -> {
            if (method.endsWith("CapacityMapper.lockDay")) {
                String action = route().endsWith("/cancel") ? "/cancel" : "/start";
                events.add("locked " + action);
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        events.add("committed " + action);
                    }
                });
                firstLocked.countDown();
            }
        };
        var cmd = Map.of("version", 1);
        var replies = race(() -> alice.command(cancel(id), cmd), () -> staff.command(start(batch), cmd));
        probe.reset();
        winner(replies, "VERSION_CONFLICT");
        boolean cancelled = first.equals("/cancel");
        assertThat(events.getFirst()).isEqualTo("locked " + first);
        assertThat(events).hasSize(3).contains("committed " + first);
        assertThat(replies.getFirst().status()).isEqualTo(cancelled ? 200 : 409);
        assertThat(value("SELECT state FROM orders WHERE id=?", id)).isEqualTo(cancelled ? "CANCELLED" : "PREPARING");
        assertThat(value("SELECT state FROM prep_batch WHERE id=?", batch)).isEqualTo(cancelled ? "CLOSED" : "STARTED");
        assertThat(occupied(meal.rice())).isEqualTo(cancelled ? 0 : 1);
        System.out.println("M2 C12 " + events);
    }

    private static String route() {
        var request = (ServletRequestAttributes) RequestContextHolder.currentRequestAttributes();
        return request.getRequest().getRequestURI();
    }

    @Test
    void heldDayBlocksSameDayButAnotherStallCanCommitInSameCanteen() throws Exception {
        var m = meal();
        var waiting = new CountDownLatch(1);
        probe.before = method -> {
            if (method.endsWith("CapacityMapper.ensureDay") && route().startsWith("/api/v1" + path + "/")) {
                waiting.countDown();
            }
        };
        try (var pool = Executors.newFixedThreadPool(2); var connection = dataSource.getConnection()) {
            connection.setAutoCommit(false);
            try (var lock = connection.prepareStatement(
                    "SELECT * FROM stall_day WHERE stall_id=? AND service_date=? FOR UPDATE")) {
                lock.setString(1, stall);
                lock.setString(2, m.date());
                assertThat(lock.executeQuery().next()).isTrue();
                var body = slotBody(m.date(), "14:00", "15:00", 2);
                var blocked = pool.submit(() -> staff.post(path + "/slots", body));
                assertThat(waiting.await(3, SECONDS)).isTrue();
                var otherStall = pool.submit(() -> admin.post(staffPath(other) + "/slots", body));
                assertThat(otherStall.get(2, SECONDS).ok().path("stallId").asText()).isEqualTo(other);
                assertThat(blocked.isDone()).isFalse();
                connection.commit();
                blocked.get(5, SECONDS).ok();
            } finally {
                connection.rollback();
            }
        }
    }

    @Test
    void simultaneousCommandsFinishWithinOneBudgetEvenWhenDayLockSaturatesPool() throws Exception {
        var m = meal();
        var input = order(m.slot(), rice(m, 1));
        var clients = new ArrayList<Client>();
        for (int i = 0; i < 16; i++) {
            clients.add(client("STUDENT", null));
        }
        var before = resources();
        var gate = new CyclicBarrier(clients.size());
        var calls = new ArrayList<Future<Reply>>();
        try (var pool = Executors.newFixedThreadPool(clients.size());
             var connection = dataSource.getConnection();
             var lock = connection.prepareStatement(
                     "SELECT * FROM stall_day WHERE stall_id=? AND service_date=? FOR UPDATE")) {
            connection.setAutoCommit(false);
            lock.setString(1, stall);
            lock.setString(2, m.date());
            assertThat(lock.executeQuery().next()).isTrue();
            for (var client : clients) {
                calls.add(pool.submit(() -> {
                    gate.await(5, SECONDS);
                    long start = System.nanoTime();
                    var reply = client.command(ORDERS, input);
                    assertThat(System.nanoTime() - start).isLessThan(SECONDS.toNanos(8));
                    return reply;
                }));
            }
            for (var call : calls) {
                call.get(10, SECONDS).error(503, "RESOURCE_BUSY");
            }
            connection.rollback();
        }
        assertThat(resources()).usingRecursiveComparison().isEqualTo(before);
    }

    @Test
    void poolExhaustionBeforeSessionLookupReturnsBusyWithoutReserving() throws Exception {
        var m = meal();
        var input = order(m.slot(), rice(m, 1));
        var key = key();
        var before = resources();
        var held = new ArrayList<java.sql.Connection>();
        try {
            int size = dataSource.unwrap(com.zaxxer.hikari.HikariDataSource.class).getMaximumPoolSize();
            for (int i = 0; i < size; i++) {
                held.add(dataSource.getConnection());
            }
            long start = System.nanoTime();
            alice.command(ORDERS, input, key).error(503, "RESOURCE_BUSY");
            assertThat(System.nanoTime() - start).isLessThan(SECONDS.toNanos(8));
        } finally {
            for (var connection : held) {
                connection.close();
            }
        }
        assertThat(resources()).usingRecursiveComparison().isEqualTo(before);
        alice.command(ORDERS, input, key).ok();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void springSqlDeadlineAfterInventoryWriteRollsBackTheWholeCommand(boolean slowQuery) {
        var m = meal();
        var input = order(m.slot(), rice(m, 1));
        var before = resources();
        var key = key();
        probe.after = method -> {
            if (method.endsWith("OrderMapper.takeMenu")) {
                var holder = (ConnectionHolder) TransactionSynchronizationManager.getResource(dataSource);
                assertThat(holder.hasTimeout()).isTrue();
                if (slowQuery) {
                    jdbc.execute("DO SLEEP(10)");
                } else {
                    holder.setTimeoutInMillis(0);
                }
            }
        };
        long start = System.nanoTime();
        alice.command(ORDERS, input, key).error(503, "RESOURCE_BUSY");
        assertThat(System.nanoTime() - start).isLessThan(SECONDS.toNanos(8));
        probe.reset();
        assertThat(resources()).usingRecursiveComparison().isEqualTo(before);
        alice.command(ORDERS, input, key).ok();
    }

    @Test
    void expiredBeforeCommitRollsBackEvenAfterSuccessfulReceiptWrite() {
        var m = meal();
        var input = order(m.slot(), rice(m, 1));
        var key = key();
        var before = resources();
        var outcomes = new CopyOnWriteArrayList<Integer>();
        probe.after = method -> {
            if (method.endsWith("CommandMapper.complete")) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void beforeCommit(boolean readOnly) {
                        // 模拟最后一次 SQL 后的阻塞，此时已经没有下一次查询来触发超时检查。
                        try {
                            Thread.sleep(6700);
                        } catch (InterruptedException ex) {
                            Thread.currentThread().interrupt();
                            throw new AssertionError(ex);
                        }
                    }

                    @Override
                    public void afterCompletion(int status) {
                        outcomes.add(status);
                    }
                });
            }
        };
        long start = System.nanoTime();
        alice.command(ORDERS, input, key).error(503, "RESOURCE_BUSY");
        assertThat(System.nanoTime() - start).isLessThan(SECONDS.toNanos(8));
        probe.reset();
        assertThat(outcomes).containsExactly(TransactionSynchronization.STATUS_ROLLED_BACK);
        assertThat(resources()).usingRecursiveComparison().isEqualTo(before);
        var created = alice.command(ORDERS, input, key).ok();
        assertThat(alice.command(ORDERS, input, key).ok()).isEqualTo(created);
        assertThat(slotQty(m.slot())).isOne();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void realLockTimeoutExhaustsBudgetAndRestoresConnectionSettings(boolean jdbcFirst) throws Exception {
        var m = meal();
        int baseline = (int) number("SELECT @@SESSION.innodb_lock_wait_timeout");
        var key = key();
        var input = order(m.slot(), rice(m, 1));
        var attempts = new AtomicInteger();
        probe.before = method -> {
            if (method.endsWith("CapacityMapper.ensureDay")) {
                attempts.incrementAndGet();
            }
        };
        try (var connection = dataSource.getConnection();
             var lock = connection.prepareStatement(
                     "SELECT * FROM stall_day WHERE stall_id=? AND service_date=? FOR UPDATE")) {
            connection.setAutoCommit(false);
            lock.setString(1, stall);
            lock.setString(2, m.date());
            assertThat(lock.executeQuery().next()).isTrue();
            var configuration = factory.getConfiguration();
            Integer originalTimeout = configuration.getDefaultStatementTimeout();
            try {
                // 让 JDBC 在 InnoDB 的两秒等待上限前取消同一条日锁语句。
                if (jdbcFirst) {
                    configuration.setDefaultStatementTimeout(1);
                }
                alice.command(ORDERS, input, key).error(503, "RESOURCE_BUSY");
            } finally {
                configuration.setDefaultStatementTimeout(originalTimeout);
                connection.rollback();
            }
        }
        probe.reset();
        assertThat(attempts.get()).isEqualTo(jdbcFirst ? 1 : 3);
        assertThat(number("SELECT COUNT(*) FROM command_record WHERE request_key=?", key)).isZero();
        assertThat(slotQty(m.slot())).isZero();
        var pool = new ArrayList<java.sql.Connection>();
        try {
            for (int i = 0; i < 10; i++) {
                var connection = dataSource.getConnection();
                pool.add(connection);
                try (var statement = connection.createStatement();
                     var row = statement.executeQuery("SELECT @@SESSION.innodb_lock_wait_timeout")) {
                    assertThat(row.next()).isTrue();
                    assertThat(row.getInt(1)).isEqualTo(baseline);
                }
            }
        } finally {
            for (var connection : pool) {
                connection.close();
            }
        }
        alice.command(ORDERS, input, key).ok();
    }

    @Test
    void realInnoDbDeadlockRollsBackOneVictimAndRetriesItOnce() throws Exception {
        var m = meal();
        var bothLocked = new CyclicBarrier(2);
        var deadlocks = new AtomicInteger();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var one = pool.submit(() -> reverseLocks(m.rice(), m.broth(), bothLocked, deadlocks));
            var two = pool.submit(() -> reverseLocks(m.broth(), m.rice(), bothLocked, deadlocks));
            assertThat(one.get(10, SECONDS) + two.get(10, SECONDS)).isEqualTo(3);
        }
        assertThat(deadlocks.get()).isOne();
        assertThat(number("SELECT quota FROM menu_item WHERE id=?", m.rice())).isEqualTo(22);
        assertThat(number("SELECT quota FROM menu_item WHERE id=?", m.broth())).isEqualTo(22);
    }

    // 仅在测试内故意反序锁定两个新菜单项，验证 InnoDB 真实选出一个死锁牺牲者。
    private int reverseLocks(String one, String two, CyclicBarrier barrier, AtomicInteger deadlocks) {
        var attempts = new AtomicInteger();
        return transactions.write(ScheduleTransactions.deadline(), () -> {
            var increment = "UPDATE menu_item SET quota=quota+1 WHERE id=?";
            jdbc.update(increment, one);
            if (attempts.incrementAndGet() == 1) {
                try {
                    barrier.await(2, SECONDS);
                } catch (Exception ex) {
                    throw new AssertionError(ex);
                }
            }
            try {
                jdbc.update(increment, two);
            } catch (org.springframework.dao.DataAccessException ex) {
                if (ex.getMostSpecificCause() instanceof java.sql.SQLException sql && sql.getErrorCode() == 1213) {
                    deadlocks.incrementAndGet();
                }
                throw ex;
            }
            return attempts.get();
        });
    }

    @Test
    void mysqlDeadlockSignalAfterWritesRetriesOnlyInANewTransaction() {
        var m = meal();
        var outcomes = new CopyOnWriteArrayList<Integer>();
        probe.after = method -> {
            if (method.endsWith("OrderMapper.takeSlot")) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int status) {
                        outcomes.add(status);
                    }
                });
                if (outcomes.isEmpty()) {
                    jdbc.execute("SIGNAL SQLSTATE '40001' SET MYSQL_ERRNO=1213, MESSAGE_TEXT='M2 test deadlock'");
                }
            }
        };
        alice.command(ORDERS, order(m.slot(), rice(m, 1))).ok();
        probe.reset();
        assertThat(outcomes).containsExactly(TransactionSynchronization.STATUS_ROLLED_BACK,
                TransactionSynchronization.STATUS_COMMITTED);
        assertThat(number("SELECT COUNT(*) FROM orders WHERE slot_id=?", id(m.slot()))).isOne();
        assertThat(slotQty(m.slot())).isOne();
    }

    @Test
    void mixedBatchRejectsStartUntilRecoveryThenStartsExactlyOnce() {
        var m = meal();
        String a = id(alice.command(ORDERS, order(m.slot(), rice(m, 1), item(m.broth(), 1, 300))).ok());
        String b = id(bob.command(ORDERS, order(m.slot(), rice(m, 1))).ok());
        confirm(a);
        long batch = batch(m);
        var start = start(batch);
        var v2 = Map.of("version", 2);
        staff.command(start, v2).error(409, "BATCH_HAS_HELD");
        assertThat(number("SELECT version FROM prep_batch WHERE id=? AND started_at IS NULL", batch)).isEqualTo(2);
        probe.pauseScan = true;
        makeDue(b);
        staff.command(start, v2).error(409, "VERSION_CONFLICT");
        assertThat(value("SELECT cancel_reason FROM orders WHERE id=?", b)).isEqualTo("EXPIRED");
        String key = key();
        var v3 = Map.of("version", 3);
        var receipt = staff.command(start, v3, key).ok();
        assertThat(receipt.path("paidQty").asInt()).isOne();
        assertThat(receipt.path("heldQty").asInt(-1)).isZero();
        assertThat(receipt.path("version").asInt()).isEqualTo(4);
        assertThat(receipt.path("state").asText()).isEqualTo("STARTED");
        assertThat(staff.command(start, v3, key).ok()).isEqualTo(receipt);
        staff.command(start, v3).error(409, "VERSION_CONFLICT");
        staff.command(start, Map.of("version", 4)).error(409, "STATE_CHANGED");
        var preparing = alice.get(ORDERS + "/" + a).ok();
        assertThat(preparing.path("startedAt")).isEqualTo(receipt.path("startedAt"));
        alice.command(cancel(a), v2).error(409, "STATE_CHANGED");
        long second = number("SELECT id FROM prep_batch WHERE slot_id=? AND variant_id=?", id(m.slot()), soupVariant);
        staff.command(start(second), Map.of("version", 1)).ok();
        assertThat(alice.get(ORDERS + "/" + a).ok()).isEqualTo(preparing);
        assertThat(occupied(m.rice())).isOne();
    }

    private void makeDue(String orderId) {
        jdbc.update("""
                UPDATE orders SET created_at=CURRENT_TIMESTAMP(3)-INTERVAL 60 SECOND,hold_until=CURRENT_TIMESTAMP(3)
                WHERE id=?
                """, orderId);
    }

    @Test
    void realShortHoldExpiresAndFreesSharedTimeForReuse() {
        var m = meal(4, 4, "11:54");
        String a = id(alice.command(ORDERS, order(m.slot(), rice(m, 2))).ok());
        String b = id(bob.command(ORDERS, order(m.slot(), rice(m, 2))).ok());
        long batch = batch(m);
        alice.command(cancel(a), V0).ok();
        jdbc.update("UPDATE orders SET hold_until=CURRENT_TIMESTAMP(3)+INTERVAL 1 SECOND WHERE id=?", b);
        await().atMost(Duration.ofSeconds(6)).untilAsserted(() ->
                assertThat(value("SELECT cancel_reason FROM orders WHERE id=?", b)).isEqualTo("EXPIRED"));
        assertThat(occupied(m.rice())).isZero();
        assertThat(slotQty(m.slot())).isZero();
        assertThat(value("SELECT state FROM prep_batch WHERE id=?", batch)).isEqualTo("CLOSED");
        alice.command(ORDERS, order(m.slot(), rice(m, 4))).ok();
        assertThat(batch(m)).isNotEqualTo(batch);
    }

    @RepeatedTest(20)
    void twoSweepersAndCancelReleaseAnExpiredOrderOnlyOnce() throws Exception {
        probe.pauseScan = true;
        var m = meal(1, 1, "11:54");
        String orderId = id(alice.command(ORDERS, order(m.slot(), rice(m, 1))).ok());
        makeDue(orderId);
        var barrier = new CyclicBarrier(3);
        try (var pool = Executors.newFixedThreadPool(3)) {
            var first = pool.submit(() -> expire(barrier, orderId));
            var second = pool.submit(() -> expire(barrier, orderId));
            barrier.await(5, SECONDS);
            alice.command(cancel(orderId), V0).error(409, "VERSION_CONFLICT");
            first.get(5, SECONDS);
            second.get(5, SECONDS);
        }
        assertThat(value("SELECT cancel_reason FROM orders WHERE id=?", orderId)).isEqualTo("EXPIRED");
        assertThat(number("SELECT version FROM orders WHERE id=?", orderId)).isOne();
        assertThat(number("SELECT version FROM menu_item WHERE id=?", m.rice())).isEqualTo(2);
        assertThat(slotQty(m.slot())).isZero();
    }

    private boolean expire(CyclicBarrier gate, String orderId) throws Exception {
        gate.await(5, SECONDS);
        lifecycle.expire(Long.parseLong(orderId), ScheduleTransactions.deadline());
        return true;
    }

    @Test
    void quoteStaysConservativeButSameDayCommandReclaimsExpiredOrder() {
        probe.pauseScan = true;
        var m = meal(1, 1, "11:54");
        var input = order(m.slot(), rice(m, 1));
        String old = id(alice.command(ORDERS, input).ok());
        makeDue(old);
        bob.post(OFFERS, cart(m.date(), rice(m, 1))).error(409, "MENU_SHORTAGE");
        assertThat(occupied(m.rice())).isOne();
        bob.command(ORDERS, input).ok();
        assertThat(value("SELECT cancel_reason FROM orders WHERE id=?", old)).isEqualTo("EXPIRED");
        assertThat(occupied(m.rice())).isOne();
        assertThat(number("SELECT version FROM menu_item WHERE id=?", m.rice())).isEqualTo(3);
    }
}

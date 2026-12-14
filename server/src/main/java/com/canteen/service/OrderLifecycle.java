package com.canteen.service;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import com.canteen.entity.Schedule.Batch;
import com.canteen.entity.Schedule.Day;
import com.canteen.exception.ApiException;
import com.canteen.mapper.BatchMapper;
import com.canteen.mapper.BatchMapper.Share;
import com.canteen.mapper.CapacityMapper;
import com.canteen.mapper.CatalogMapper;
import com.canteen.mapper.OrderMapper;
import com.canteen.mapper.OrderMapper.OrderRow;
import com.canteen.vo.ReservationVO.StartedBatch;
import org.springframework.stereotype.Service;

import static com.canteen.service.ScheduleTransactions.*;
import static com.canteen.vo.ReservationVO.OrderState.*;

@Service
public class OrderLifecycle {
    private final OrderMapper orders;
    private final BatchMapper batches;
    private final CatalogMapper catalog;
    private final CapacityMapper capacity;
    private final ScheduleTransactions transactions;

    public OrderLifecycle(OrderMapper orders, BatchMapper batches, CatalogMapper catalog,
                          CapacityMapper capacity, ScheduleTransactions transactions) {
        this.orders = orders;
        this.batches = batches;
        this.catalog = catalog;
        this.capacity = capacity;
        this.transactions = transactions;
    }

    public void expire(long orderId, long deadline) {
        transactions.write(deadline, () -> {
            var day = require(orders.day(orderId));
            transactions.lock(day, false);
            var order = require(orders.lock(orderId));
            var now = capacity.now();
            if (order.state() == PENDING_PAYMENT && !order.holdUntil().isAfter(now)) {
                release(order, now, "EXPIRED");
            }
            return null;
        });
    }

    void cancel(long studentId, long orderId, long version, Day day) {
        var order = require(orders.lock(orderId));
        if (order.studentId() != studentId || !order.day().equals(day)) {
            throw ApiException.notFound();
        }
        var now = checkDue(day);
        checkVersion(order.version(), version);
        if (order.state() != PENDING_PAYMENT && order.state() != PENDING_PREP) {
            throw ApiException.conflict("订单已取消或已经开工");
        }
        release(order, now, "USER");
    }

    // 主动取消、后台回收和命令前清理共用同一条回补路径。调用时已持有日锁和订单锁。
    private void release(OrderRow order, LocalDateTime now, String reason) {
        var day = order.day();
        var items = orders.items(List.of(order.id()));
        var menuVersions = new HashMap<Long, Long>();
        int total = 0;
        for (var item : items) {
            var menu = require(catalog.lockMenuItem(day.stallId(), item.menuItemId()));
            menuVersions.put(item.menuItemId(), menu.version());
            total = Math.addExact(total, item.qty());
        }
        var slot = require(capacity.lockSlot(day.stallId(), order.slotId()));
        var shares = batches.forOrder(order.id());
        var touched = new TreeMap<Long, Batch>();
        for (var share : shares) {
            var batch = touched.computeIfAbsent(share.batchId(), id -> require(batches.lock(day, id)));
            if (!"PLANNED".equals(batch.state())) {
                throw ApiException.conflict("订单包含不可释放的批次");
            }
            checkShare(batch, share, order);
        }
        lockShares(shares);
        var itemQty = new HashMap<Long, Integer>();
        var batchQty = new HashMap<Long, Integer>();
        for (var share : shares) {
            itemQty.merge(share.orderItemId(), share.qty(), Math::addExact);
            batchQty.merge(share.batchId(), share.qty(), Math::addExact);
        }
        if (items.isEmpty() || items.size() != itemQty.size() || items.stream()
                .anyMatch(item -> itemQty.getOrDefault(item.id(), 0) != item.qty())) {
            throw new IllegalStateException("订单明细与有效分配不守恒");
        }
        changed(orders.cancel(order, now, reason));
        for (var item : items) {
            changed(orders.returnMenu(day, item, menuVersions.get(item.menuItemId())));
        }
        changed(orders.returnSlot(slot, total));
        for (var share : shares) {
            changed(batches.release(share, now));
        }
        for (var batch : touched.values()) {
            int remaining = batches.remaining(batch.id());
            if (remaining > batch.capacity() || remaining != batch.allocated() - batchQty.get(batch.id())) {
                throw new IllegalStateException("回补前后批次数量不守恒");
            }
            changed(batches.afterRelease(day, batch, remaining == 0, now));
        }
    }

    StartedBatch start(Day day, long batchId, long version) {
        var shares = batches.forBatch(batchId);
        var related = new TreeMap<Long, OrderRow>();
        shares.stream().map(Share::orderId).distinct().sorted().forEach(id -> related.put(id, require(orders.lock(id))));
        var batch = require(batches.lock(day, batchId));
        var now = checkDue(day);
        checkVersion(batch.version(), version);
        if (!"PLANNED".equals(batch.state())) {
            throw ApiException.conflict("批次状态已变化");
        }
        lockShares(shares);
        int paid = 0;
        for (var share : shares) {
            var order = related.get(share.orderId());
            checkShare(batch, share, order);
            if (order.state() == PENDING_PAYMENT) {
                throw ApiException.conflict("BATCH_HAS_HELD", "批次仍有待支付份数", Map.of());
            }
            if (order.state() != PENDING_PREP && order.state() != PREPARING) {
                throw new IllegalStateException("有效分配关联订单状态异常");
            }
            paid = Math.addExact(paid, share.qty());
        }
        if (paid == 0 || paid != batch.allocated() || paid > batch.capacity()) {
            throw ApiException.conflict("批次有效份数异常");
        }
        changed(batches.start(day, batch, now));
        for (var order : related.values()) {
            if (order.state() == PENDING_PREP) {
                changed(orders.begin(order, now));
            }
        }
        return new StartedBatch(Long.toString(batchId), Long.toString(day.stallId()), Long.toString(batch.stationId()),
                Long.toString(batch.variantId()), Long.toString(batch.slotId()), batch.planStart(), batch.planEnd(),
                now, paid, 0, "STARTED", batch.version() + 1);
    }

    private void lockShares(List<Share> shares) {
        shares.stream().map(Share::orderItemId).distinct().sorted().forEach(batches::lockItem);
        for (var share : shares) {
            if (!Integer.valueOf(share.qty()).equals(batches.lockShare(share))) {
                throw new IllegalStateException("已锁定的批次分配与预读不符");
            }
        }
    }

    private static void checkShare(Batch batch, Share share, OrderRow order) {
        if (batch.slotId() != order.slotId() || batch.variantId() != share.variantId()) {
            throw new IllegalStateException("批次与订单归属不符");
        }
    }

    LocalDateTime checkDue(Day day) {
        var now = capacity.now();
        var due = orders.dueOnDay(day, now);
        if (!due.isEmpty()) {
            throw new DueOrders(due);
        }
        return now;
    }

    static final class DueOrders extends RuntimeException {
        final List<Long> ids;

        DueOrders(List<Long> ids) {
            this.ids = ids;
        }
    }
}

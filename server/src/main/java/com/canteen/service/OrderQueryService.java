package com.canteen.service;

import java.util.List;
import java.util.function.Function;
import java.util.stream.Collectors;
import com.canteen.common.PageResult;
import com.canteen.mapper.OrderMapper;
import com.canteen.mapper.OrderMapper.ItemRow;
import com.canteen.mapper.OrderMapper.OrderRow;
import com.canteen.vo.ReservationVO.Order;
import com.canteen.vo.ReservationVO.OrderState;
import com.canteen.vo.ReservationVO.Slot;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import static com.canteen.service.ScheduleTransactions.require;

@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class OrderQueryService {
    private final OrderMapper orders;

    public OrderQueryService(OrderMapper orders) {
        this.orders = orders;
    }

    public PageResult<Order> page(long studentId, OrderState state, int page, int size) {
        long total = orders.count(studentId, state);
        var rows = orders.page(studentId, state, size, (page - 1L) * size);
        return new PageResult<>(total, views(rows));
    }

    public Order detail(long studentId, long id) {
        return views(List.of(require(orders.owned(studentId, id)))).getFirst();
    }

    private List<Order> views(List<OrderRow> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        var slots = orders.slots(rows.stream().map(OrderRow::slotId).distinct().toList()).stream()
                .collect(Collectors.toMap(Slot::id, Function.identity()));
        var items = orders.items(rows.stream().map(OrderRow::id).toList()).stream()
                .collect(Collectors.groupingBy(ItemRow::orderId, Collectors.mapping(ItemRow::view, Collectors.toList())));
        return rows.stream().map(row -> new Order(Long.toString(row.id()), row.orderNo(), Long.toString(row.stallId()),
                row.stallName(), row.pickupLocation(), slots.get(row.slotId()), items.get(row.id()), row.totalFen(),
                row.state(), row.version(), row.createdAt(), row.holdUntil(), row.startedAt(),
                row.cancelledAt(), row.cancelReason())).toList();
    }
}

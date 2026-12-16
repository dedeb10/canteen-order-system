package com.canteen.service;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.UUID;
import com.canteen.common.Ids;
import com.canteen.dto.ReservationDTO;
import com.canteen.dto.ReservationDTO.ConfirmedItem;
import com.canteen.dto.ReservationDTO.Window;
import com.canteen.entity.Schedule.Day;
import com.canteen.entity.Schedule.Demand;
import com.canteen.entity.Schedule.Menu;
import com.canteen.entity.Schedule.Snapshot;
import com.canteen.exception.ApiException;
import com.canteen.mapper.BatchMapper;
import com.canteen.mapper.CapacityMapper;
import com.canteen.mapper.CatalogMapper;
import com.canteen.mapper.OrderMapper;
import com.canteen.vo.CatalogVO;
import com.canteen.vo.ReservationVO.Order;
import com.canteen.vo.ReservationVO.Shift;
import com.canteen.vo.ReservationVO.Slot;
import com.canteen.vo.ReservationVO.SlotOffer;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import static com.canteen.dto.ReservationDTO.MAX_FEN;
import static com.canteen.service.ScheduleTransactions.changed;
import static com.canteen.service.ScheduleTransactions.require;

@Service
public class ReservationService {
    private final CatalogMapper catalog;
    private final CapacityMapper capacity;
    private final OrderMapper orders;
    private final BatchMapper batches;
    private final OrderLifecycle lifecycle;
    private final OrderQueryService queries;

    public ReservationService(CatalogMapper catalog, CapacityMapper capacity, OrderMapper orders,
                              BatchMapper batches, OrderLifecycle lifecycle, OrderQueryService queries) {
        this.catalog = catalog;
        this.capacity = capacity;
        this.orders = orders;
        this.batches = batches;
        this.lifecycle = lifecycle;
        this.queries = queries;
    }

    record Cart(SortedMap<Long, ConfirmedItem> items, int quantity) {
        static Cart from(List<ConfirmedItem> input) {
            var items = new TreeMap<Long, ConfirmedItem>();
            long total = 0;
            for (var item : input) {
                if (items.put(Ids.parse(item.menuItemId()), item) != null) {
                    throw ApiException.invalid("同一菜单项不可重复");
                }
                total += item.quantity();
                if (total > Integer.MAX_VALUE) {
                    throw ApiException.invalid("整单份数超出范围");
                }
            }
            return new Cart(items, (int) total);
        }

        List<List<Object>> canonical() {
            return items.values().stream().map(i -> List.<Object>of(i.menuItemId(), i.quantity(),
                    i.expectedUnitPriceFen())).toList();
        }
    }

    private record Quote(List<Demand> lines, long total) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<SlotOffer> offers(ReservationDTO.Cart input) {
        var day = new Day(Ids.parse(input.stallId()), ReservationDTO.date(input.serviceDate()));
        var cart = Cart.from(input.items());
        if (!catalog.publicStallExists(day.stallId())) {
            throw ApiException.notFound();
        }
        var now = capacity.now();
        var quote = quote(day, cart);
        return new Planner(snapshot(day), quote.lines(), now).offers();
    }

    private Snapshot snapshot(Day day) {
        return new Snapshot(capacity.slots(day), capacity.shifts(day), capacity.batches(day));
    }

    private Quote quote(Day day, Cart cart) {
        var menus = capacity.menus(List.copyOf(cart.items().keySet()));
        if (menus.size() != cart.items().size()) {
            throw ApiException.notFound();
        }
        for (var menu : menus) {
            if (menu.stallId() != day.stallId() || !menu.serviceDate().equals(day.serviceDate())) {
                throw ApiException.invalid("同一订单必须属于同档口同供餐日");
            }
        }
        // 每一类错误先覆盖整车，再按菜单数字 ID 选择首项。
        for (var menu : menus) {
            if (!menu.onSale()) {
                throw ApiException.conflict("MENU_UNAVAILABLE", "餐品已停售或规格已停用",
                        Map.of("menuItemId", Long.toString(menu.id())));
            }
        }
        for (var menu : menus) {
            var expected = cart.items().get(menu.id()).expectedUnitPriceFen();
            if (menu.unitPriceFen() > MAX_FEN) {
                throw ApiException.invalid("菜单金额超出支持范围");
            }
            if (expected != menu.unitPriceFen()) {
                throw ApiException.conflict("PRICE_CHANGED", "单价已变更，请重新确认",
                        Map.of("menuItemId", Long.toString(menu.id()), "expectedUnitPriceFen", expected,
                                "currentUnitPriceFen", menu.unitPriceFen()));
            }
        }
        long total = 0;
        for (Menu menu : menus) {
            int qty = cart.items().get(menu.id()).quantity();
            int available = menu.quota() - menu.occupied();
            if (available < qty) {
                throw ApiException.conflict("MENU_SHORTAGE", "菜品余量不足",
                        Map.of("menuItemId", Long.toString(menu.id()), "availableQty", available));
            }
            if (menu.unitPriceFen() > (MAX_FEN - total) / qty) {
                throw ApiException.invalid("订单金额超出支持范围");
            }
            total += menu.unitPriceFen() * qty;
        }
        return new Quote(menus.stream().map(menu -> new Demand(menu, cart.items().get(menu.id()).quantity())).toList(), total);
    }

    Order reserve(long studentId, Day day, CatalogVO.Stall stall, long slotId, Window expected, Cart cart) {
        var current = require(capacity.slot(day.stallId(), slotId));
        if (!current.startAt().equals(expected.start()) || !current.endAt().equals(expected.end())) {
            throw slotError("SLOT_CHANGED", alternatives(day, cart, slotId, capacity.now()));
        }
        var quote = quote(day, cart);
        for (long id : cart.items().keySet()) {
            require(catalog.lockMenuItem(day.stallId(), id));
        }
        var slot = require(capacity.lockSlot(day.stallId(), slotId));
        var snapshot = snapshot(day);
        snapshot.shifts().stream().map(Shift::id).sorted().forEach(id -> require(capacity.lockShift(day.stallId(), id)));
        for (var batch : snapshot.batches()) {
            require(capacity.lockBatch(day.stallId(), batch.id()));
        }
        var now = lifecycle.checkDue(day);
        var planner = new Planner(snapshot, quote.lines(), now);
        var plan = planner.plan(slot);
        if (plan.reason() != null) {
            throw slotError(plan.reason(), planner.alternatives(slotId));
        }
        changed(orders.insert(UUID.randomUUID().toString(), studentId, slot, stall, quote.total(), now, plan.holdUntil()));
        long orderId = catalog.lastInsertedId();
        Map<Long, Long> itemIds = new HashMap<>();
        for (var line : quote.lines()) {
            changed(orders.insertItem(orderId, line));
            itemIds.put(line.menu().id(), catalog.lastInsertedId());
        }
        for (var line : quote.lines()) {
            changed(orders.takeMenu(line.menu(), line.quantity()));
        }
        changed(orders.takeSlot(slot, cart.quantity()));
        allocate(day, slotId, plan, itemIds);
        var result = queries.detail(studentId, orderId);
        var finished = capacity.now();
        if (!finished.isBefore(plan.holdUntil())) {
            // 推荐基于本单写入前的同一份资源快照，异常使本单和占键一并回滚。
            throw slotError("NO_PLAN", new Planner(snapshot, quote.lines(), finished).alternatives(slotId));
        }
        return result;
    }

    private void allocate(Day day, long slotId, Planner.Plan plan, Map<Long, Long> itemIds) {
        for (var allocation : plan.allocations()) {
            long batchId;
            if (allocation.existing() == null) {
                changed(batches.insert(slotId, allocation));
                batchId = catalog.lastInsertedId();
            } else {
                changed(batches.merge(day, allocation.existing(), allocation.qty()));
                batchId = allocation.existing().id();
            }
            changed(batches.allocate(batchId, itemIds.get(allocation.menu().id()), allocation.qty()));
        }
    }

    private List<String> alternatives(Day day, Cart cart, long slotId, LocalDateTime now) {
        Quote quote;
        try {
            quote = quote(day, cart);
        } catch (ApiException invalidCart) {
            return List.of();
        }
        return new Planner(snapshot(day), quote.lines(), now).alternatives(slotId);
    }

    private static ApiException slotError(String reason, List<String> alternatives) {
        String message = switch (reason) {
            case "SLOT_CHANGED" -> "取餐时间已变更，请重新选择";
            case "SLOT_UNAVAILABLE" -> "该时段已停用或已到取餐时间";
            case "SLOT_FULL" -> "该时段余量不足";
            case "NO_PLAN" -> "工位无法在取餐前完成整单";
            default -> throw new IllegalStateException("未知排程结果");
        };
        return ApiException.conflict(reason, message, Map.of("alternativeSlotIds", alternatives));
    }
}

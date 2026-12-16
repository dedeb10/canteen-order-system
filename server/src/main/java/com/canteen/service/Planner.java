package com.canteen.service;

import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import com.canteen.entity.Schedule.Allocation;
import com.canteen.entity.Schedule.Batch;
import com.canteen.entity.Schedule.Demand;
import com.canteen.entity.Schedule.Menu;
import com.canteen.entity.Schedule.Snapshot;
import com.canteen.vo.ReservationVO.Shift;
import com.canteen.vo.ReservationVO.Slot;
import com.canteen.vo.ReservationVO.SlotOffer;

/** 一个档口日的只读试排。每个候选时段使用独立的空档副本。 */
public final class Planner {
    private final List<Slot> slots;
    private final List<Demand> demands;
    private final long quantity;
    private final LocalDateTime now;
    private final Map<Long, List<Gap>> free = new HashMap<>();
    private final Map<Long, List<Batch>> mergeable = new HashMap<>();

    public record Plan(String reason, List<Allocation> allocations, LocalDateTime holdUntil) {
        static Plan rejected(String reason) {
            return new Plan(reason, List.of(), null);
        }
    }

    private record Gap(long shiftId, LocalDateTime start, LocalDateTime end) {
        long minutes() { return ChronoUnit.MINUTES.between(start, end); }
    }

    public Planner(Snapshot day, List<Demand> cart, LocalDateTime now) {
        this.now = now;
        slots = day.slots().stream().sorted(Comparator.comparing(Slot::startAt).thenComparingLong(Slot::id)).toList();
        demands = cart.stream().sorted(Comparator.comparingLong((Demand d) -> d.menu().stationId())
                .thenComparingLong(d -> d.menu().variantId()).thenComparingLong(d -> d.menu().id())).toList();
        quantity = demands.stream().mapToLong(Demand::quantity).sum();
        var byShift = day.batches().stream().sorted(Comparator.comparing(Batch::planStart).thenComparingLong(Batch::id))
                .collect(Collectors.groupingBy(Batch::shiftId));
        var earliest = now.plusSeconds(1).truncatedTo(ChronoUnit.MINUTES).plusMinutes(1);
        var lastEnd = new HashMap<Long, LocalDateTime>();
        for (var shift : day.shifts().stream().sorted(Comparator.comparing(Shift::startAt)).toList()) {
            var previous = lastEnd.put(shift.stationId(), shift.endAt());
            if (previous != null && previous.isAfter(shift.startAt())) {
                throw new IllegalStateException("工位班次重叠");
            }
            var batches = byShift.remove(shift.id());
            addShift(shift, batches == null ? List.of() : batches, earliest);
        }
        if (!byShift.isEmpty()) {
            throw new IllegalStateException("存在无班次的有效批次");
        }
        mergeable.values().forEach(list -> list.sort(Comparator.comparing(Batch::planStart).reversed()
                .thenComparingLong(Batch::id)));
    }

    private void addShift(Shift shift, List<Batch> batches, LocalDateTime earliest) {
        var gaps = free.computeIfAbsent(shift.stationId(), ignored -> new ArrayList<>());
        var cursor = shift.startAt();
        for (var batch : batches) {
            if (batch.stationId() != shift.stationId() || batch.planStart().isBefore(cursor)
                    || batch.planEnd().isAfter(shift.endAt()) || batch.allocated() <= 0
                    || batch.allocated() > batch.capacity()) {
                throw new IllegalStateException("批次区间或分配数量异常");
            }
            addGap(gaps, shift.id(), cursor, batch.planStart(), earliest);
            cursor = batch.planEnd();
            if ("PLANNED".equals(batch.state()) && !batch.planStart().isBefore(earliest)
                    && batch.allocated() < batch.capacity()) {
                mergeable.computeIfAbsent(batch.variantId(), ignored -> new ArrayList<>()).add(batch);
            }
        }
        addGap(gaps, shift.id(), cursor, shift.endAt(), earliest);
    }

    private static void addGap(List<Gap> gaps, long shiftId, LocalDateTime start, LocalDateTime end,
                               LocalDateTime earliest) {
        var lower = start.isBefore(earliest) ? earliest : start;
        if (lower.isBefore(end)) {
            gaps.add(new Gap(shiftId, lower, end));
        }
    }

    public List<SlotOffer> offers() {
        return slots.stream().filter(this::visible).map(slot -> {
            var plan = plan(slot);
            return new SlotOffer(slot, plan.reason() == null, plan.reason());
        }).toList();
    }

    public List<String> alternatives(long excluded) {
        return slots.stream().filter(slot -> slot.id() != excluded && visible(slot) && plan(slot).reason() == null)
                .map(slot -> Long.toString(slot.id())).toList();
    }

    private boolean visible(Slot slot) {
        return slot.enabled() && slot.startAt().isAfter(now);
    }

    public Plan plan(Slot slot) {
        if (!visible(slot)) {
            return Plan.rejected("SLOT_UNAVAILABLE");
        }
        if (quantity > slot.remaining()) {
            return Plan.rejected("SLOT_FULL");
        }
        var allocations = new ArrayList<Allocation>();
        var available = new HashMap<Long, List<Gap>>();
        for (var demand : demands) {
            var menu = demand.menu();
            if (!menu.stationEnabled()) {
                return Plan.rejected("NO_PLAN");
            }
            int left = fillExisting(slot, demand, allocations);
            if (left > 0) {
                var gaps = available.computeIfAbsent(menu.stationId(), id -> before(id, slot.startAt()));
                if (!insert(gaps, menu, left, allocations)) {
                    return Plan.rejected("NO_PLAN");
                }
            }
        }
        var first = allocations.stream().map(Allocation::start).min(LocalDateTime::compareTo).orElseThrow();
        var until = first.minusSeconds(1);
        return new Plan(null, List.copyOf(allocations), until.isBefore(now.plusSeconds(300)) ? until : now.plusSeconds(300));
    }

    private int fillExisting(Slot slot, Demand demand, List<Allocation> allocations) {
        var menu = demand.menu();
        int left = demand.quantity();
        for (var batch : mergeable.getOrDefault(menu.variantId(), List.of())) {
            if (batch.slotId() == slot.id() && batch.stationId() == menu.stationId()
                    && batch.capacity() == menu.maxBatchQty() && batch.batchMinutes() == menu.batchMinutes()
                    && batch.name().equals(menu.name()) && batch.specLabel().equals(menu.specLabel())
                    && !batch.planEnd().isAfter(slot.startAt())) {
                int qty = Math.min(left, batch.capacity() - batch.allocated());
                allocations.add(new Allocation(menu, batch, batch.shiftId(), batch.planStart(), batch.planEnd(), qty));
                left -= qty;
                if (left == 0) {
                    break;
                }
            }
        }
        return left;
    }

    private List<Gap> before(long stationId, LocalDateTime deadline) {
        var gaps = new ArrayList<Gap>();
        for (var gap : free.getOrDefault(stationId, List.of())) {
            if (!gap.start().isBefore(deadline)) {
                break;
            }
            gaps.add(gap.end().isAfter(deadline) ? new Gap(gap.shiftId(), gap.start(), deadline) : gap);
        }
        return gaps;
    }

    private static boolean insert(List<Gap> gaps, Menu menu, int left, List<Allocation> allocations) {
        long required = 1L + (left - 1) / menu.maxBatchQty();
        if (required > gaps.stream().mapToLong(Gap::minutes).sum() / menu.batchMinutes()) {
            return false;
        }
        // 保留较短的碎片给后续规格，任何一批都不能拼接两个班次。
        for (int i = gaps.size() - 1; i >= 0 && left > 0; i--) {
            Gap gap = gaps.get(i);
            while (left > 0 && gap.minutes() >= menu.batchMinutes()) {
                var start = gap.end().minusMinutes(menu.batchMinutes());
                int qty = Math.min(left, menu.maxBatchQty());
                allocations.add(new Allocation(menu, null, gap.shiftId(), start, gap.end(), qty));
                left -= qty;
                gap = new Gap(gap.shiftId(), gap.start(), start);
            }
            gaps.set(i, gap);
        }
        return left == 0;
    }
}

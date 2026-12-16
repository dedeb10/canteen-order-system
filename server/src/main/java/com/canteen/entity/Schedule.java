package com.canteen.entity;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import com.canteen.vo.ReservationVO.Shift;
import com.canteen.vo.ReservationVO.Slot;

public final class Schedule {
    private Schedule() {}

    public record Day(long stallId, LocalDate serviceDate) {}

    public record Menu(long id, long stallId, LocalDate serviceDate, long variantId, long stationId,
                       String name, String specLabel, int maxBatchQty, int batchMinutes, boolean stationEnabled,
                       boolean onSale, long unitPriceFen, int quota, int occupied, long version) {}

    public record Demand(Menu menu, int quantity) {}

    // 每日每规格仅一个菜单项，且购物车已判重。每个新批次恰有一条首分配。
    public record Allocation(Menu menu, Batch existing, long shiftId, LocalDateTime start, LocalDateTime end, int qty) {}

    public record Batch(long id, long slotId, long stationId, long shiftId, long variantId, int capacity,
                        int batchMinutes, String name, String specLabel, LocalDateTime planStart,
                        LocalDateTime planEnd, String state, long version, int allocated) {}

    public record Snapshot(List<Slot> slots, List<Shift> shifts, List<Batch> batches) {
        public Snapshot {
            slots = List.copyOf(slots);
            shifts = List.copyOf(shifts);
            batches = List.copyOf(batches);
        }
    }
}

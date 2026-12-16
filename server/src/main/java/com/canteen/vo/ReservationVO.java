package com.canteen.vo;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonInclude;

import static com.fasterxml.jackson.annotation.JsonFormat.Shape.STRING;
import static com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL;

public final class ReservationVO {
    private static final String MINUTE = "uuuu-MM-dd'T'HH:mm:ss'+08:00'";
    private static final String EVENT = "uuuu-MM-dd'T'HH:mm:ss.SSS'+08:00'";

    private ReservationVO() {}

    public record Slot(@JsonFormat(shape = STRING) long id, @JsonFormat(shape = STRING) long stallId,
                       LocalDate serviceDate, @JsonFormat(pattern = MINUTE) LocalDateTime startAt,
                       @JsonFormat(pattern = MINUTE) LocalDateTime endAt,
                       int quota, int occupied, int remaining, boolean enabled, long version) {}

    public record Shift(@JsonFormat(shape = STRING) long id, @JsonFormat(shape = STRING) long stationId,
                        LocalDate serviceDate, @JsonFormat(pattern = MINUTE) LocalDateTime startAt,
                        @JsonFormat(pattern = MINUTE) LocalDateTime endAt, long version) {}

    @JsonInclude(NON_NULL)
    public record SlotOffer(Slot slot, boolean canBook, String reasonCode) {}

    public enum OrderState { PENDING_PAYMENT, PENDING_PREP, PREPARING, CANCELLED }

    public record OrderItem(String id, String menuItemId, String variantId, String name, String specLabel,
                            long unitPriceFen, int quantity, long lineAmountFen) {}

    @JsonInclude(NON_NULL)
    public record Order(String id, String orderNo, String stallId, String stallName, String pickupLocation,
                        Slot slot, List<OrderItem> items, long totalFen, OrderState state, long version,
                        @JsonFormat(pattern = EVENT) LocalDateTime createdAt,
                        @JsonFormat(pattern = EVENT) LocalDateTime holdUntil,
                        @JsonFormat(pattern = EVENT) LocalDateTime startedAt,
                        @JsonFormat(pattern = EVENT) LocalDateTime cancelledAt, String cancelReason) {}

    public record StartedBatch(String id, String stallId, String stationId, String variantId, String slotId,
                               @JsonFormat(pattern = MINUTE) LocalDateTime planStart,
                               @JsonFormat(pattern = MINUTE) LocalDateTime planEnd,
                               @JsonFormat(pattern = EVENT) LocalDateTime startedAt,
                               int paidQty, int heldQty, String state, long version) {}
}

package com.canteen.dto;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.List;
import com.canteen.exception.ApiException;
import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;

public final class ReservationDTO {
    public static final long MAX_FEN = 9_007_199_254_740_991L;
    private static final DateTimeFormatter MINUTE = DateTimeFormatter
            .ofPattern("uuuu-MM-dd'T'HH:mm':00+08:00'").withResolverStyle(ResolverStyle.STRICT);

    private ReservationDTO() {}

    // 仅 M2 请求禁止额外字段，保留既有接口的反序列化行为。
    public interface StrictInput {
        @JsonAnySetter
        default void rejectUnknown(String field, JsonNode value) {
            throw new IllegalArgumentException("请求包含未定义字段");
        }
    }

    public record SlotCreate(@NotNull String serviceDate, @NotNull String startAt, @NotNull String endAt,
                             @NotNull @Positive Integer quota, @NotNull Boolean enabled) implements StrictInput {}

    public record SlotUpdate(@NotNull String startAt, @NotNull String endAt, @NotNull @Positive Integer quota,
                             @NotNull Boolean enabled, @NotNull @PositiveOrZero Long version) implements StrictInput {}

    public record ShiftCreate(@NotNull String stationId, @NotNull String serviceDate, @NotNull String startAt,
                              @NotNull String endAt) implements StrictInput {}

    public record ShiftUpdate(@NotNull String startAt, @NotNull String endAt,
                              @NotNull @PositiveOrZero Long version) implements StrictInput {}

    public record ConfirmedItem(@NotNull String menuItemId, @NotNull @Positive Integer quantity,
                                @NotNull @PositiveOrZero @Max(MAX_FEN) Long expectedUnitPriceFen) implements StrictInput {}

    public record Cart(@NotNull String stallId, @NotNull String serviceDate,
                       @NotEmpty List<@Valid @NotNull ConfirmedItem> items) implements StrictInput {}

    public record CreateOrder(@NotNull String stallId, @NotNull String slotId, @NotNull String expectedSlotStartAt,
                              @NotNull String expectedSlotEndAt,
                              @NotEmpty List<@Valid @NotNull ConfirmedItem> items) implements StrictInput {}

    public record VersionCommand(@NotNull @PositiveOrZero Long version) implements StrictInput {}

    public static LocalDate date(String value) {
        try {
            LocalDate day = LocalDate.parse(value);
            if (value.length() == 10 && day.getYear() >= 1000) {
                return day;
            }
        } catch (DateTimeParseException ignored) {
            // 日期格式和无效日历值共用 INVALID_INPUT。
        }
        throw ApiException.invalid("供餐日须为有效的 YYYY-MM-DD");
    }

    public record Window(LocalDateTime start, LocalDateTime end) {
        public static Window parse(String startAt, String endAt) {
            try {
                var start = LocalDateTime.parse(startAt, MINUTE);
                var end = LocalDateTime.parse(endAt, MINUTE);
                if (startAt.length() == 25 && endAt.length() == 25 && start.getYear() >= 1000 && start.isBefore(end)
                        && start.toLocalDate().equals(end.toLocalDate())) {
                    return new Window(start, end);
                }
            } catch (DateTimeParseException ignored) {
                // 必须显式提供上海偏移和零秒。
            }
            throw ApiException.invalid("起止须为同一供餐日内递增的上海整分钟时间");
        }

        public void checkDay(LocalDate day) {
            if (!day.equals(start.toLocalDate())) {
                throw ApiException.invalid("起止时间与供餐日不符");
            }
        }
    }
}

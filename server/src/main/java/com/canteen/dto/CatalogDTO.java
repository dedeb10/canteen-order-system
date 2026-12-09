package com.canteen.dto;

import java.io.IOException;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

public final class CatalogDTO {
    private CatalogDTO() {}

    public record NamedResource(@NotBlank @Size(max = 150) String name, @NotNull Boolean enabled) {}

    @Schema(name = "StallInput")
    public record Stall(@NotBlank @Size(max = 150) String name,
                        @NotBlank @Size(max = 255) String pickupLocation, @NotNull Boolean enabled) {}

    @Schema(name = "DishInput")
    public record Dish(@NotBlank @Size(max = 150) String name, @NotBlank @Size(max = 150) String category,
                       @NotNull @Size(max = 2000) String description, @NotNull @Size(max = 2048) String imageUrl,
                       @NotEmpty List<@Valid @NotNull Variant> variants) {}

    @Schema(name = "VariantInput")
    public record Variant(String id, @NotBlank @Size(max = 150) String label, @NotBlank String stationId,
                          @NotNull @Positive Integer maxBatchQty, @NotNull @Positive Integer batchMinutes,
                          @NotNull Boolean enabled) {}

    public record MenuCreate(@NotNull @JsonDeserialize(using = ServiceDateDeserializer.class) LocalDate serviceDate,
                             @NotBlank String variantId,
                             @NotNull @PositiveOrZero Long unitPriceFen, @NotNull @PositiveOrZero Integer quota,
                             @NotNull Boolean onSale) {}

    public record MenuUpdate(@NotNull @PositiveOrZero Long unitPriceFen, @NotNull @PositiveOrZero Integer quota,
                             @NotNull Boolean onSale, @NotNull @PositiveOrZero Long version) {}

    static final class ServiceDateDeserializer extends JsonDeserializer<LocalDate> {
        @Override
        public LocalDate deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (!parser.hasToken(JsonToken.VALUE_STRING) || parser.getTextLength() != 10) {
                return context.reportInputMismatch(LocalDate.class, "供餐日须为 YYYY-MM-DD 字符串");
            }
            String value = parser.getText();
            try {
                return LocalDate.parse(value);
            } catch (DateTimeParseException ex) {
                throw context.weirdStringException(value, LocalDate.class, "供餐日不是有效的 YYYY-MM-DD 日期");
            }
        }
    }
}

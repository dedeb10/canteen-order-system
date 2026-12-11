package com.canteen.vo;

import java.time.LocalDate;
import java.util.List;

public final class CatalogVO {
    private CatalogVO() {}

    public record Canteen(String id, String name, boolean enabled) {}
    public record Stall(String id, String canteenId, String name, String pickupLocation, boolean enabled) {}
    public record Station(String id, String stallId, String name, boolean enabled) {}
    public record Variant(String id, String label, String stationId, int maxBatchQty, int batchMinutes, boolean enabled) {}
    public record Dish(String id, String stallId, String name, String category, String description, String imageUrl,
                       List<Variant> variants) {}
    public record MenuItem(String id, String stallId, LocalDate serviceDate, String dishId, String variantId, String name,
                           String specLabel, String category, String imageUrl, String description, long unitPriceFen,
                           int quota, int occupied, int availableQty, boolean onSale, long version) {}
}

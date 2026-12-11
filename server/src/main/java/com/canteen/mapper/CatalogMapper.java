package com.canteen.mapper;

import java.time.LocalDate;
import java.util.List;
import com.canteen.dto.CatalogDTO;
import com.canteen.vo.CatalogVO;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface CatalogMapper {
    @Select("SELECT LAST_INSERT_ID()")
    long lastInsertedId();

    @Select("SELECT id, name, enabled FROM canteen WHERE (#{managed} OR enabled) ORDER BY id")
    List<CatalogVO.Canteen> canteens(boolean managed);

    @Select("SELECT id, name, enabled FROM canteen WHERE id = #{id}")
    CatalogVO.Canteen canteen(long id);

    @Insert("INSERT INTO canteen(name, enabled) VALUES(#{name}, #{enabled})")
    void insertCanteen(CatalogDTO.NamedResource input);

    @Update("UPDATE canteen SET name = #{input.name}, enabled = #{input.enabled} WHERE id = #{id}")
    int updateCanteen(long id, CatalogDTO.NamedResource input);

    @Select("""
            SELECT id, canteen_id, name, pickup_location, enabled FROM stall
            WHERE canteen_id = #{canteenId} AND (#{managed} OR enabled) ORDER BY id
            """)
    List<CatalogVO.Stall> stalls(long canteenId, boolean managed);

    @Select("SELECT id, canteen_id, name, pickup_location, enabled FROM stall WHERE id = #{id}")
    CatalogVO.Stall stall(long id);

    @Select("""
            SELECT EXISTS(SELECT 1 FROM stall s JOIN canteen c ON c.id = s.canteen_id
            WHERE s.id = #{id} AND s.enabled AND c.enabled)
            """)
    boolean publicStallExists(long id);

    @Select("SELECT id FROM stall WHERE id = #{id} FOR UPDATE")
    Long lockStall(long id);

    @Insert("""
            INSERT INTO stall(canteen_id, name, pickup_location, enabled)
            VALUES(#{canteenId}, #{input.name}, #{input.pickupLocation}, #{input.enabled})
            """)
    void insertStall(long canteenId, CatalogDTO.Stall input);

    @Update("""
            UPDATE stall SET name = #{input.name}, pickup_location = #{input.pickupLocation}, enabled = #{input.enabled}
            WHERE id = #{id} AND canteen_id = #{canteenId}
            """)
    int updateStall(long canteenId, long id, CatalogDTO.Stall input);

    @Select("SELECT id, stall_id, name, enabled FROM station WHERE stall_id = #{stallId} ORDER BY id")
    List<CatalogVO.Station> stations(long stallId);

    @Select("SELECT id, stall_id, name, enabled FROM station WHERE stall_id = #{stallId} AND id = #{id}")
    CatalogVO.Station station(long stallId, long id);

    @Insert("INSERT INTO station(stall_id, name, enabled) VALUES(#{stallId}, #{input.name}, #{input.enabled})")
    void insertStation(long stallId, CatalogDTO.NamedResource input);

    @Update("""
            UPDATE station SET name = #{input.name}, enabled = #{input.enabled}
            WHERE stall_id = #{stallId} AND id = #{id}
            """)
    int updateStation(long stallId, long id, CatalogDTO.NamedResource input);

    @Select("SELECT id, stall_id, name, category, description, image_url FROM dish WHERE stall_id = #{stallId} ORDER BY id")
    List<DishRow> dishes(long stallId);

    @Select("""
            SELECT id, stall_id, name, category, description, image_url FROM dish
            WHERE stall_id = #{stallId} AND id = #{id}
            """)
    DishRow dish(long stallId, long id);

    @Select("""
            SELECT dish_id, id, label, station_id, max_batch_qty, batch_minutes, enabled
            FROM dish_variant WHERE stall_id = #{stallId} ORDER BY id
            """)
    List<VariantRow> variants(long stallId);

    @Select("""
            SELECT dish_id, id, label, station_id, max_batch_qty, batch_minutes, enabled
            FROM dish_variant WHERE stall_id = #{stallId} AND dish_id = #{dishId} ORDER BY id
            """)
    List<VariantRow> dishVariants(long stallId, long dishId);

    @Select("SELECT id FROM dish_variant WHERE stall_id = #{stallId} AND id = #{variantId} AND enabled")
    Long enabledVariant(long stallId, long variantId);

    @Insert("""
            INSERT INTO dish(stall_id, name, category, description, image_url)
            VALUES(#{stallId}, #{input.name}, #{input.category}, #{input.description}, #{input.imageUrl})
            """)
    void insertDish(long stallId, CatalogDTO.Dish input);

    @Update("""
            UPDATE dish SET name = #{input.name}, category = #{input.category},
            description = #{input.description}, image_url = #{input.imageUrl} WHERE stall_id = #{stallId} AND id = #{id}
            """)
    int updateDish(long stallId, long id, CatalogDTO.Dish input);

    @Insert("""
            INSERT INTO dish_variant(stall_id, dish_id, station_id, label, max_batch_qty, batch_minutes, enabled)
            VALUES(#{stallId}, #{dishId}, #{stationId}, #{input.label}, #{input.maxBatchQty}, #{input.batchMinutes}, #{input.enabled})
            """)
    void insertVariant(long stallId, long dishId, long stationId, CatalogDTO.Variant input);

    @Update("""
            UPDATE dish_variant SET station_id = #{stationId}, label = #{input.label},
            max_batch_qty = #{input.maxBatchQty}, batch_minutes = #{input.batchMinutes}, enabled = #{input.enabled}
            WHERE stall_id = #{stallId} AND dish_id = #{dishId} AND id = #{id}
            """)
    void updateVariant(long stallId, long dishId, long id, long stationId, CatalogDTO.Variant input);

    @Delete("DELETE FROM dish_variant WHERE stall_id = #{stallId} AND dish_id = #{dishId} AND id = #{id}")
    void deleteVariant(long stallId, long dishId, long id);

    @Insert("""
            INSERT INTO menu_item(stall_id, service_date, variant_id, unit_price_fen, quota, on_sale)
            VALUES(#{stallId}, #{input.serviceDate}, #{variantId}, #{input.unitPriceFen}, #{input.quota}, #{input.onSale})
            """)
    void insertMenuItem(long stallId, long variantId, CatalogDTO.MenuCreate input);

    @Select("SELECT occupied, version FROM menu_item WHERE stall_id = #{stallId} AND id = #{id} FOR UPDATE")
    MenuState lockMenuItem(long stallId, long id);

    @Update("""
            UPDATE menu_item SET unit_price_fen = #{input.unitPriceFen}, quota = #{input.quota},
            on_sale = #{input.onSale}, version = version + 1
            WHERE stall_id = #{stallId} AND id = #{id} AND version = #{input.version} AND occupied <= #{input.quota}
            """)
    int updateMenuItem(long stallId, long id, CatalogDTO.MenuUpdate input);

    List<CatalogVO.MenuItem> menu(long stallId, LocalDate serviceDate, String category, String keyword, boolean publicRead);

    CatalogVO.MenuItem menuItem(long id, boolean publicRead);

    record DishRow(String id, String stallId, String name, String category, String description, String imageUrl) {}
    record VariantRow(String dishId, String id, String label, String stationId, int maxBatchQty, int batchMinutes, boolean enabled) {
        public CatalogVO.Variant view() {
            return new CatalogVO.Variant(id, label, stationId, maxBatchQty, batchMinutes, enabled);
        }
    }
    record MenuState(int occupied, long version) {}
}

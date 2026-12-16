package com.canteen.mapper;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import com.canteen.dto.ReservationDTO.Window;
import com.canteen.entity.Schedule.Batch;
import com.canteen.entity.Schedule.Day;
import com.canteen.entity.Schedule.Menu;
import com.canteen.vo.CatalogVO;
import com.canteen.vo.ReservationVO.Shift;
import com.canteen.vo.ReservationVO.Slot;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Options;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface CapacityMapper {
    @Select("SELECT CURRENT_TIMESTAMP(3)")
    @Options(flushCache = Options.FlushCachePolicy.TRUE)
    LocalDateTime now();

    @Select("SELECT canteen_id FROM stall WHERE id = #{stallId}")
    Long canteenId(long stallId);

    @Select("SELECT enabled FROM canteen WHERE id = #{id} FOR SHARE")
    Boolean shareCanteen(long id);

    @Select("SELECT id, canteen_id, name, pickup_location, enabled FROM stall WHERE id = #{id} FOR SHARE")
    CatalogVO.Stall shareStall(long id);

    @Insert("""
            INSERT INTO stall_day(stall_id, service_date) VALUES(#{stallId}, #{serviceDate})
            ON DUPLICATE KEY UPDATE service_date = stall_day.service_date
            """)
    void ensureDay(Day day);

    @Select("SELECT stall_id FROM stall_day WHERE stall_id = #{stallId} AND service_date = #{serviceDate} FOR UPDATE")
    long lockDay(Day day);

    String SLOT = """
            SELECT id, stall_id, service_date, start_at, end_at, quota, occupied,
                   quota - occupied AS remaining, enabled, version FROM pickup_slot
            """;

    @Select(SLOT + " WHERE stall_id = #{stallId} AND service_date = #{serviceDate} ORDER BY start_at, id")
    List<Slot> slots(Day day);

    @Select(SLOT + " WHERE stall_id = #{stallId} AND id = #{id}")
    Slot slot(long stallId, long id);

    @Select(SLOT + " WHERE stall_id = #{stallId} AND id = #{id} FOR UPDATE")
    Slot lockSlot(long stallId, long id);

    @Select("""
            SELECT EXISTS(SELECT 1 FROM orders WHERE stall_id = #{stallId} AND service_date = #{serviceDate}
                          AND slot_id = #{id})
                OR EXISTS(SELECT 1 FROM prep_batch WHERE stall_id = #{stallId} AND service_date = #{serviceDate}
                          AND slot_id = #{id})
            """)
    boolean referenced(Slot slot);

    @Insert("""
            INSERT INTO pickup_slot(stall_id, service_date, start_at, end_at, quota, enabled)
            VALUES(#{day.stallId}, #{day.serviceDate}, #{window.start}, #{window.end}, #{quota}, #{enabled})
            """)
    int insertSlot(Day day, Window window, int quota, boolean enabled);

    @Update("""
            UPDATE pickup_slot SET start_at = #{window.start}, end_at = #{window.end}, quota = #{quota},
                enabled = #{enabled}, version = version + 1
            WHERE id = #{slot.id} AND stall_id = #{slot.stallId} AND service_date = #{slot.serviceDate}
                AND version = #{slot.version} AND occupied <= #{quota}
            """)
    int updateSlot(Slot slot, Window window, int quota, boolean enabled);

    String SHIFT = "SELECT id, station_id, service_date, start_at, end_at, version FROM station_shift ";

    @Select(SHIFT + "WHERE stall_id = #{stallId} AND service_date = #{serviceDate} ORDER BY start_at, id")
    List<Shift> shifts(Day day);

    @Select(SHIFT + "WHERE stall_id = #{stallId} AND id = #{id}")
    Shift shift(long stallId, long id);

    @Select(SHIFT + "WHERE stall_id = #{stallId} AND id = #{id} FOR UPDATE")
    Shift lockShift(long stallId, long id);

    @Select("""
            SELECT EXISTS(SELECT 1 FROM prep_batch WHERE shift_id = #{id} AND state <> 'CLOSED'
                          AND (plan_start < #{window.start} OR plan_end > #{window.end}))
            """)
    boolean cutsBatch(long id, Window window);

    @Insert("""
            INSERT INTO station_shift(stall_id, station_id, service_date, start_at, end_at)
            VALUES(#{day.stallId}, #{stationId}, #{day.serviceDate}, #{window.start}, #{window.end})
            """)
    int insertShift(Day day, long stationId, Window window);

    @Update("""
            UPDATE station_shift SET start_at = #{window.start}, end_at = #{window.end}, version = version + 1
            WHERE id = #{shift.id} AND stall_id = #{stallId} AND station_id = #{shift.stationId}
                AND service_date = #{shift.serviceDate} AND version = #{shift.version}
            """)
    int updateShift(long stallId, Shift shift, Window window);

    @Select("SELECT service_date FROM menu_item WHERE stall_id = #{stallId} AND id = #{id}")
    LocalDate menuDay(long stallId, long id);

    @Select("""
            <script>
            SELECT m.id, m.stall_id, m.service_date, m.variant_id, v.station_id, d.name, v.label AS spec_label,
                   v.max_batch_qty, v.batch_minutes, s.enabled AS station_enabled, m.on_sale AND v.enabled AS on_sale,
                   m.unit_price_fen, m.quota, m.occupied, m.version
            FROM menu_item m JOIN dish_variant v ON m.variant_id = v.id
            JOIN dish d ON d.id = v.dish_id JOIN station s ON s.id = v.station_id
            WHERE m.id IN
            <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
            ORDER BY m.id
            </script>
            """)
    List<Menu> menus(List<Long> ids);

    @Select("""
            SELECT b.id, b.slot_id, b.station_id, b.shift_id, b.variant_id, b.capacity, b.batch_minutes,
                b.name_snapshot AS name, b.spec_snapshot AS spec_label, b.plan_start, b.plan_end, b.state, b.version,
                (SELECT COALESCE(SUM(a.qty), 0) FROM batch_item a
                 WHERE a.batch_id = b.id AND a.released_at IS NULL) AS allocated
            FROM prep_batch b WHERE b.stall_id = #{stallId} AND b.service_date = #{serviceDate} AND b.state <> 'CLOSED'
            ORDER BY b.id
            """)
    List<Batch> batches(Day day);

    @Select("SELECT id FROM prep_batch WHERE id = #{id} AND stall_id = #{stallId} FOR UPDATE")
    Long lockBatch(long stallId, long id);
}

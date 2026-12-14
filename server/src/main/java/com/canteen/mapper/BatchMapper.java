package com.canteen.mapper;

import java.time.LocalDateTime;
import java.util.List;
import com.canteen.entity.Schedule.Allocation;
import com.canteen.entity.Schedule.Batch;
import com.canteen.entity.Schedule.Day;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface BatchMapper {
    record Share(long batchId, long orderItemId, long orderId, long variantId, int qty) {}

    @Insert("""
            INSERT INTO prep_batch(stall_id, service_date, slot_id, station_id, shift_id, variant_id, capacity,
                batch_minutes, name_snapshot, spec_snapshot, plan_start, plan_end, state)
            VALUES(#{line.menu.stallId}, #{line.menu.serviceDate}, #{slotId}, #{line.menu.stationId},
                #{line.shiftId}, #{line.menu.variantId}, #{line.menu.maxBatchQty}, #{line.menu.batchMinutes},
                #{line.menu.name}, #{line.menu.specLabel}, #{line.start}, #{line.end}, 'PLANNED')
            """)
    int insert(long slotId, Allocation line);

    @Update("""
            UPDATE prep_batch SET version = version + 1
            WHERE id = #{batch.id} AND stall_id = #{day.stallId} AND service_date = #{day.serviceDate}
              AND state = 'PLANNED' AND version = #{batch.version} AND slot_id = #{batch.slotId}
              AND capacity - (SELECT COALESCE(SUM(qty),0) FROM batch_item
                  WHERE batch_id = #{batch.id} AND released_at IS NULL) >= #{qty}
            """)
    int merge(Day day, Batch batch, int qty);

    @Insert("INSERT INTO batch_item(batch_id, order_item_id, qty) VALUES(#{batchId}, #{itemId}, #{qty})")
    int allocate(long batchId, long itemId, int qty);

    @Select("SELECT stall_id, service_date FROM prep_batch WHERE stall_id = #{stallId} AND id = #{id}")
    Day day(long stallId, long id);

    @Select("""
            SELECT id, slot_id, station_id, shift_id, variant_id, capacity, batch_minutes, name_snapshot AS name,
                   spec_snapshot AS spec_label, plan_start, plan_end, state, version,
                   (SELECT COALESCE(SUM(qty),0) FROM batch_item WHERE batch_id = #{id} AND released_at IS NULL) AS allocated
            FROM prep_batch WHERE id = #{id} AND stall_id = #{day.stallId} AND service_date = #{day.serviceDate}
            FOR UPDATE
            """)
    Batch lock(Day day, long id);

    String ACTIVE = """
            SELECT a.batch_id, a.order_item_id, i.order_id, i.variant_id, a.qty
            FROM batch_item a JOIN order_item i ON i.id = a.order_item_id
            WHERE a.released_at IS NULL
            """;

    @Select(ACTIVE + " AND i.order_id = #{orderId} ORDER BY a.batch_id, a.order_item_id")
    List<Share> forOrder(long orderId);

    @Select(ACTIVE + " AND a.batch_id = #{batchId} ORDER BY a.order_item_id")
    List<Share> forBatch(long batchId);

    @Select("SELECT id FROM order_item WHERE id = #{id} FOR UPDATE")
    long lockItem(long id);

    @Select("""
            SELECT qty FROM batch_item WHERE batch_id = #{batchId} AND order_item_id = #{orderItemId}
              AND released_at IS NULL FOR UPDATE
            """)
    Integer lockShare(Share share);

    @Update("""
            UPDATE batch_item SET released_at = #{now} WHERE batch_id = #{share.batchId}
              AND order_item_id = #{share.orderItemId} AND released_at IS NULL AND qty = #{share.qty}
            """)
    int release(Share share, LocalDateTime now);

    @Select("SELECT COALESCE(SUM(qty),0) FROM batch_item WHERE batch_id = #{batchId} AND released_at IS NULL")
    int remaining(long batchId);

    @Update("""
            UPDATE prep_batch SET version = version + 1,
                state = IF(#{closed}, 'CLOSED', 'PLANNED'), closed_at = IF(#{closed}, #{now}, NULL)
            WHERE id = #{batch.id} AND stall_id = #{day.stallId} AND service_date = #{day.serviceDate}
              AND state = 'PLANNED' AND version = #{batch.version}
            """)
    int afterRelease(Day day, Batch batch, boolean closed, LocalDateTime now);

    @Update("""
            UPDATE prep_batch SET version = version + 1, state = 'STARTED', started_at = #{now}
            WHERE id = #{batch.id} AND stall_id = #{day.stallId} AND service_date = #{day.serviceDate}
              AND state = 'PLANNED' AND version = #{batch.version}
            """)
    int start(Day day, Batch batch, LocalDateTime now);
}

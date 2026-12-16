package com.canteen.mapper;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import com.canteen.entity.Schedule.Day;
import com.canteen.entity.Schedule.Demand;
import com.canteen.entity.Schedule.Menu;
import com.canteen.vo.CatalogVO;
import com.canteen.vo.ReservationVO.OrderItem;
import com.canteen.vo.ReservationVO.OrderState;
import com.canteen.vo.ReservationVO.Slot;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface OrderMapper {
    record OrderRow(long id, String orderNo, long studentId, long stallId, LocalDate serviceDate, long slotId,
                    String stallName, String pickupLocation, long totalFen, OrderState state, long version,
                    LocalDateTime createdAt, LocalDateTime holdUntil, LocalDateTime startedAt,
                    LocalDateTime cancelledAt, String cancelReason) {
        public Day day() { return new Day(stallId, serviceDate); }
    }

    record ItemRow(long id, long orderId, long menuItemId, long variantId, String name, String specLabel,
                   long unitPriceFen, int qty) {
        public OrderItem view() {
            return new OrderItem(Long.toString(id), Long.toString(menuItemId), Long.toString(variantId),
                    name, specLabel, unitPriceFen, qty, Math.multiplyExact(unitPriceFen, qty));
        }
    }

    record Due(long id, LocalDateTime holdUntil) {}

    String HEADER = """
            SELECT id, order_no, student_id, stall_id, service_date, slot_id,
                   stall_name_snapshot AS stall_name, pickup_location_snapshot AS pickup_location,
                   total_fen, state, version, created_at, hold_until, started_at, cancelled_at, cancel_reason
            FROM orders
            """;

    @Select(HEADER + " WHERE student_id = #{studentId} AND id = #{id}")
    OrderRow owned(long studentId, long id);

    @Select(HEADER + " WHERE id = #{id} FOR UPDATE")
    OrderRow lock(long id);

    @Select("SELECT stall_id, service_date FROM orders WHERE id = #{id}")
    Day day(long id);

    String STUDENT_FILTER = """
            WHERE student_id = #{studentId}
            <if test="state != null"> AND state = #{state}</if>
            """;

    @Select("<script>SELECT COUNT(*) FROM orders " + STUDENT_FILTER + "</script>")
    long count(long studentId, OrderState state);

    @Select("<script>" + HEADER + STUDENT_FILTER +
            " ORDER BY created_at DESC, id DESC LIMIT #{size} OFFSET #{offset}</script>")
    List<OrderRow> page(long studentId, OrderState state, int size, long offset);

    String IDS = """
            <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
            """;

    @Select("<script>" + CapacityMapper.SLOT + " WHERE id IN " + IDS + "</script>")
    List<Slot> slots(List<Long> ids);

    @Select("""
            <script>
            SELECT id, order_id, menu_item_id, variant_id, name_snapshot AS name, spec_snapshot AS spec_label,
                   unit_price_fen, qty FROM order_item WHERE order_id IN
            """ + IDS + " ORDER BY order_id, menu_item_id</script>")
    List<ItemRow> items(List<Long> ids);

    @Select("""
            SELECT id, hold_until FROM orders
            WHERE state = 'PENDING_PAYMENT' AND hold_until <= #{now}
                AND (hold_until > #{after} OR (hold_until = #{after} AND id > #{lastId}))
            ORDER BY hold_until, id LIMIT 100
            """)
    List<Due> due(LocalDateTime now, LocalDateTime after, long lastId);

    @Select("""
            SELECT id FROM orders WHERE stall_id = #{day.stallId} AND service_date = #{day.serviceDate}
                AND state = 'PENDING_PAYMENT' AND hold_until <= #{now}
            ORDER BY hold_until, id LIMIT 100
            """)
    List<Long> dueOnDay(Day day, LocalDateTime now);

    @Select("""
            SELECT COUNT(*) FROM orders WHERE state = 'PENDING_PAYMENT' AND hold_until <= #{now}
            """)
    long backlog(LocalDateTime now);

    @Insert("""
            INSERT INTO orders(order_no, student_id, stall_id, service_date, slot_id, stall_name_snapshot,
                pickup_location_snapshot, state, total_fen, created_at, hold_until)
            VALUES(#{number}, #{studentId}, #{slot.stallId}, #{slot.serviceDate}, #{slot.id}, #{stall.name},
                #{stall.pickupLocation}, 'PENDING_PAYMENT', #{total}, #{now}, #{holdUntil})
            """)
    int insert(String number, long studentId, Slot slot, CatalogVO.Stall stall, long total,
               LocalDateTime now, LocalDateTime holdUntil);

    @Insert("""
            INSERT INTO order_item(order_id, stall_id, service_date, menu_item_id, variant_id,
                name_snapshot, spec_snapshot, unit_price_fen, qty)
            VALUES(#{orderId}, #{line.menu.stallId}, #{line.menu.serviceDate}, #{line.menu.id}, #{line.menu.variantId},
                #{line.menu.name}, #{line.menu.specLabel}, #{line.menu.unitPriceFen}, #{line.quantity})
            """)
    int insertItem(long orderId, Demand line);

    @Update("""
            UPDATE menu_item SET occupied = occupied + #{qty}, version = version + 1
            WHERE id = #{menu.id} AND stall_id = #{menu.stallId} AND service_date = #{menu.serviceDate}
              AND version = #{menu.version} AND unit_price_fen = #{menu.unitPriceFen}
              AND on_sale = 1 AND quota - occupied >= #{qty}
            """)
    int takeMenu(Menu menu, int qty);

    @Update("""
            UPDATE pickup_slot SET occupied = occupied + #{qty}, version = version + 1
            WHERE id = #{slot.id} AND stall_id = #{slot.stallId} AND service_date = #{slot.serviceDate}
              AND version = #{slot.version} AND enabled = 1 AND start_at = #{slot.startAt}
              AND end_at = #{slot.endAt} AND quota - occupied >= #{qty}
            """)
    int takeSlot(Slot slot, int qty);

    @Update("""
            UPDATE orders SET state = 'CANCELLED', cancel_reason = #{reason}, cancelled_at = #{now}, version = version + 1
            WHERE id = #{order.id} AND student_id = #{order.studentId} AND stall_id = #{order.stallId}
              AND service_date = #{order.serviceDate} AND version = #{order.version} AND state = #{order.state}
              AND started_at IS NULL AND ((#{reason} = 'EXPIRED' AND state = 'PENDING_PAYMENT' AND hold_until <= #{now})
                OR (#{reason} = 'USER' AND (state = 'PENDING_PREP' OR (state = 'PENDING_PAYMENT' AND hold_until > #{now}))))
            """)
    int cancel(OrderRow order, LocalDateTime now, String reason);

    @Update("""
            UPDATE menu_item SET occupied = occupied - #{item.qty}, version = version + 1
            WHERE id = #{item.menuItemId} AND stall_id = #{day.stallId} AND service_date = #{day.serviceDate}
              AND variant_id = #{item.variantId} AND version = #{version} AND occupied >= #{item.qty}
            """)
    int returnMenu(Day day, ItemRow item, long version);

    @Update("""
            UPDATE pickup_slot SET occupied = occupied - #{qty}, version = version + 1
            WHERE id = #{slot.id} AND stall_id = #{slot.stallId} AND service_date = #{slot.serviceDate}
              AND version = #{slot.version} AND occupied >= #{qty}
            """)
    int returnSlot(Slot slot, int qty);

    @Update("""
            UPDATE orders SET state = 'PREPARING', started_at = #{now}, version = version + 1
            WHERE id = #{order.id} AND stall_id = #{order.stallId} AND service_date = #{order.serviceDate}
              AND version = #{order.version} AND state = 'PENDING_PREP' AND started_at IS NULL
            """)
    int begin(OrderRow order, LocalDateTime now);
}

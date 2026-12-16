package com.canteen.service;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import com.canteen.common.Ids;
import com.canteen.common.Result;
import com.canteen.config.SessionIdentity;
import com.canteen.dto.ReservationDTO.CreateOrder;
import com.canteen.dto.ReservationDTO.Window;
import com.canteen.entity.Schedule.Day;
import com.canteen.exception.ApiException;
import com.canteen.mapper.BatchMapper;
import com.canteen.mapper.CapacityMapper;
import com.canteen.mapper.CommandMapper;
import com.canteen.mapper.CommandMapper.Key;
import com.canteen.mapper.OrderMapper;
import com.canteen.service.OrderLifecycle.DueOrders;
import com.canteen.service.ReservationService.Cart;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;

import static com.canteen.service.ScheduleTransactions.*;

@Service
public class OrderCommands {
    private final ScheduleTransactions transactions;
    private final CommandMapper commands;
    private final CapacityMapper capacity;
    private final BatchMapper batches;
    private final OrderMapper orders;
    private final ReservationService reservations;
    private final OrderLifecycle lifecycle;
    private final OrderQueryService queries;
    private final ObjectMapper json;

    public OrderCommands(ScheduleTransactions transactions, CommandMapper commands, CapacityMapper capacity,
                         BatchMapper batches, OrderMapper orders, ReservationService reservations,
                         OrderLifecycle lifecycle, OrderQueryService queries, ObjectMapper json) {
        this.transactions = transactions;
        this.commands = commands;
        this.capacity = capacity;
        this.batches = batches;
        this.orders = orders;
        this.reservations = reservations;
        this.lifecycle = lifecycle;
        this.queries = queries;
        this.json = json;
    }

    public JsonNode create(SessionIdentity actor, String key, CreateOrder input, long deadline) {
        long stallId = Ids.parse(input.stallId());
        long slotId = Ids.parse(input.slotId());
        var cart = Cart.from(input.items());
        var window = Window.parse(input.expectedSlotStartAt(), input.expectedSlotEndAt());
        var payload = List.of("createOrder", input.stallId(), input.slotId(),
                input.expectedSlotStartAt(), input.expectedSlotEndAt(), cart.canonical());
        return execute(deadline, actor, null, new Key(actor.id(), "createOrder", key), payload, () -> {
            var slot = require(capacity.slot(stallId, slotId));
            var day = new Day(stallId, slot.serviceDate());
            var stall = transactions.lock(day, true);
            lifecycle.checkDue(day);
            return reservations.reserve(actor.id(), day, stall, slotId, window, cart);
        });
    }

    public JsonNode cancel(SessionIdentity actor, String key, long orderId, long version, long deadline) {
        var payload = List.of("cancelMyOrder", Long.toString(orderId), version);
        return execute(deadline, actor, null, new Key(actor.id(), "cancelMyOrder", key), payload, () -> {
            var day = require(orders.owned(actor.id(), orderId)).day();
            transactions.lock(day, false);
            lifecycle.cancel(actor.id(), orderId, version, day);
            return queries.detail(actor.id(), orderId);
        });
    }

    public JsonNode start(SessionIdentity actor, String key, long stallId, long batchId, long version, long deadline) {
        var payload = List.of("startBatch", Long.toString(stallId), Long.toString(batchId), version);
        return execute(deadline, actor, stallId, new Key(actor.id(), "startBatch", key), payload, () -> {
            var day = require(batches.day(stallId, batchId));
            transactions.lock(day, false);
            return lifecycle.start(day, batchId, version);
        });
    }

    private JsonNode execute(long end, SessionIdentity actor, Long managedStall, Key key,
                             List<?> payload, Supplier<?> action) {
        if (!key.requestKey().matches("[A-Za-z0-9._:-]{1,128}")) {
            throw ApiException.invalid("幂等键无效");
        }
        byte[] hash = digest(payload);
        for (int round = 0; ; round++) {
            try {
                return transactions.write(end, () -> {
                    transactions.authorize(actor, managedStall);
                    return once(key, hash, action);
                });
            } catch (DueOrders due) {
                // 先退出原事务，释放日锁和未提交的键，再逐笔回收并重新尝试。
                if (round == 2) {
                    throw ApiException.busy();
                }
                for (long id : due.ids) {
                    lifecycle.expire(id, end);
                }
            }
        }
    }

    private JsonNode once(Key key, byte[] hash, Supplier<?> action) {
        var receipt = commands.lock(key);
        if (receipt == null) {
            // 首次并发可同时读到空，仍由主键占位和锁定重读裁决。
            commands.claim(key, hash);
            receipt = commands.lock(key);
        } else if (receipt.responseJson() == null) {
            throw new IllegalStateException("已提交的幂等记录缺少结果");
        }
        if (!MessageDigest.isEqual(hash, receipt.requestHash())) {
            throw ApiException.conflict("KEY_REUSED", "同一幂等键已绑定其他请求", Map.of());
        }
        try {
            if (receipt.responseJson() != null) {
                JsonNode result = json.readTree(receipt.responseJson());
                long id = Ids.parse(result.at("/data/id").asText());
                if ("startBatch".equals(key.operation())) {
                    require(batches.day(Ids.parse(result.at("/data/stallId").asText()), id));
                } else {
                    require(orders.owned(key.actorId(), id));
                }
                return result;
            }
            JsonNode result = json.valueToTree(Result.success(action.get()));
            changed(commands.complete(key, Ids.parse(result.at("/data/id").asText()), json.writeValueAsString(result)));
            return result;
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("命令结果序列化失败", ex);
        }
    }

    private byte[] digest(List<?> payload) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(json.writeValueAsBytes(payload));
        } catch (JsonProcessingException | NoSuchAlgorithmException ex) {
            throw new IllegalStateException("命令摘要计算失败", ex);
        }
    }
}

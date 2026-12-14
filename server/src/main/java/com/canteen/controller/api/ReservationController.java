package com.canteen.controller.api;

import java.util.List;
import com.canteen.common.Ids;
import com.canteen.common.PageResult;
import com.canteen.common.Result;
import com.canteen.config.CommandDeadlineFilter;
import com.canteen.config.SessionIdentity;
import com.canteen.dto.ReservationDTO;
import com.canteen.service.OrderCommands;
import com.canteen.service.OrderQueryService;
import com.canteen.service.ReservationService;
import com.canteen.vo.ReservationVO.Order;
import com.canteen.vo.ReservationVO.OrderState;
import com.canteen.vo.ReservationVO.SlotOffer;
import com.fasterxml.jackson.databind.JsonNode;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class ReservationController {
    private final ReservationService reservations;
    private final OrderCommands commands;
    private final OrderQueryService queries;

    public ReservationController(ReservationService reservations, OrderCommands commands, OrderQueryService queries) {
        this.reservations = reservations;
        this.commands = commands;
        this.queries = queries;
    }

    @Operation(operationId = "slotOffers")
    @PostMapping("/student/slot-offers")
    public Result<List<SlotOffer>> offers(@RequestBody @Valid ReservationDTO.Cart input) {
        return Result.success(reservations.offers(input));
    }

    @Operation(operationId = "createOrder")
    @PostMapping("/student/orders")
    public JsonNode create(@AuthenticationPrincipal SessionIdentity actor,
                           @RequestAttribute(CommandDeadlineFilter.DEADLINE) long deadline,
                           @RequestHeader("Idempotency-Key") String key,
                           @RequestBody @Valid ReservationDTO.CreateOrder input) {
        return commands.create(actor, key, input, deadline);
    }

    @Operation(operationId = "myOrders")
    @GetMapping("/student/orders")
    public Result<PageResult<Order>> page(@AuthenticationPrincipal SessionIdentity actor,
                                          @RequestParam(defaultValue = "1") @Min(1) int page,
                                          @RequestParam(defaultValue = "20") @Min(1) @Max(100) int pageSize,
                                          @RequestParam(required = false) OrderState state) {
        return Result.success(queries.page(actor.id(), state, page, pageSize));
    }

    @Operation(operationId = "getMyOrder")
    @GetMapping("/student/orders/{orderId}")
    public Result<Order> detail(@AuthenticationPrincipal SessionIdentity actor, @PathVariable String orderId) {
        return Result.success(queries.detail(actor.id(), Ids.parse(orderId)));
    }

    @Operation(operationId = "cancelMyOrder")
    @PostMapping("/student/orders/{orderId}/cancel")
    public JsonNode cancel(@AuthenticationPrincipal SessionIdentity actor, @PathVariable String orderId,
                           @RequestAttribute(CommandDeadlineFilter.DEADLINE) long deadline,
                           @RequestHeader("Idempotency-Key") String key,
                           @RequestBody @Valid ReservationDTO.VersionCommand input) {
        return commands.cancel(actor, key, Ids.parse(orderId), input.version(), deadline);
    }

    @Operation(operationId = "startBatch")
    @PostMapping("/staff/stalls/{stallId}/batches/{batchId}/start")
    public JsonNode start(@AuthenticationPrincipal SessionIdentity actor, @PathVariable String stallId,
                          @RequestAttribute(CommandDeadlineFilter.DEADLINE) long deadline,
                          @PathVariable String batchId, @RequestHeader("Idempotency-Key") String key,
                          @RequestBody @Valid ReservationDTO.VersionCommand input) {
        return commands.start(actor, key, Ids.parse(stallId), Ids.parse(batchId), input.version(), deadline);
    }
}

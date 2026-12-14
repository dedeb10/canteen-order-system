package com.canteen.controller.api;

import java.util.List;
import com.canteen.common.Ids;
import com.canteen.common.Result;
import com.canteen.config.SessionIdentity;
import com.canteen.dto.ReservationDTO;
import com.canteen.entity.Schedule.Day;
import com.canteen.service.CapacityService;
import com.canteen.vo.ReservationVO.Shift;
import com.canteen.vo.ReservationVO.Slot;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/staff/stalls/{stallId}")
public class CapacityController {
    private final CapacityService capacity;

    public CapacityController(CapacityService capacity) {
        this.capacity = capacity;
    }

    @Operation(operationId = "listManagedSlots")
    @GetMapping("/slots")
    public Result<List<Slot>> slots(@PathVariable String stallId, @RequestParam String serviceDate) {
        return Result.success(capacity.slots(new Day(Ids.parse(stallId), ReservationDTO.date(serviceDate))));
    }

    @Operation(operationId = "createSlots")
    @PostMapping("/slots")
    public Result<Slot> createSlot(@AuthenticationPrincipal SessionIdentity actor, @PathVariable String stallId,
                                   @RequestBody @Valid ReservationDTO.SlotCreate input) {
        return Result.success(capacity.createSlot(actor, Ids.parse(stallId), input));
    }

    @Operation(operationId = "updateSlots")
    @PutMapping("/slots/{resourceId}")
    public Result<Slot> updateSlot(@AuthenticationPrincipal SessionIdentity actor, @PathVariable String stallId,
                                   @PathVariable String resourceId, @RequestBody @Valid ReservationDTO.SlotUpdate input) {
        return Result.success(capacity.updateSlot(actor, Ids.parse(stallId), Ids.parse(resourceId), input));
    }

    @Operation(operationId = "listManagedShifts")
    @GetMapping("/shifts")
    public Result<List<Shift>> shifts(@PathVariable String stallId, @RequestParam String serviceDate) {
        return Result.success(capacity.shifts(new Day(Ids.parse(stallId), ReservationDTO.date(serviceDate))));
    }

    @Operation(operationId = "createShifts")
    @PostMapping("/shifts")
    public Result<Shift> createShift(@AuthenticationPrincipal SessionIdentity actor, @PathVariable String stallId,
                                     @RequestBody @Valid ReservationDTO.ShiftCreate input) {
        return Result.success(capacity.createShift(actor, Ids.parse(stallId), input));
    }

    @Operation(operationId = "updateShifts")
    @PutMapping("/shifts/{resourceId}")
    public Result<Shift> updateShift(@AuthenticationPrincipal SessionIdentity actor, @PathVariable String stallId,
                                     @PathVariable String resourceId, @RequestBody @Valid ReservationDTO.ShiftUpdate input) {
        return Result.success(capacity.updateShift(actor, Ids.parse(stallId), Ids.parse(resourceId), input));
    }
}

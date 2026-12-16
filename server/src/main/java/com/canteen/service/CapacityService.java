package com.canteen.service;

import java.time.LocalDate;
import java.util.List;
import java.util.function.Supplier;
import com.canteen.config.SessionIdentity;
import com.canteen.dto.ReservationDTO;
import com.canteen.dto.ReservationDTO.Window;
import com.canteen.entity.Schedule.Day;
import com.canteen.exception.ApiException;
import com.canteen.mapper.CapacityMapper;
import com.canteen.mapper.CatalogMapper;
import com.canteen.vo.ReservationVO.Shift;
import com.canteen.vo.ReservationVO.Slot;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import static com.canteen.common.Ids.parse;
import static com.canteen.service.ScheduleTransactions.*;

@Service
public class CapacityService {
    private final CapacityMapper capacity;
    private final CatalogMapper catalog;
    private final ScheduleTransactions transactions;

    public CapacityService(CapacityMapper capacity, CatalogMapper catalog, ScheduleTransactions transactions) {
        this.capacity = capacity;
        this.catalog = catalog;
        this.transactions = transactions;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<Slot> slots(Day day) {
        require(catalog.stall(day.stallId()));
        return capacity.slots(day);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<Shift> shifts(Day day) {
        require(catalog.stall(day.stallId()));
        return capacity.shifts(day);
    }

    public Slot createSlot(SessionIdentity actor, long stallId, ReservationDTO.SlotCreate input) {
        var window = Window.parse(input.startAt(), input.endAt());
        var day = new Day(stallId, ReservationDTO.date(input.serviceDate()));
        window.checkDay(day.serviceDate());
        return manage(actor, stallId, () -> {
            transactions.lock(day, false);
            checkSlot(day, window, 0);
            changed(capacity.insertSlot(day, window, input.quota(), input.enabled()));
            return capacity.slot(stallId, catalog.lastInsertedId());
        });
    }

    public Slot updateSlot(SessionIdentity actor, long stallId, long id, ReservationDTO.SlotUpdate input) {
        var window = Window.parse(input.startAt(), input.endAt());
        return manage(actor, stallId, () -> {
            LocalDate date = require(capacity.slot(stallId, id)).serviceDate();
            window.checkDay(date);
            var day = new Day(stallId, date);
            transactions.lock(day, false);
            var slot = require(capacity.lockSlot(stallId, id));
            checkVersion(slot.version(), input.version());
            checkSlot(day, window, id);
            if (slot.occupied() > input.quota()) {
                throw ApiException.conflict("时段配额低于已占用份数");
            }
            if ((!window.start().equals(slot.startAt()) || !window.end().equals(slot.endAt()))
                    && capacity.referenced(slot)) {
                throw ApiException.conflict("已引用的取餐时段不可改时");
            }
            if (capacity.updateSlot(slot, window, input.quota(), input.enabled()) != 1) {
                throw ApiException.versionConflict();
            }
            return capacity.slot(stallId, id);
        });
    }

    public Shift createShift(SessionIdentity actor, long stallId, ReservationDTO.ShiftCreate input) {
        long stationId = parse(input.stationId());
        var window = Window.parse(input.startAt(), input.endAt());
        var day = new Day(stallId, ReservationDTO.date(input.serviceDate()));
        window.checkDay(day.serviceDate());
        return manage(actor, stallId, () -> {
            transactions.lock(day, false);
            var station = catalog.station(stallId, stationId);
            if (station == null || !station.enabled()) {
                throw ApiException.invalid("须选择本档口已启用工位");
            }
            checkShift(day, stationId, window, 0);
            changed(capacity.insertShift(day, stationId, window));
            return capacity.shift(stallId, catalog.lastInsertedId());
        });
    }

    public Shift updateShift(SessionIdentity actor, long stallId, long id, ReservationDTO.ShiftUpdate input) {
        var window = Window.parse(input.startAt(), input.endAt());
        return manage(actor, stallId, () -> {
            LocalDate date = require(capacity.shift(stallId, id)).serviceDate();
            window.checkDay(date);
            var day = new Day(stallId, date);
            transactions.lock(day, false);
            var shift = require(capacity.lockShift(stallId, id));
            checkVersion(shift.version(), input.version());
            checkShift(day, shift.stationId(), window, id);
            if (capacity.cutsBatch(id, window)) {
                throw ApiException.conflict("班次不能截断既有制作计划");
            }
            if (capacity.updateShift(stallId, shift, window) != 1) {
                throw ApiException.versionConflict();
            }
            return capacity.shift(stallId, id);
        });
    }

    private <T> T manage(SessionIdentity actor, long stallId, Supplier<T> command) {
        return transactions.write(deadline(), () -> {
            transactions.authorize(actor, stallId);
            return command.get();
        });
    }

    private void checkSlot(Day day, Window window, long excluded) {
        if (capacity.slots(day).stream().anyMatch(s -> s.id() != excluded && s.startAt().isBefore(window.end())
                && s.endAt().isAfter(window.start()))) {
            throw ApiException.conflict("取餐时段重叠");
        }
    }

    private void checkShift(Day day, long stationId, Window window, long excluded) {
        if (capacity.shifts(day).stream().anyMatch(s -> s.id() != excluded && s.stationId() == stationId
                && s.startAt().isBefore(window.end()) && s.endAt().isAfter(window.start()))) {
            throw ApiException.conflict("同一工位班次重叠");
        }
    }
}

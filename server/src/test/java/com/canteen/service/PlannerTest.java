package com.canteen.service;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import com.canteen.entity.Schedule.Allocation;
import com.canteen.entity.Schedule.Batch;
import com.canteen.entity.Schedule.Demand;
import com.canteen.entity.Schedule.Menu;
import com.canteen.entity.Schedule.Snapshot;
import com.canteen.vo.ReservationVO.Shift;
import com.canteen.vo.ReservationVO.Slot;
import com.canteen.vo.ReservationVO.SlotOffer;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PlannerTest {
    private final LocalDate day = LocalDate.of(2027, 4, 8);
    private final LocalDateTime noon = day.atTime(12, 0);
    private final Slot target = slot(31, 0, 20);
    private final Shift wok = shift(11, -60, 30);
    private final Shift soup = shift(12, -60, 30);
    private final Batch old = new Batch(21, 31, 11, 11, 61, 4, 6, "炒饭", "原味",
            noon.minusMinutes(6), noon, "PLANNED", 0, 2);

    @Test
    void parallelStationsUseStableInputOrderAndKeepExistingPlans() {
        var cart = List.of(rice(2), broth(1));
        var dayPlan = new Snapshot(List.of(target), List.of(soup, wok), List.of());
        var plan = new Planner(dayPlan, cart, noon.minusMinutes(20)).plan(target);
        assertThat(plan.allocations()).extracting(Allocation::start)
                .containsExactly(noon.minusMinutes(6), noon.minusMinutes(3));
        assertThat(plan.holdUntil()).isEqualTo(noon.minusMinutes(15));
        assertThat(new Planner(dayPlan, cart.reversed(), noon.minusMinutes(20)).plan(target)).isEqualTo(plan);
        var next = new Planner(new Snapshot(List.of(target), List.of(wok), List.of(old)),
                List.of(rice(2)), noon.minusMinutes(19)).plan(target);
        assertThat(next.allocations()).singleElement().satisfies(a -> {
            assertThat(a.existing()).isEqualTo(old);
            assertThat(a.qty()).isEqualTo(2);
        });
    }

    @Test
    void mergeThenSplitAndClipHoldAtEarliestStart() {
        var snapshot = new Snapshot(List.of(target), List.of(wok), List.of(old));
        var next = new Planner(snapshot, List.of(rice(3)), noon.minusMinutes(14)).plan(target);
        assertThat(next.allocations()).extracting(Allocation::qty).containsExactly(2, 1);
        assertThat(next.allocations()).extracting(Allocation::start)
                .containsExactly(noon.minusMinutes(6), noon.minusMinutes(12));
        assertThat(next.holdUntil()).isEqualTo(noon.minusMinutes(12).minusSeconds(1));
        var both = new Planner(new Snapshot(List.of(target), List.of(soup), List.of()),
                List.of(broth(2)), noon.minusMinutes(20)).plan(target);
        assertThat(both.allocations()).extracting(Allocation::start)
                .containsExactly(noon.minusMinutes(3), noon.minusMinutes(6));
    }

    @Test
    void sharedTimelineAcrossSlotsAndNoSplicingOfAdjacentShifts() {
        var b = slot(32, 5, 20);
        var c = slot(33, 10, 20);
        var snapshot = new Snapshot(List.of(c, b, target), List.of(shift(11, -6, 20)), List.of(old));
        var planner = new Planner(snapshot, List.of(rice(3)), noon.minusMinutes(20));
        assertThat(planner.plan(b).reason()).isEqualTo("NO_PLAN");
        assertThat(planner.alternatives(32)).containsExactly("33");
        var adjacent = new Snapshot(List.of(target), List.of(shift(11, -6, -3),
                new Shift(51, 11, day, noon.minusMinutes(3), noon, 0)), List.of());
        assertThat(new Planner(adjacent, List.of(rice(1)), noon.minusMinutes(20)).plan(target).reason())
                .isEqualTo("NO_PLAN");
    }

    @Test
    void wholeCartFailsEvenWhenFirstStationCanMakeItsPart() {
        var planner = new Planner(new Snapshot(List.of(target), List.of(wok), List.of()),
                List.of(rice(2), broth(1)), noon.minusMinutes(20));
        assertThat(planner.plan(target).reason()).isEqualTo("NO_PLAN");
        assertThat(planner.plan(target).allocations()).isEmpty();
    }

    @Test
    void offersAreIndependentOrderedAndRespectCapacityFirst() {
        var slots = List.of(slot(33, 10, 20), target, slot(34, 15, 20), slot(32, 5, 1));
        var planner = new Planner(new Snapshot(slots, List.of(shift(11, 0, 20)), List.of()),
                List.of(rice(2)), noon.minusMinutes(20));
        assertThat(planner.offers()).extracting(SlotOffer::reasonCode).containsExactly("NO_PLAN", "SLOT_FULL", null, null);
        assertThat(planner.alternatives(31)).containsExactly("33", "34");
        assertThat(new Planner(new Snapshot(slots, List.of(wok), List.of()), List.of(rice(1)), noon.plusHours(1))
                .offers()).isEmpty();
    }

    @Test
    void cutoffIsStrictForBothExistingAndNewBatches() {
        var snapshot = new Snapshot(List.of(target), List.of(wok), List.of(old));
        var cutoff = noon.minusMinutes(6).minusSeconds(1);
        assertThat(new Planner(snapshot, List.of(rice(1)), noon.minusMinutes(8)).plan(target).holdUntil()).isEqualTo(cutoff);
        assertThat(new Planner(snapshot, List.of(rice(1)), cutoff).plan(target).reason()).isEqualTo("NO_PLAN");
        var empty = new Snapshot(List.of(target), List.of(wok), List.of());
        assertThat(new Planner(empty, List.of(rice(1)), cutoff).plan(target).reason()).isEqualTo("NO_PLAN");
        assertThat(new Planner(empty, List.of(rice(1)), cutoff.minusNanos(1_000_000)).plan(target).holdUntil())
                .isEqualTo(cutoff);
    }

    @Test
    void rejectsOversizedDemandAndCorruptTimeline() {
        var large = slot(31, 0, Integer.MAX_VALUE);
        var planner = new Planner(new Snapshot(List.of(large), List.of(soup), List.of()),
                List.of(broth(Integer.MAX_VALUE)), noon.minusHours(2));
        assertThat(planner.plan(large).reason()).isEqualTo("NO_PLAN");
        var corrupt = new Snapshot(List.of(target), List.of(wok), List.of(old, old));
        assertThatThrownBy(() -> new Planner(corrupt, List.of(rice(1)), noon.minusMinutes(20)))
                .isInstanceOf(IllegalStateException.class);
    }

    private Slot slot(long id, int offset, int capacity) {
        return new Slot(id, 7, day, noon.plusMinutes(offset), noon.plusMinutes(offset + 5),
                capacity, 0, capacity, true, 0);
    }

    private Shift shift(long station, int from, int to) {
        return new Shift(station, station, day, noon.plusMinutes(from), noon.plusMinutes(to), 0);
    }

    private Demand rice(int qty) {
        return new Demand(new Menu(81, 7, day, 61, 11, "炒饭", "原味", 4, 6, true, true, 1200, 20, 0, 0), qty);
    }

    private Demand broth(int qty) {
        return new Demand(new Menu(82, 7, day, 62, 12, "汤品", "小份", 1, 3, true, true, 300, 20, 0, 0), qty);
    }
}

package com.canteen;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.RepeatedTest;

import static org.assertj.core.api.Assertions.assertThat;

class M2ConcurrencyTest extends M2HttpSupport {
    @RepeatedTest(20)
    void lastMenuPortionIsTakenOnceEvenAfterTwoSuccessfulQuotes() throws Exception {
        var m = meal(1, 20, "11:00");
        var input = order(m.slot(), rice(m, 1));
        for (var student : List.of(alice, bob)) {
            assertThat(student.post(OFFERS, cart(m.date(), rice(m, 1))).ok().get(0).path("canBook").asBoolean()).isTrue();
        }
        var replies = race(() -> alice.command(ORDERS, input), () -> bob.command(ORDERS, input));
        var order = winner(replies, "MENU_SHORTAGE").ok();
        assertThat(occupied(m.rice())).isOne();
        assertThat(slotQty(m.slot())).isOne();
        assertThat(number("SELECT version FROM menu_item WHERE id=?", m.rice())).isOne();
        assertThat(number("SELECT version FROM pickup_slot WHERE id=?", id(m.slot()))).isOne();
        assertThat(number("SELECT COUNT(*) FROM orders WHERE slot_id=?", id(m.slot()))).isOne();
        assertThat(number("SELECT COUNT(*) FROM batch_item WHERE batch_id=?", batch(m))).isOne();
        assertThat(number("SELECT student_id FROM orders WHERE id=?", id(order)))
                .isEqualTo(replies.getFirst().status() == 200 ? alice.id : bob.id);
    }

    @RepeatedTest(20)
    void lastSlotPortionAndLastStationIntervalAreExclusive() throws Exception {
        var m = meal(20, 1, "11:00");
        var a = order(m.slot(), rice(m, 1));
        var b = order(m.slot(), item(m.broth(), 1, 300));
        var full = race(() -> alice.command(ORDERS, a), () -> bob.command(ORDERS, b));
        winner(full, "SLOT_FULL");
        assertThat(occupied(m.rice()) + occupied(m.broth())).isOne();
        assertThat(slotQty(m.slot())).isOne();

        var tight = meal(20, 20, "11:54");
        var second = menu(tight.date(), variant(wok, "炒面", 1, 6), 500, 10);
        var firstOrder = order(tight.slot(), rice(tight, 1));
        var secondOrder = order(tight.slot(), item(second, 1, 500));
        winner(race(() -> alice.command(ORDERS, firstOrder), () -> bob.command(ORDERS, secondOrder)), "NO_PLAN");
        assertThat(occupied(tight.rice()) + occupied(second)).isOne();
        assertThat(number("SELECT COUNT(*) FROM prep_batch WHERE slot_id=?", id(tight.slot()))).isOne();
    }

    @RepeatedTest(20)
    void differentSlotsShareOneTimelineAndLastMergeSeatIsExclusive() throws Exception {
        var m = meal(20, 20, "11:54");
        var b = slot(m.date(), "12:05", "12:10", 10);
        var aOrder = order(m.slot(), rice(m, 1));
        var bOrder = order(b, rice(m, 1));
        winner(race(() -> alice.command(ORDERS, aOrder), () -> bob.command(ORDERS, bOrder)), "NO_PLAN");
        assertThat(slotQty(m.slot()) + slotQty(b)).isOne();

        var merge = meal(20, 20, "11:54");
        alice.command(ORDERS, order(merge.slot(), rice(merge, 3))).ok();
        var last = order(merge.slot(), rice(merge, 1));
        winner(race(() -> alice.command(ORDERS, last), () -> bob.command(ORDERS, last)), "NO_PLAN");
        assertThat(occupied(merge.rice())).isEqualTo(4);
        assertThat(number("SELECT version FROM prep_batch WHERE id=?", batch(merge))).isOne();
    }

    @RepeatedTest(20)
    void emptyDayAndOriginalVersionsSerializeCompetingManagementWrites() throws Exception {
        String date = day();
        var create = slotBody(date, "11:30", "11:45", 20);
        var slots = race(() -> staff.post(path + "/slots", create), () -> admin.post(path + "/slots", create));
        var slot = winner(slots, "STATE_CHANGED").ok();
        assertThat(number("SELECT COUNT(*) FROM stall_day WHERE stall_id=? AND service_date=?", stall, date)).isOne();
        String slotUrl = path + "/slots/" + id(slot);
        var edit = window(date, "11:30", "11:45").put("enabled", true).put("quota", 1).put("version", 0);
        var result = winner(race(() -> staff.put(slotUrl, edit), () -> admin.put(slotUrl, edit)), "VERSION_CONFLICT");
        assertThat(result.ok().path("version").asLong()).isOne();

        String url = path + "/shifts";
        var shift = shiftBody(date, wok, "11:00", "12:00");
        var shifts = race(() -> admin.post(url, shift), () -> staff.post(url, shift));
        String target = url + "/" + id(winner(shifts, "STATE_CHANGED").ok());
        var update = window(date, "11:15", "12:00").put("version", 0);
        winner(race(() -> admin.put(target, update), () -> staff.put(target, update)), "VERSION_CONFLICT");
        assertThat(number("SELECT version FROM station_shift WHERE stall_id=? AND service_date=?", stall, date)).isOne();
    }

    @RepeatedTest(20)
    void sameKeyReplaysOnlyItsCommittedSnapshotIncludingAfterCancel() throws Exception {
        var m = meal();
        var a = order(m.slot(), rice(m, 1), item(m.broth(), 1, 300));
        var b = order(m.slot(), item(m.broth(), 1, 300), rice(m, 1));
        String key = key();
        var pair = race(() -> alice.command(ORDERS, a, key), () -> alice.command(ORDERS, b, key));
        var original = pair.getFirst().ok();
        assertThat(pair.getLast().ok()).isEqualTo(original);
        assertThat(number("SELECT COUNT(*) FROM orders WHERE slot_id=?", id(m.slot()))).isOne();
        assertThat(occupied(m.rice())).isOne();
        assertThat(occupied(m.broth())).isOne();
        alice.command(ORDERS, order(m.slot(), rice(m, 2)), key).error(409, "KEY_REUSED");
        var url = cancel(id(original));
        var cancels = race(() -> alice.command(url, V0, key), () -> alice.command(url, V0, key));
        assertThat(cancels.getFirst().ok()).isEqualTo(cancels.getLast().ok());
        assertThat(alice.command(ORDERS, b, key).ok()).isEqualTo(original);
        assertThat(alice.get(ORDERS + "/" + id(original)).ok().path("state").asText()).isEqualTo("CANCELLED");
        assertThat(slotQty(m.slot())).isZero();
        assertThat(number("SELECT version FROM pickup_slot WHERE id=?", id(m.slot()))).isEqualTo(2);
    }

    @RepeatedTest(20)
    void confirmedOrderCancellationAndStartHaveOneWinner() throws Exception {
        var m = meal();
        String orderId = id(alice.command(ORDERS, order(m.slot(), rice(m, 1))).ok());
        confirm(orderId);
        long batchId = batch(m);
        var command = Map.of("version", 1);
        var replies = race(() -> alice.command(cancel(orderId), command), () -> staff.command(start(batchId), command));
        winner(replies, "VERSION_CONFLICT");
        boolean cancelled = replies.getFirst().status() == 200;
        assertThat(value("SELECT state FROM orders WHERE id=?", orderId)).isEqualTo(cancelled ? "CANCELLED" : "PREPARING");
        assertThat(value("SELECT state FROM prep_batch WHERE id=?", batchId)).isEqualTo(cancelled ? "CLOSED" : "STARTED");
        assertThat(occupied(m.rice())).isEqualTo(cancelled ? 0 : 1);
        assertThat(number("SELECT version FROM orders WHERE id=?", orderId)).isEqualTo(2);
        assertThat(number("SELECT version FROM prep_batch WHERE id=?", batchId)).isEqualTo(2);
    }

    @RepeatedTest(20)
    void shiftEditsAndRecipeDisableRespectBookingLocks() throws Exception {
        var m = meal();
        var shifts = staff.get(path + "/shifts?serviceDate=" + m.date()).ok();
        String shiftPath = path + "/shifts/" + id(shifts.get(0));
        var shorten = window(m.date(), "11:55", "12:30").put("version", 0);
        var input = order(m.slot(), rice(m, 1));
        var shifted = race(() -> admin.put(shiftPath, shorten), () -> alice.command(ORDERS, input));
        boolean changed = shifted.getFirst().status() == 200;
        winner(shifted, changed ? "NO_PLAN" : "STATE_CHANGED");
        assertThat(occupied(m.rice())).isEqualTo(changed ? 0 : 1);

        var next = meal();
        String variant = variant(wok, "测试规格", 4, 6);
        String menu = menu(next.date(), variant, 1200, 10);
        String dish = value("SELECT dish_id FROM dish_variant WHERE id=?", variant);
        var disable = Map.of("id", variant, "stationId", wok, "label", "原味", "maxBatchQty", 4,
                "batchMinutes", 6, "enabled", false);
        var edit = Map.of("name", "测试规格", "category", "主食", "description", "", "imageUrl", "",
                "variants", List.of(disable));
        var payload = order(next.slot(), item(menu, 1, 1200));
        var disabled = race(() -> admin.put(path + "/dishes/" + dish, edit), () -> alice.command(ORDERS, payload));
        disabled.getFirst().ok();
        if (disabled.getLast().status() == 200) {
            assertThat(occupied(menu)).isOne();
            assertThat(number("SELECT COUNT(*) FROM prep_batch WHERE variant_id=?", variant)).isOne();
        } else {
            disabled.getLast().error(409, "MENU_UNAVAILABLE");
            assertThat(occupied(menu)).isZero();
        }
        alice.command(ORDERS, payload).error(409, "MENU_UNAVAILABLE");
    }

    @RepeatedTest(20)
    void menuRepricingAndBookingCannotBothCommitOldSnapshots() throws Exception {
        var m = meal();
        var price = Map.of("unitPriceFen", 1300, "quota", 20, "onSale", true, "version", 0);
        var input = order(m.slot(), rice(m, 1));
        var replies = race(() -> staff.put(path + "/menu-items/" + m.rice(), price), () -> alice.command(ORDERS, input));
        boolean repriced = replies.getFirst().status() == 200;
        winner(replies, repriced ? "PRICE_CHANGED" : "VERSION_CONFLICT");
        assertThat(number("SELECT unit_price_fen FROM menu_item WHERE id=?", m.rice())).isEqualTo(repriced ? 1300 : 1200);
        assertThat(occupied(m.rice())).isEqualTo(repriced ? 0 : 1);
        assertThat(number("SELECT version FROM menu_item WHERE id=?", m.rice())).isOne();
    }
}

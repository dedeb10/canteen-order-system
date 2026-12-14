package com.canteen;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class M2IntegrationTest extends M2HttpSupport {
    @Test
    void repricesAndRechecksTheWholeCartAfterOffer() {
        var m = meal(3, 20, "11:00");
        var body = order(m.slot(), rice(m, 2));
        var cart = cart(m.date(), rice(m, 2));
        String menuPath = path + "/menu-items/" + m.rice();
        assertThat(alice.post(OFFERS, cart).ok().get(0).path("canBook").asBoolean()).isTrue();
        staff.put(menuPath, Map.of("unitPriceFen", 1300, "quota", 3, "version", 0, "onSale", true)).ok();
        String key = key();
        for (var response : List.of(alice.post(OFFERS, cart), alice.command(ORDERS, body, key))) {
            var data = response.error(409, "PRICE_CHANGED");
            assertThat(data.path("menuItemId").asText()).isEqualTo(m.rice());
            assertThat(data.path("expectedUnitPriceFen").asInt()).isEqualTo(1200);
            assertThat(data.path("currentUnitPriceFen").asInt()).isEqualTo(1300);
        }
        assertThat(occupied(m.rice())).isZero();
        var corrected = item(m.rice(), 2, 1300);
        assertThat(alice.post(OFFERS, cart(m.date(), corrected)).ok().get(0).path("canBook").asBoolean()).isTrue();
        var sale = bob.command(ORDERS, order(m.slot(), corrected), key).ok();
        assertThat(sale.path("totalFen").asInt()).isEqualTo(2600);
        for (var result : List.of(alice.post(OFFERS, cart(m.date(), corrected)),
                alice.command(ORDERS, order(m.slot(), corrected), key))) {
            var error = result.error(409, "MENU_SHORTAGE");
            assertThat(error.path("availableQty").asInt()).isOne();
            assertThat(error.path("menuItemId").asText()).isEqualTo(m.rice());
        }
        staff.put(menuPath, Map.of("unitPriceFen", 1400, "quota", 3, "version", 2, "onSale", false)).ok();
        alice.command(ORDERS, body, key).error(409, "MENU_UNAVAILABLE");
        alice.post(OFFERS, cart).error(409, "MENU_UNAVAILABLE");
        assertThat(bob.get(ORDERS + "/" + id(sale)).ok().path("totalFen").asInt()).isEqualTo(2600);
        bob.command(cancel(id(sale)), V0).ok();
        assertThat(number("SELECT on_sale FROM menu_item WHERE id=?", m.rice())).isZero();
        assertThat(occupied(m.rice())).isZero();
    }

    @Test
    void rejectsMovedDisabledOrFullSlotsAndProtectsCommittedPlans() {
        var m = meal(20, 3, "11:00");
        String url = path + "/slots/" + id(m.slot());
        var edit = window(m.date(), "12:00", "12:06").put("quota", 3).put("enabled", true).put("version", 0);
        var moved = staff.put(url, edit).ok();
        var payload = order(moved, rice(m, 2));
        alice.command(ORDERS, order(m.slot(), rice(m, 2))).error(409, "SLOT_CHANGED");
        staff.put(url, edit.put("enabled", false).put("version", 1)).ok();
        alice.command(ORDERS, payload).error(409, "SLOT_UNAVAILABLE");
        assertThat(alice.post(OFFERS, cart(m.date(), rice(m, 2))).ok().isEmpty()).isTrue();
        staff.put(url, edit.put("enabled", true).put("version", 2)).ok();
        assertThat(alice.post(OFFERS, cart(m.date(), rice(m, 2))).ok().get(0).path("canBook").asBoolean()).isTrue();
        var sale = bob.command(ORDERS, payload).ok();
        var error = alice.command(ORDERS, payload).error(409, "SLOT_FULL");
        assertThat(error.path("alternativeSlotIds").isArray()).isTrue();
        assertThat(error.path("alternativeSlotIds").isEmpty()).isTrue();
        staff.put(url, edit.put("version", 4).put("quota", 1)).error(409, "STATE_CHANGED");
        staff.put(url, edit.put("quota", 2)).ok();
        var shifts = staff.get(path + "/shifts?serviceDate=" + m.date()).ok();
        staff.put(path + "/shifts/" + id(shifts.get(0)), window(m.date(), "11:55", "12:10").put("version", 0))
                .error(409, "STATE_CHANGED");
        bob.command(cancel(id(sale)), V0).ok();
        staff.put(url, edit.put("endAt", m.date() + "T12:07:00+08:00").put("version", 6)).error(409, "STATE_CHANGED");
        staff.put(path + "/shifts/" + id(shifts.get(0)), window(m.date(), "11:55", "12:10").put("version", 0)).ok();
    }

    @Test
    void orderListIsScopedFilteredAndStableOnTies() {
        var user = client("STUDENT", null);
        var m = meal();
        var order = order(m.slot(), rice(m, 1));
        var one = user.command(ORDERS, order).ok();
        var two = user.command(ORDERS, order).ok();
        jdbc.update("UPDATE orders SET created_at=CURRENT_TIMESTAMP(3)-INTERVAL 1 SECOND, " +
                "hold_until=CURRENT_TIMESTAMP(3)+INTERVAL 240 SECOND WHERE student_id=?", user.id);
        var page = user.get(ORDERS + "?pageSize=1").ok();
        assertThat(page.path("total").asInt()).isEqualTo(2);
        assertThat(page.at("/records/0")).isEqualTo(user.get(ORDERS + "/" + id(two)).ok());
        assertThat(user.get(ORDERS + "?page=2&pageSize=1").ok().at("/records/0/id")).isEqualTo(one.path("id"));
        assertThat(user.get(ORDERS + "?page=2147483647").ok().path("records").isEmpty()).isTrue();
        user.get(ORDERS + "?pageSize=101").error(400, "INVALID_INPUT");
        user.get(ORDERS + "?state=PAID").error(400, "INVALID_INPUT");
        user.command(cancel(id(two)), V0).ok();
        var cancelled = user.get(ORDERS + "?state=CANCELLED").ok();
        assertThat(cancelled.path("total").asInt()).isOne();
        assertThat(cancelled.at("/records/0/id")).isEqualTo(two.path("id"));
    }

    @Test
    void changedRecipeCannotMergeAndOldSnapshotsRemainAvailable() {
        var date = day();
        var variant = variant(wok, "原菜名", 4, 6);
        var menu = menu(date, variant, 1200, 20);
        shift(date, wok, "11:00", "12:00");
        var slot = slot(date, "12:00", "12:10", 10);
        var input = order(slot, item(menu, 1, 1200));
        var first = alice.command(ORDERS, input).ok();
        var dishId = value("SELECT dish_id FROM dish_variant WHERE id=?", variant);
        var spec = json.createObjectNode().put("id", variant).put("stationId", wok).put("label", "新标签")
                .put("maxBatchQty", 4).put("batchMinutes", 5).put("enabled", true);
        var update = Map.of("name", "新菜名", "category", "主食", "description", "", "imageUrl", "", "variants", List.of(spec));
        staff.put(path + "/dishes/" + dishId, update).ok();
        bob.command(ORDERS, input).ok();
        assertThat(number("SELECT COUNT(*) FROM prep_batch WHERE slot_id=?", id(slot))).isEqualTo(2);
        assertThat(alice.get(ORDERS + "/" + id(first)).ok().at("/items/0/name").asText()).isEqualTo("原菜名");
        spec.put("enabled", false);
        staff.put(path + "/dishes/" + dishId, update).ok();
        alice.command(ORDERS, input).error(409, "MENU_UNAVAILABLE");
        alice.command(cancel(id(first)), V0).ok();
        assertThat(occupied(menu)).isOne();
    }

    @Test
    void splitLineKeepsBothAllocationsAndRejectsOverflow() {
        var m = meal();
        var a = alice.command(ORDERS, order(m.slot(), rice(m, 2))).ok();
        var b = bob.command(ORDERS, order(m.slot(), rice(m, 3))).ok();
        var shares = jdbc.queryForList("""
                SELECT a.qty FROM batch_item a JOIN order_item i ON i.id=a.order_item_id
                WHERE i.order_id=? ORDER BY a.batch_id
                """, Integer.class, id(b));
        assertThat(shares).containsExactly(2, 1);
        bob.command(cancel(id(b)), V0).ok();
        assertThat(occupied(m.rice())).isEqualTo(2);
        assertThat(alice.get(ORDERS + "/" + id(a)).ok().path("state").asText()).isEqualTo("PENDING_PAYMENT");
        long max = 9_007_199_254_740_991L;
        staff.put(path + "/menu-items/" + m.rice(),
                Map.of("unitPriceFen", max, "quota", 20, "onSale", true, "version", 3)).ok();
        alice.command(ORDERS, order(m.slot(), item(m.rice(), 2, max))).error(400, "INVALID_INPUT");
        alice.post(OFFERS, cart(m.date(), item(m.rice(), 1, max), item(m.broth(), 1, 300))).error(400, "INVALID_INPUT");
    }

    @Test
    void twoStationsShareOneBatchAcrossOrdersAndCancelIndependently() {
        var meal = meal();
        var rice = rice(meal, 2);
        var broth = item(meal.broth(), 1, 300);
        var offers = alice.post(OFFERS, cart(meal.date(), broth, rice)).ok();
        assertThat(offers.get(0).path("canBook").asBoolean()).isTrue();
        assertThat(offers.get(0).has("reasonCode")).isFalse();
        assertThat(occupied(meal.rice())).isZero();
        String key = key();
        var a = alice.command(ORDERS, order(meal.slot(), broth, rice), key).ok();
        assertThat(a.path("totalFen").asLong()).isEqualTo(2700);
        assertThat(a.at("/slot/occupied").asInt()).isEqualTo(3);
        assertThat(a.at("/slot/remaining").asInt()).isEqualTo(17);
        assertThat(a.path("state").asText()).isEqualTo("PENDING_PAYMENT");
        assertThat(a.has("cancelledAt") || a.has("startedAt") || a.has("cancelReason")).isFalse();
        assertThat(a.path("version").asLong(-1)).isZero();
        assertThat(a.path("createdAt").asText()).endsWith("+08:00");
        assertThat(number("SELECT TIMESTAMPDIFF(SECOND,created_at,hold_until) FROM orders WHERE id=?", id(a)))
                .isEqualTo(300);
        var b = bob.command(ORDERS, order(meal.slot(), rice), key).ok();
        assertThat(b.path("totalFen").asLong()).isEqualTo(2400);
        assertThat(occupied(meal.rice())).isEqualTo(4);
        assertThat(occupied(meal.broth())).isOne();
        assertThat(slotQty(meal.slot())).isEqualTo(5);
        long batch = batch(meal);
        String times = "SELECT CONCAT(TIME(plan_start),'-',TIME(plan_end)) FROM prep_batch WHERE id=?";
        assertThat(value(times, batch)).isEqualTo("11:54:00-12:00:00");
        assertThat(number("SELECT COUNT(*) FROM batch_item WHERE batch_id=? AND qty=2", batch)).isEqualTo(2);
        long soupBatch = number("SELECT id FROM prep_batch WHERE slot_id=? AND variant_id=?", id(meal.slot()), soupVariant);
        assertThat(value(times, soupBatch)).isEqualTo("11:57:00-12:00:00");
        var cancelled = alice.command(cancel(id(a)), V0, key).ok();
        assertThat(cancelled.path("cancelReason").asText()).isEqualTo("USER");
        assertThat(cancelled.path("cancelledAt").isTextual()).isTrue();
        assertThat(cancelled.has("startedAt")).isFalse();
        assertThat(cancelled.path("version").asInt()).isOne();
        assertThat(alice.command(cancel(id(a)), V0, key).ok()).isEqualTo(cancelled);
        assertThat(alice.command(ORDERS, order(meal.slot(), rice, broth), key).ok()).isEqualTo(a);
        assertThat(alice.get(ORDERS + "/" + id(a)).ok()).isEqualTo(cancelled);
        alice.command(cancel(id(a)), V0).error(409, "VERSION_CONFLICT");
        alice.command(cancel(id(a)), Map.of("version", 1)).error(409, "STATE_CHANGED");
        assertThat(occupied(meal.rice())).isEqualTo(2);
        assertThat(occupied(meal.broth())).isZero();
        assertThat(slotQty(meal.slot())).isEqualTo(2);
        assertThat(batch(meal)).isEqualTo(batch);
        assertThat(value(times, batch)).isEqualTo("11:54:00-12:00:00");
        assertThat(value("SELECT state FROM prep_batch WHERE id=?", soupBatch)).isEqualTo("CLOSED");
        bob.command(cancel(id(b)), V0).ok();
        assertThat(slotQty(meal.slot())).isZero();
        assertThat(value("SELECT state FROM prep_batch WHERE id=?", batch)).isEqualTo("CLOSED");
        alice.command(ORDERS, order(meal.slot(), rice)).ok();
        assertThat(batch(meal)).isNotEqualTo(batch);
        assertThat(value(times, batch(meal))).isEqualTo("11:54:00-12:00:00");
    }

    @Test
    void successfulKeyCannotBeReboundToAnotherPriceSlotOrCancellationTarget() {
        var m = meal();
        var next = slot(m.date(), "12:10", "12:15", 10);
        var first = order(m.slot(), rice(m, 1));
        var second = order(next, rice(m, 1));
        String key = key();
        var a = alice.command(ORDERS, first, key).ok();
        alice.command(ORDERS, order(m.slot(), item(m.rice(), 1, 1300)), key).error(409, "KEY_REUSED");
        alice.command(ORDERS, second, key).error(409, "KEY_REUSED");
        assertThat(slotQty(next)).isZero();
        var b = alice.command(ORDERS, second).ok();
        alice.command(cancel(id(a)), V0, key).ok();
        alice.command(cancel(id(b)), V0, key).error(409, "KEY_REUSED");
        assertThat(alice.get(ORDERS + "/" + id(b)).ok()).isEqualTo(b);
        assertThat(occupied(m.rice())).isOne();
    }

    @Test
    void requiresSessionCsrfOwnershipAndScope() {
        var meal = meal();
        var cart = cart(meal.date(), rice(meal, 1));
        var input = order(meal.slot(), rice(meal, 1));
        var anon = new Client();
        anon.refresh();
        anon.post(OFFERS, cart).error(401, "LOGIN_REQUIRED");
        String token = alice.csrf;
        alice.csrf = null;
        try {
            alice.post(OFFERS, cart).error(403, "SCOPE_DENIED");
        } finally {
            alice.csrf = token;
        }
        admin.command(ORDERS, input).error(403, "SCOPE_DENIED");
        staff.command(ORDERS, input).error(403, "SCOPE_DENIED");
        alice.get(path + "/shifts?serviceDate=" + meal.date()).error(403, "SCOPE_DENIED");
        staff.post(staffPath(other) + "/slots", slotBody(meal.date(), "13:00", "14:00", 1)).error(403, "SCOPE_DENIED");
        var created = alice.command(ORDERS, input).ok();
        String oid = id(created);
        for (Object version : List.of(-1, "0", 0.5, false)) {
            alice.command(cancel(oid), Map.of("version", version)).error(400, "INVALID_INPUT");
        }
        bob.get(ORDERS + "/" + oid).error(404, "NOT_FOUND");
        bob.command(cancel(oid), V0).error(404, "NOT_FOUND");
        assertThat(bob.get(ORDERS).ok().path("records")).noneMatch(o -> id(o).equals(oid));
        assertThat(alice.get(ORDERS + "/" + oid).ok()).isEqualTo(created);
        admin.command(staffPath(other) + "/batches/" + batch(meal) + "/start", V0).error(404, "NOT_FOUND");
        staff.command(start(batch(meal)), V0).error(409, "BATCH_HAS_HELD");
        assertThat(slotQty(meal.slot())).isOne();
    }

    @Test
    void rejectsInvalidJsonAndMixedCartsWithoutOccupyingKeysOrCapacity() {
        var meal = meal();
        var item = rice(meal, 1);
        var input = order(meal.slot(), item);
        long keys = number("SELECT COUNT(*) FROM command_record");
        alice.post(ORDERS, input).error(400, "INVALID_INPUT");
        alice.command(ORDERS, input, "bad/key").error(400, "INVALID_INPUT");
        for (var body : List.of(order(meal.slot()), order(meal.slot(), item, rice(meal, 2)),
                order(meal.slot(), rice(meal, 0)), order(meal.slot(), item(meal.rice(), 1, -1)),
                order(meal.slot(), item(meal.rice(), 1, 9_007_199_254_740_992L)),
                order(meal.slot(), item.deepCopy().put("quantity", "1")),
                order(meal.slot(), item.deepCopy().put("quantity", 1.5)),
                order(meal.slot(), item.deepCopy().put("menuItemId", 1)),
                order(meal.slot(), item.deepCopy().put("extra", "x")),
                input.deepCopy().put("stallId", "0" + stall), input.deepCopy().put("studentId", "123"),
                input.deepCopy().put("expectedSlotStartAt", meal.date() + "T12:00:00Z"))) {
            alice.command(ORDERS, body).error(400, "INVALID_INPUT");
        }
        var missing = item.deepCopy();
        missing.remove("expectedUnitPriceFen");
        alice.post(OFFERS, cart(meal.date(), missing)).error(400, "INVALID_INPUT");
        alice.post(OFFERS, cart(meal.date(), item, rice(meal, 3))).error(400, "INVALID_INPUT");
        alice.post(OFFERS, cart(meal.date(), item).put("stallId", other)).error(400, "INVALID_INPUT");
        alice.post(OFFERS, cart(day(), item)).error(400, "INVALID_INPUT");
        alice.command(ORDERS, input.deepCopy().put("stallId", other)).error(404, "NOT_FOUND");
        alice.command(ORDERS, order(meal.slot(), item("9223372036854775807", 1, 1))).error(404, "NOT_FOUND");
        assertThat(number("SELECT COUNT(*) FROM command_record")).isEqualTo(keys);
        assertThat(slotQty(meal.slot())).isZero();
        assertThat(occupied(meal.rice())).isZero();
    }

    @Test
    void windowsAreHalfOpenAndVersioned() {
        String date = day();
        var initial = slotBody(date, "12:00", "12:15", 10);
        var slot = staff.post(path + "/slots", initial).ok();
        assertThat(slot.path("version").asLong(-1)).isZero();
        assertThat(slot.path("stallId").asText()).isEqualTo(stall);
        assertThat(slot.path("startAt")).isEqualTo(initial.path("startAt"));
        var change = window(date, "12:00", "12:15").put("quota", 1).put("enabled", false).put("version", 0);
        String target = path + "/slots/" + id(slot);
        assertThat(admin.put(target, change).ok().path("version").asInt()).isOne();
        staff.put(target, change).error(409, "VERSION_CONFLICT");
        staff.put(target, change.deepCopy().put("serviceDate", date)).error(400, "INVALID_INPUT");
        staff.post(path + "/slots", initial).error(409, "STATE_CHANGED");
        var next = slot(date, "12:15", "12:20", 1);
        var records = admin.get(path + "/slots?serviceDate=" + date).ok();
        assertThat(records.size()).isEqualTo(2);
        assertThat(records.get(1)).isEqualTo(next);
        for (var bad : List.of(initial.deepCopy().put("serviceDate", "2030-02-29"),
                initial.deepCopy().put("endAt", day() + "T12:30:00+08:00"),
                initial.deepCopy().put("enabled", 1), initial.deepCopy().put("startAt", date + "T12:00:01+08:00"),
                initial.deepCopy().put("startAt", date + "T12:15:00+08:00"))) {
            admin.post(path + "/slots", bad).error(400, "INVALID_INPUT");
        }
        var shift = shift(date, wok, "10:00", "11:00");
        var edit = window(date, "10:10", "11:00").put("version", 0);
        String shiftPath = path + "/shifts/" + id(shift);
        assertThat(staff.put(shiftPath, edit).ok().path("version").asInt()).isOne();
        staff.put(shiftPath, edit).error(409, "VERSION_CONFLICT");
        staff.put(shiftPath, edit.put("stationId", soup)).error(400, "INVALID_INPUT");
        staff.post(path + "/shifts", shiftBody(date, wok, "10:30", "11:00")).error(409, "STATE_CHANGED");
        staff.post(path + "/shifts", shiftBody(date, "9223372036854775807", "10:30", "11:00")).error(400, "INVALID_INPUT");
        shift(date, soup, "10:30", "11:00");
        assertThat(staff.get(path + "/shifts?serviceDate=" + date).ok().size()).isEqualTo(2);
    }

    @Test
    void quoteIsReadOnlyAndAdjacentWindowsCannotReuseBusyStation() {
        var m = meal(20, 20, "11:54");
        var b = slot(m.date(), "12:05", "12:10", 8);
        var c = slot(m.date(), "12:10", "12:15", 8);
        var body = cart(m.date(), rice(m, 1));
        assertThat(bob.post(OFFERS, body).ok().get(1).path("canBook").asBoolean()).isTrue();
        alice.command(ORDERS, order(m.slot(), rice(m, 2))).ok();
        long keys = number("SELECT COUNT(*) FROM command_record");
        var offers = bob.post(OFFERS, body).ok();
        assertThat(bob.post(OFFERS, body).ok()).isEqualTo(offers);
        assertThat(offers.get(1).path("reasonCode").asText()).isEqualTo("NO_PLAN");
        var small = bob.command(ORDERS, order(b, rice(m, 1))).error(409, "NO_PLAN");
        assertThat(small.path("alternativeSlotIds")).isEqualTo(json.valueToTree(List.of(id(m.slot()), id(c))));
        // A 只余两个合批名额，三份的整单只能改选 C。
        var large = bob.command(ORDERS, order(b, rice(m, 3))).error(409, "NO_PLAN");
        assertThat(large.path("alternativeSlotIds")).isEqualTo(json.valueToTree(List.of(id(c))));
        assertThat(number("SELECT COUNT(*) FROM command_record")).isEqualTo(keys);
        assertThat(number("SELECT COUNT(*) FROM orders WHERE stall_id=? AND service_date=?", stall, m.date())).isOne();
        assertThat(occupied(m.rice())).isEqualTo(2);
    }
}

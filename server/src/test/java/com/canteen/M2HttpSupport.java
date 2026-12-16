package com.canteen;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;

@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=${TEST_DB_URL}",
        "spring.datasource.username=${TEST_DB_USER}",
        "spring.datasource.password=${TEST_DB_PASSWORD}",
        "canteen.cors.allowed-origins=http://localhost:5173"
})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
abstract class M2HttpSupport {
    @Autowired TestRestTemplate http;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired PasswordEncoder passwords;
    @Autowired TransactionTemplate transaction;
    private String[] checks;

    static final String OFFERS = "/student/slot-offers";
    static final String ORDERS = "/student/orders";
    static final Map<String, Integer> V0 = Map.of("version", 0);
    final String password = key();
    private String hash;
    private LocalDate nextDate = LocalDate.now(ZoneOffset.ofHours(8)).plusDays(2);
    Client admin;
    Client staff;
    Client alice;
    Client bob;
    String canteen;
    String stall;
    String other;
    String path;
    String wok;
    String soup;
    String riceVariant;
    String soupVariant;

    @BeforeAll
    void fixtures() throws IOException {
        checks = new ClassPathResource("m2-reconcile.sql").getContentAsString(StandardCharsets.UTF_8).trim().split(";");
        assertThat(checks).hasSize(6);
        assertThat(jdbc.queryForObject("SELECT VERSION()", String.class)).isEqualTo("8.0.34");
        hash = passwords.encode(password);
        admin = client("ADMIN", null);
        alice = client("STUDENT", null);
        bob = client("STUDENT", null);
        canteen = id(admin.post("/admin/canteens", Map.of("name", "M2 验收", "enabled", true)).ok());
        stall = newStall();
        other = newStall();
        staff = client("STAFF", stall);
        path = staffPath(stall);
        wok = station("炒制");
        soup = station("汤品");
        riceVariant = variant(wok, "炒饭", 4, 6);
        soupVariant = variant(soup, "汤", 1, 3);
    }

    @AfterEach
    void reconcile() {
        transaction.executeWithoutResult(status -> {
            for (String check : checks) {
                assertThat(jdbc.queryForList(check)).as(check).isEmpty();
            }
        });
    }

    // 仅测试库构造待备餐前置状态，分配由预留转为已确认，份数保持不变。
    void confirm(String orderId) {
        transaction.executeWithoutResult(status -> {
            assertThat(jdbc.update("""
                    UPDATE orders SET state='PENDING_PREP',version=version+1
                    WHERE id=? AND state='PENDING_PAYMENT'
                    """, orderId)).isOne();
            assertThat(jdbc.update("""
                    UPDATE prep_batch SET version=version+1 WHERE id IN (
                        SELECT a.batch_id FROM batch_item a JOIN order_item i ON i.id=a.order_item_id
                        WHERE i.order_id=? AND a.released_at IS NULL)
                    """, orderId)).isPositive();
        });
    }

    Client client(String role, String grant) {
        String name = "m2-" + key();
        jdbc.update("INSERT INTO account(login_name,password_hash,role,enabled) VALUES(?,?,?,1)", name, hash, role);
        var c = new Client();
        c.id = number("SELECT id FROM account WHERE login_name=?", name);
        if (grant != null) {
            jdbc.update("INSERT INTO staff_stall VALUES(?,?)", c.id, grant);
        }
        c.refresh();
        c.post("/auth/login", Map.of("loginName", name, "password", password)).ok();
        c.refresh();
        return c;
    }

    String newStall() {
        return id(admin.post("/admin/canteens/" + canteen + "/stalls",
                Map.of("name", "M2 档口", "pickupLocation", "二楼", "enabled", true)).ok());
    }

    static String staffPath(String stallId) { return "/staff/stalls/" + stallId; }

    String station(String name) {
        return id(staff.post(path + "/stations", Map.of("name", name, "enabled", true)).ok());
    }

    String variant(String stationId, String name, int cap, int minutes) {
        var variant = Map.of("label", "原味", "stationId", stationId, "maxBatchQty", cap,
                "batchMinutes", minutes, "enabled", true);
        var dish = staff.post(path + "/dishes", Map.of("name", name, "category", "主食", "description", "",
                "imageUrl", "", "variants", List.of(variant))).ok();
        return id(dish.path("variants").get(0));
    }

    static String key() { return UUID.randomUUID().toString(); }

    static String id(JsonNode node) {
        assertThat(node.path("id").isTextual()).isTrue();
        return node.path("id").asText();
    }

    String day() {
        nextDate = nextDate.plusDays(1);
        return nextDate.toString();
    }

    String menu(String date, String variant, long price, int quota) {
        return id(staff.post(path + "/menu-items", Map.of("serviceDate", date, "variantId", variant,
                "unitPriceFen", price, "quota", quota, "onSale", true)).ok());
    }

    ObjectNode window(String date, String start, String end) {
        return json.createObjectNode().put("startAt", date + "T" + start + ":00+08:00")
                .put("endAt", date + "T" + end + ":00+08:00");
    }

    ObjectNode slotBody(String date, String start, String end, int quota) {
        return window(date, start, end).put("serviceDate", date).put("quota", quota).put("enabled", true);
    }

    ObjectNode shiftBody(String date, String station, String start, String end) {
        return window(date, start, end).put("serviceDate", date).put("stationId", station);
    }

    JsonNode slot(String date, String start, String end, int quota) {
        return staff.post(path + "/slots", slotBody(date, start, end, quota)).ok();
    }

    JsonNode shift(String date, String station, String start, String end) {
        return staff.post(path + "/shifts", shiftBody(date, station, start, end)).ok();
    }

    record Meal(String date, JsonNode slot, String rice, String broth) {}

    Meal meal(int menuQuota, int slotQuota, String start) {
        String date = day();
        String rice = menu(date, riceVariant, 1200, menuQuota);
        String broth = menu(date, soupVariant, 300, 20);
        shift(date, wok, start, "12:30");
        shift(date, soup, "11:00", "12:30");
        return new Meal(date, slot(date, "12:00", "12:05", slotQuota), rice, broth);
    }

    Meal meal() { return meal(20, 20, "11:00"); }

    ObjectNode item(String menu, int quantity, long price) {
        return json.createObjectNode().put("menuItemId", menu).put("quantity", quantity).put("expectedUnitPriceFen", price);
    }

    ObjectNode cart(String date, ObjectNode... items) {
        var body = json.createObjectNode().put("stallId", stall).put("serviceDate", date);
        body.set("items", json.valueToTree(items));
        return body;
    }

    ObjectNode order(JsonNode slot, ObjectNode... items) {
        var body = json.createObjectNode().put("stallId", stall).put("slotId", id(slot))
                .put("expectedSlotStartAt", slot.path("startAt").asText())
                .put("expectedSlotEndAt", slot.path("endAt").asText());
        body.set("items", json.valueToTree(items));
        return body;
    }

    ObjectNode rice(Meal meal, int quantity) { return item(meal.rice(), quantity, 1200); }

    static String cancel(String id) { return ORDERS + "/" + id + "/cancel"; }

    String start(long id) { return path + "/batches/" + id + "/start"; }

    long number(String sql, Object... args) { return jdbc.queryForObject(sql, Long.class, args); }

    String value(String sql, Object... args) { return jdbc.queryForObject(sql, String.class, args); }

    long batch(Meal meal) {
        return number("SELECT id FROM prep_batch WHERE slot_id=? AND variant_id=? AND state<>'CLOSED'",
                id(meal.slot()), riceVariant);
    }

    long occupied(String menu) { return number("SELECT occupied FROM menu_item WHERE id=?", menu); }

    long slotQty(JsonNode slot) { return number("SELECT occupied FROM pickup_slot WHERE id=?", id(slot)); }

    static List<Reply> race(Callable<Reply> first, Callable<Reply> second) throws Exception {
        var gate = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var one = pool.submit(() -> {
                gate.await(5, SECONDS);
                return first.call();
            });
            var two = pool.submit(() -> {
                gate.await(5, SECONDS);
                return second.call();
            });
            return List.of(one.get(12, SECONDS), two.get(12, SECONDS));
        }
    }

    static Reply winner(List<Reply> replies, String reason) {
        assertThat(replies).extracting(Reply::status).containsExactlyInAnyOrder(200, 409);
        var loser = replies.stream().filter(r -> r.status() == 409).findFirst().orElseThrow();
        loser.error(409, reason);
        return replies.stream().filter(r -> r.status() == 200).findFirst().orElseThrow();
    }

    record Reply(int status, JsonNode body) {
        JsonNode ok() {
            assertThat(status).as("响应 %s", body).isEqualTo(200);
            assertThat(body.path("code").asInt()).isOne();
            return body.path("data");
        }

        JsonNode error(int expected, String reason) {
            assertThat(status).as("响应 %s", body).isEqualTo(expected);
            assertThat(body.path("code").asInt(-1)).isZero();
            assertThat(body.at("/data/reason").asText()).isEqualTo(reason);
            return body.path("data");
        }
    }

    class Client {
        long id;
        String cookie;
        String csrf;

        void refresh() { csrf = get("/auth/csrf").ok().path("token").asText(); }
        Reply get(String url) { return request(HttpMethod.GET, url, null, null); }
        Reply post(String url, Object data) { return request(HttpMethod.POST, url, data, null); }
        Reply put(String url, Object data) { return request(HttpMethod.PUT, url, data, null); }
        Reply command(String url, Object data) { return command(url, data, key()); }
        Reply command(String url, Object data, String key) { return request(HttpMethod.POST, url, data, key); }

        Reply request(HttpMethod method, String url, Object input, String key) {
            var headers = new HttpHeaders();
            if (cookie != null) {
                headers.set(HttpHeaders.COOKIE, cookie);
            }
            if (csrf != null && method != HttpMethod.GET) {
                headers.set("X-CSRF-Token", csrf);
            }
            if (key != null) {
                headers.set("Idempotency-Key", key);
            }
            var response = http.exchange("/api/v1" + url, method, new HttpEntity<>(input, headers), JsonNode.class);
            for (String value : response.getHeaders().getOrEmpty(HttpHeaders.SET_COOKIE)) {
                if (value.startsWith("JSESSIONID=")) {
                    cookie = value.split(";", 2)[0];
                }
            }
            return new Reply(response.getStatusCode().value(), response.getBody());
        }
    }
}

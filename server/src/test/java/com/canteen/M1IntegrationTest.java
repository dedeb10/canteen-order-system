package com.canteen;

import java.util.List;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.session.jdbc.JdbcIndexedSessionRepository;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;
import static java.util.concurrent.TimeUnit.SECONDS;

@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=${TEST_DB_URL}",
        "spring.datasource.username=${TEST_DB_USER}",
        "spring.datasource.password=${TEST_DB_PASSWORD}",
        "canteen.cors.allowed-origins=http://localhost:5173"
})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class M1IntegrationTest {
    @Autowired TestRestTemplate http;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired JdbcIndexedSessionRepository sessions;
    @Autowired Flyway flyway;
    @Autowired ObjectMapper json;
    private final String password = UUID.randomUUID().toString();
    private Browser admin;

    @BeforeAll
    void signInAsPlatformAdmin() {
        String name = loginName();
        jdbc.update("INSERT INTO account(login_name,password_hash,role,enabled) VALUES(?,?,'ADMIN',TRUE)",
                name, passwords.encode(password));
        admin = login(name);
    }

    @Test
    void studentLoginRotatesSessionAndCsrfAndLogoutDeletesJdbcSession() {
        var anonymous = new Browser();
        expectError(anonymous.get("/auth/me"), 401, "LOGIN_REQUIRED");
        String name = loginName();
        var student = data(admin.post("/admin/accounts", createAccount(name, "STUDENT", List.of())));
        String id = id(student);
        assertThat(student.path("version").asLong(-1)).isZero();
        ObjectNode sessionAccount = student.deepCopy();
        sessionAccount.remove("version");
        assertThat(student.path("stallIds").isEmpty()).isTrue();
        var saved = jdbc.queryForObject("SELECT password_hash FROM account WHERE id = ?", String.class, id);
        assertThat(saved).startsWith("$2").isNotEqualTo(password);
        assertThat(passwords.matches(password, saved)).isTrue();
        expectError(admin.post("/admin/accounts", createAccount(name, "STUDENT", List.of())), 409, "STATE_CHANGED");
        expectError(admin.post("/admin/accounts", createAccount(loginName(), "ADMIN", List.of("1"))), 400, "INVALID_INPUT");
        var utf8Overflow = createAccount(loginName(), "STUDENT", List.of());
        expectError(admin.post("/admin/accounts", Map.of("loginName", utf8Overflow.get("loginName"),
                "role", "STUDENT", "initialPassword", "餐".repeat(25), "stallIds", List.of())), 400, "INVALID_INPUT");

        expectError(anonymous.post("/auth/login", Map.of("loginName", name, "password", password)), 403, "SCOPE_DENIED");
        anonymous.refreshCsrf();
        expectError(anonymous.post("/auth/login", Map.of("loginName", name, "password", "wrong")), 401, "LOGIN_REQUIRED");
        expectError(anonymous.get("/auth/me"), 401, "LOGIN_REQUIRED");
        String oldCookie = anonymous.cookie;
        assertThat(data(anonymous.post("/auth/login", Map.of("loginName", name, "password", password))))
                .isEqualTo(sessionAccount);
        assertThat(anonymous.cookie).isNotEqualTo(oldCookie);
        assertThat(sessions.findByPrincipalName(id)).hasSize(1);
        assertThat(data(anonymous.get("/auth/me"))).isEqualTo(sessionAccount);
        expectError(anonymous.get("/admin/accounts"), 403, "SCOPE_DENIED");
        expectError(anonymous.post("/auth/logout", null), 403, "SCOPE_DENIED");

        anonymous.refreshCsrf();
        String authenticatedCookie = anonymous.cookie;
        assertThat(data(anonymous.post("/auth/logout", null)).path("loggedOut").asBoolean()).isTrue();
        assertThat(sessions.findByPrincipalName(id)).isEmpty();
        var replay = new Browser();
        replay.cookie = authenticatedCookie;
        expectError(replay.get("/auth/me"), 401, "LOGIN_REQUIRED");
    }

    @Test
    void accountListIsPaginatedAndInvalidGrantsRollBack() {
        String staffName = loginName();
        expectError(admin.post("/admin/accounts", createAccount(staffName, "STAFF", List.of(Long.toString(Long.MAX_VALUE)))),
                400, "INVALID_INPUT");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM account WHERE login_name = ?", Integer.class, staffName))
                .isZero();
        String staffId = id(data(admin.post("/admin/accounts", createAccount(staffName, "STAFF", List.of()))));
        var list = data(admin.get("/admin/accounts?page=1&pageSize=100"));
        assertThat(list.path("total").asLong()).isPositive();
        assertThat(list.path("records")).anySatisfy(row -> {
            assertThat(row.path("id").asText()).isEqualTo(staffId);
            assertThat(row.has("passwordHash")).isFalse();
        });
        assertThat(data(admin.get("/admin/accounts?page=2147483647&pageSize=100")).path("records").isEmpty()).isTrue();
        expectError(admin.get("/admin/accounts?pageSize=101"), 400, "INVALID_INPUT");
    }

    @Test
    void staffGrantsRefreshAndRevocationInvalidatesEveryOldSession() {
        String canteen = createCanteen(true);
        String firstStall = createStall(canteen, true);
        String secondStall = createStall(canteen, true);
        String name = loginName();
        String account = id(data(admin.post("/admin/accounts", createAccount(name, "STAFF", List.of(firstStall)))));
        String accountPath = "/admin/accounts/" + account;

        var first = login(name);
        var second = login(name);
        assertThat(sessions.findByPrincipalName(account)).hasSize(2);
        assertThat(data(first.get(staffPath(firstStall, "/dishes"))).isEmpty()).isTrue();
        expectError(first.get(staffPath(secondStall, "/dishes")), 403, "SCOPE_DENIED");
        expectError(first.post(staffPath(secondStall, "/stations"), named("越权", true)), 403, "SCOPE_DENIED");
        expectError(first.get("/admin/canteens"), 403, "SCOPE_DENIED");

        var expanded = data(admin.put(accountPath, updateAccount("STAFF", true, List.of(firstStall, secondStall), 0)));
        assertThat(expanded.path("version").asLong(-1)).isEqualTo(1);
        assertThat(sessionRevision(account)).isZero();
        assertThat(data(first.get("/auth/me")).path("stallIds").size()).isEqualTo(2);
        assertThat(data(first.get(staffPath(secondStall, "/dishes"))).isEmpty()).isTrue();

        var reduced = data(admin.put(accountPath, updateAccount("STAFF", true, List.of(firstStall), 1)));
        assertThat(reduced.path("version").asLong(-1)).isEqualTo(2);
        assertThat(sessionRevision(account)).isEqualTo(1);
        expectError(admin.put(accountPath, updateAccount("STAFF", false, List.of(secondStall), 1)),
                409, "VERSION_CONFLICT");
        assertThat(adminAccount(admin, account)).isEqualTo(reduced);
        assertThat(sessionRevision(account)).isEqualTo(1);
        data(admin.put(accountPath, updateAccount("STAFF", true, List.of(firstStall, secondStall), 2)));
        expectError(first.get("/auth/me"), 401, "LOGIN_REQUIRED");
        expectError(second.get("/auth/me"), 401, "LOGIN_REQUIRED");
        assertThat(sessions.findByPrincipalName(account)).isEmpty();

        var changedRole = login(name);
        var changed = data(admin.put(accountPath, updateAccount("STUDENT", true, List.of(), 3)));
        assertThat(changed.path("version").asLong(-1)).isEqualTo(4);
        assertThat(sessionRevision(account)).isEqualTo(2);
        expectError(changedRole.get("/auth/me"), 401, "LOGIN_REQUIRED");
        var disabled = login(name);
        assertThat(data(disabled.get("/auth/me")).path("role").asText()).isEqualTo("STUDENT");
        var disabledAccount = data(admin.put(accountPath, updateAccount("STUDENT", false, List.of(), 4)));
        assertThat(disabledAccount.path("version").asLong(-1)).isEqualTo(5);
        assertThat(disabledAccount.path("enabled").asBoolean()).isFalse();
        assertThat(sessionRevision(account)).isEqualTo(3);
        expectError(disabled.get("/auth/me"), 401, "LOGIN_REQUIRED");
        var reLogin = new Browser();
        reLogin.refreshCsrf();
        expectError(reLogin.post("/auth/login", Map.of("loginName", name, "password", password)), 401, "LOGIN_REQUIRED");
    }

    @Test
    void accountPutRequiresNonnegativeIntegerVersionAndEverySuccessIncrementsIt() {
        var created = data(admin.post("/admin/accounts", createAccount(loginName(), "STUDENT", List.of())));
        String accountId = id(created);
        String path = "/admin/accounts/" + accountId;
        assertThat(created.path("version").asLong(-1)).isZero();
        assertThat(adminAccount(admin, accountId)).isEqualTo(created);

        var missing = new HashMap<>(updateAccount("STUDENT", true, List.of(), 0));
        missing.remove("version");
        expectError(admin.put(path, missing), 400, "INVALID_INPUT");
        for (Object invalidVersion : List.of(-1, "0", 0.5, true)) {
            var invalid = new HashMap<>(updateAccount("STUDENT", true, List.of(), 0));
            invalid.put("version", invalidVersion);
            expectError(admin.put(path, invalid), 400, "INVALID_INPUT");
        }
        assertThat(adminAccount(admin, accountId)).isEqualTo(created);

        var unchangedFields = updateAccount("STUDENT", true, List.of(), 0);
        var updated = data(admin.put(path, unchangedFields));
        assertThat(updated.path("version").asLong(-1)).isEqualTo(1);
        expectError(admin.put(path, unchangedFields), 409, "VERSION_CONFLICT");
        assertThat(adminAccount(admin, accountId)).isEqualTo(updated);
        assertThat(sessionRevision(accountId)).isZero();
        expectError(admin.put("/admin/accounts/" + Long.MAX_VALUE, unchangedFields), 404, "NOT_FOUND");
    }

    @Test
    void failedGrantReplacementRollsBackAccountFieldsAndPreservesExistingGrants() {
        String stall = createStall(createCanteen(true), true);
        String missingStall = Long.toString(Long.MAX_VALUE);
        var staff = data(admin.post("/admin/accounts", createAccount(loginName(), "STAFF", List.of(stall))));
        String staffId = id(staff);
        expectError(admin.put("/admin/accounts/" + staffId, updateAccount("STAFF", false, List.of(missingStall), 0)),
                400, "INVALID_INPUT");
        assertThat(adminAccount(admin, staffId)).isEqualTo(staff);
        assertThat(sessionRevision(staffId)).isZero();

        var student = data(admin.post("/admin/accounts", createAccount(loginName(), "STUDENT", List.of())));
        String studentId = id(student);
        expectError(admin.put("/admin/accounts/" + studentId, updateAccount("STAFF", false, List.of(missingStall), 0)),
                400, "INVALID_INPUT");
        assertThat(adminAccount(admin, studentId)).isEqualTo(student);
        assertThat(sessionRevision(studentId)).isZero();
    }

    @Test
    void concurrentAccountPutsFromIndependentAdminSessionsAcceptOnlyOneVersion() throws Exception {
        String secondAdminName = loginName();
        data(admin.post("/admin/accounts", createAccount(secondAdminName, "ADMIN", List.of())));
        var secondAdmin = login(secondAdminName);
        assertThat(secondAdmin.cookie).isNotEqualTo(admin.cookie);

        String canteen = createCanteen(true);
        String firstStall = createStall(canteen, true);
        String secondStall = createStall(canteen, true);
        String target = id(data(admin.post("/admin/accounts",
                createAccount(loginName(), "STAFF", List.of(firstStall, secondStall)))));
        long firstVersion = adminAccount(admin, target).path("version").asLong(-1);
        long secondVersion = adminAccount(secondAdmin, target).path("version").asLong(-1);
        assertThat(firstVersion).isZero().isEqualTo(secondVersion);

        String path = "/admin/accounts/" + target;
        var firstUpdate = updateAccount("STUDENT", false, List.of(), firstVersion);
        var secondUpdate = updateAccount("STAFF", true, List.of(secondStall), secondVersion);
        var start = new CyclicBarrier(2);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var first = executor.submit(() -> {
                start.await(10, SECONDS);
                return admin.put(path, firstUpdate);
            });
            var second = executor.submit(() -> {
                start.await(10, SECONDS);
                return secondAdmin.put(path, secondUpdate);
            });
            var firstResponse = first.get(20, SECONDS);
            var secondResponse = second.get(20, SECONDS);
            assertThat(List.of(firstResponse.getStatusCode().value(), secondResponse.getStatusCode().value()))
                    .containsExactlyInAnyOrder(200, 409);
            boolean firstWon = firstResponse.getStatusCode().is2xxSuccessful();
            var winner = data(firstWon ? firstResponse : secondResponse);
            expectError(firstWon ? secondResponse : firstResponse, 409, "VERSION_CONFLICT");
            assertThat(winner.path("version").asLong(-1)).isEqualTo(firstVersion + 1);
            assertThat(winner.path("role").asText()).isEqualTo(firstWon ? "STUDENT" : "STAFF");
            assertThat(winner.path("enabled").asBoolean()).isEqualTo(!firstWon);
            var expectedStalls = firstWon ? List.<String>of() : List.of(secondStall);
            assertThat(winner.path("stallIds")).extracting(JsonNode::asText).containsExactlyElementsOf(expectedStalls);
            assertThat(adminAccount(admin, target)).isEqualTo(winner);
            assertThat(sessionRevision(target)).isEqualTo(1);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void adminManagesCanteenAndStallWhilePublicReadsOnlyEnabledResources() {
        String canteen = createCanteen(true);
        String other = createCanteen(false);
        String open = createStall(canteen, true);
        String closed = createStall(canteen, false);
        var anonymous = new Browser();
        assertThat(data(anonymous.get("/canteens"))).noneMatch(item -> id(item).equals(other));
        assertThat(data(admin.get("/admin/canteens"))).anyMatch(item -> id(item).equals(other));
        String path = "/canteens/" + canteen + "/stalls";
        assertThat(data(anonymous.get(path))).extracting(M1IntegrationTest::id).containsExactly(open);
        assertThat(data(admin.get("/admin" + path))).extracting(M1IntegrationTest::id).containsExactly(open, closed);
        var stallChange = Map.of("name", "窗口改名", "pickupLocation", "东侧", "enabled", false);
        expectError(admin.put("/admin/canteens/" + other + "/stalls/" + open, stallChange), 404, "NOT_FOUND");
        assertThat(data(admin.put("/admin" + path + "/" + open, stallChange)).path("name").asText()).isEqualTo("窗口改名");
        assertThat(data(anonymous.get(path)).isEmpty()).isTrue();
        data(admin.put("/admin/canteens/" + canteen, named("食堂暂停", false)));
        expectError(anonymous.get(path), 404, "NOT_FOUND");
    }

    @Test
    void dishVariantsUseOwnStationsAndReferencedVariantsCanOnlyBeSoftDisabled() {
        String canteen = createCanteen(true);
        String stall = createStall(canteen, true);
        String other = createStall(canteen, true);
        String station = id(data(admin.post(staffPath(stall, "/stations"), named("炒制", true))));
        String otherStation = id(data(admin.post(staffPath(other, "/stations"), named("异档口工位", true))));
        assertThat(data(admin.get(staffPath(stall, "/stations")))).hasSize(1);
        data(admin.put(staffPath(stall, "/stations/" + station), named("热菜", true)));
        String dishes = staffPath(stall, "/dishes");
        expectError(admin.post(dishes, dish("越权工位", List.of(variant(otherStation, true)))), 400, "INVALID_INPUT");
        assertThat(data(admin.get(dishes)).isEmpty()).isTrue();
        var created = data(admin.post(dishes, dish("番茄面", List.of(variant(station, true), variant(station, true)))));
        String dish = id(created);
        String first = id(created.path("variants").get(0));
        String omitted = id(created.path("variants").get(1));
        var kept = variant(station, true);
        kept.put("id", first);
        var updated = data(admin.put(dishes + "/" + dish, dish("番茄鸡蛋面", List.of(kept))));
        assertThat(updated.path("imageUrl").asText()).isEqualTo("https://example.invalid/menu.png");
        assertThat(updated.path("variants")).extracting(M1IntegrationTest::id).containsExactly(first);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM dish_variant WHERE id = ?", Integer.class, omitted)).isZero();

        String menuItem = id(data(admin.post(staffPath(stall, "/menu-items"), menu(first, "2031-01-01", 1200, true))));
        expectError(admin.put(dishes + "/" + dish, dish("回滚菜名", List.of(variant(station, true)))), 409, "STATE_CHANGED");
        assertThat(data(admin.get(dishes)).get(0).path("name").asText()).isEqualTo("番茄鸡蛋面");
        kept.put("enabled", false);
        assertThat(data(admin.put(dishes + "/" + dish, dish("番茄鸡蛋面", List.of(kept))))
                .path("variants").get(0).path("enabled").asBoolean()).isFalse();
        expectError(admin.post(staffPath(stall, "/menu-items"), menu(first, "2031-01-02", 1200, true)), 400, "INVALID_INPUT");
        expectError(new Browser().get("/menu-items/" + menuItem), 404, "NOT_FOUND");
    }

    @Test
    void dailyMenuFiltersDatesAndTracksPriceQuotaAndManualSaleState() {
        String stall = createStall(createCanteen(true), true);
        String station = id(data(admin.post(staffPath(stall, "/stations"), named("主食工位", true))));
        var dish = data(admin.post(staffPath(stall, "/dishes"), dish("牛肉面", List.of(variant(station, true)))));
        String variant = id(dish.path("variants").get(0));
        String writePath = staffPath(stall, "/menu-items");
        var first = data(admin.post(writePath, menu(variant, "2031-01-01", 1200, true)));
        var second = data(admin.post(writePath, menu(variant, "2031-01-02", 1500, false)));
        String firstId = id(first);
        assertThat(second.path("dishId").asText()).isEqualTo(id(dish));
        assertThat(second.path("unitPriceFen").asLong()).isEqualTo(1500);
        assertThat(second.path("availableQty").asInt()).isZero();
        expectError(admin.post(writePath, menu(variant, "2031-01-01", 1600, true)), 409, "STATE_CHANGED");

        var anonymous = new Browser();
        String readPath = "/stalls/" + stall + "/menu?serviceDate=";
        assertThat(data(anonymous.get(readPath + "2031-01-01"))).extracting(M1IntegrationTest::id).containsExactly(firstId);
        assertThat(data(anonymous.get(readPath + "2031-01-01&keyword=zzz")).isEmpty()).isTrue();
        assertThat(data(anonymous.get(readPath + "2031-01-02"))).extracting(M1IntegrationTest::id).containsExactly(id(second));
        expectError(anonymous.get(readPath + "2031-02-31"), 400, "INVALID_INPUT");
        assertThat(data(admin.get(writePath + "?serviceDate=2031-01-02")).get(0).path("onSale").asBoolean()).isFalse();
        assertThat(data(anonymous.get("/menu-items/" + firstId))).isEqualTo(first);

        jdbc.update("UPDATE menu_item SET occupied=3 WHERE id=?", firstId);
        String edit = writePath + "/" + firstId;
        expectError(admin.put(edit, editMenu(1300, 2, true, 0)), 409, "STATE_CHANGED");
        var paused = data(admin.put(edit, editMenu(1300, 10, false, 0)));
        assertThat(paused.path("version").asLong()).isEqualTo(1);
        assertThat(paused.path("occupied").asInt()).isEqualTo(3);
        assertThat(paused.path("availableQty").asInt()).isZero();
        expectError(admin.put(edit, editMenu(1350, 10, true, 0)), 409, "VERSION_CONFLICT");
        var active = data(admin.put(edit, editMenu(1400, 10, true, 1)));
        assertThat(active.path("availableQty").asInt()).isEqualTo(7);
        assertThat(active.path("unitPriceFen").asLong()).isEqualTo(1400);
        assertThat(active.path("serviceDate").asText()).isEqualTo("2031-01-01");
        // 还原本用例手工模拟的占用，避免把无订单来源的份数带入 M2 对账。
        assertThat(jdbc.update("UPDATE menu_item SET occupied=0 WHERE id=? AND occupied=3", firstId)).isOne();
    }

    @Test
    void canteenCreateRequiresAJsonStringAndBoolean() {
        String path = "/admin/canteens";
        String count = "SELECT COUNT(*) FROM canteen";
        Integer before = jdbc.queryForObject(count, Integer.class);
        List<Map<String, Object>> invalidBodies = List.of(
                Map.of("name", "食堂一号", "enabled", 1),
                Map.of("name", "食堂一号", "enabled", "true"),
                Map.of("name", 123, "enabled", true),
                Map.of("name", false, "enabled", true));
        for (var body : invalidBodies) {
            expectError(admin.post(path, body), 400, "INVALID_INPUT");
            assertThat(jdbc.queryForObject(count, Integer.class)).isEqualTo(before);
        }

        var canteen = data(admin.post(path, named("食堂一号", true)));
        assertThat(canteen.path("name").asText()).isEqualTo("食堂一号");
        assertThat(canteen.path("enabled").asBoolean()).isTrue();
        assertThat(jdbc.queryForObject(count, Integer.class)).isEqualTo(before + 1);
    }

    @Test
    void menuCreateRequiresAnIntegerPriceAndAnIsoDateString() {
        String stall = createStall(createCanteen(true), true);
        String path = staffPath(stall, "/menu-items");
        var valid = menu(createMenuVariant(stall), "2032-02-29", 1350, true);
        List<Map<String, Object>> invalidFields = List.of(
                Map.of("unitPriceFen", "1350"),
                Map.of("unitPriceFen", 1350.5),
                Map.of("quota", "12"),
                Map.of("serviceDate", List.of(2032, 2, 29)),
                Map.of("serviceDate", "2032-02-29T00:00:00Z"),
                Map.of("serviceDate", "2031-02-29"),
                Map.of("serviceDate", " 2032-02-29 "));
        for (var fields : invalidFields) {
            var body = new HashMap<>(valid);
            body.putAll(fields);
            expectError(admin.post(path, body), 400, "INVALID_INPUT");
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM menu_item WHERE stall_id = ?", Integer.class, stall))
                    .isZero();
        }

        var item = data(admin.post(path, valid));
        assertThat(item.path("serviceDate").asText()).isEqualTo("2032-02-29");
        assertThat(item.path("unitPriceFen").asLong()).isEqualTo(1350);
        assertThat(jdbc.queryForObject("SELECT unit_price_fen FROM menu_item WHERE id = ?", Long.class, id(item)))
                .isEqualTo(1350L);
    }

    @Test
    void menuUpdateRejectsNonIntegerPricesWithoutChangingPriceOrVersion() {
        String stall = createStall(createCanteen(true), true);
        String items = staffPath(stall, "/menu-items");
        var original = data(admin.post(items, menu(createMenuVariant(stall), "2032-02-29", 1200, true)));
        String itemId = id(original);
        for (Object price : List.of("1350", 1350.5)) {
            var update = new HashMap<>(editMenu(1350, 12, true, 0));
            update.put("unitPriceFen", price);
            expectError(admin.put(items + "/" + itemId, update), 400, "INVALID_INPUT");
            assertThat(data(admin.get("/menu-items/" + itemId))).isEqualTo(original);
        }
        var updated = data(admin.put(items + "/" + itemId, editMenu(1350, 12, true, 0)));
        assertThat(updated.path("unitPriceFen").asLong()).isEqualTo(1350);
        assertThat(updated.path("version").asLong()).isEqualTo(1);
    }

    @Test
    void migrationAndGeneratedDocumentationAreReady() throws Exception {
        flyway.validate();
        assertThat(flyway.info().applied()).extracting(m -> m.getVersion().getVersion()).containsExactly("1", "2", "3", "4");
        JsonNode release;
        try (var file = new ClassPathResource("static/openapi/openapi-m1-release.json").getInputStream()) {
            release = json.readTree(file);
        }
        var generated = http.getForObject("/v3/api-docs", JsonNode.class);
        var current = http.getForObject("/openapi/openapi-m2-release.json", JsonNode.class);
        sortRequiredFields(release);
        sortRequiredFields(current);
        sortRequiredFields(generated);
        assertThat(generated).isEqualTo(current);
        assertThat(release.path("paths").size()).isEqualTo(21);
        assertThat(release.path("paths").valueStream().flatMap(JsonNode::valueStream)
                .filter(operation -> operation.has("operationId")).count()).isEqualTo(27);
        release.path("paths").properties().forEach(entry ->
                assertThat(generated.path("paths").path(entry.getKey())).isEqualTo(entry.getValue()));
        release.path("components").properties().forEach(section -> section.getValue().properties().forEach(entry ->
                assertThat(generated.path("components").path(section.getKey()).path(entry.getKey())).isEqualTo(entry.getValue())));
        assertThat(generated.path("security")).isEqualTo(release.path("security"));
        var api = generated.path("paths");
        assertThat(api.size()).isEqualTo(30);
        assertThat(api.valueStream().flatMap(JsonNode::valueStream)
                .filter(operation -> operation.has("operationId")).count()).isEqualTo(39);
        assertThat(api.propertyStream().map(Map.Entry::getKey)).noneMatch(path ->
                path.equals("/auth/register") || path.contains("/daily-menus"));

        var update = api.path("/admin/accounts/{accountId}").path("put");
        var updateSchema = update.at("/requestBody/content/application~1json/schema");
        assertThat(updateSchema.path("required")).extracting(JsonNode::asText)
                .containsExactlyInAnyOrder("role", "enabled", "stallIds", "version");
        assertThat(updateSchema.at("/properties/version/type").asText()).isEqualTo("integer");
        assertThat(updateSchema.at("/properties/version/format").asText()).isEqualTo("int64");
        assertThat(updateSchema.at("/properties/version/minimum").asLong(-1)).isZero();
        var responses = update.path("responses");
        assertThat(responses.propertyStream().map(Map.Entry::getKey)).contains("200", "400", "404", "409");
        assertThat(responses.at("/200/content/application~1json/schema/properties/data/$ref").asText())
                .isEqualTo("#/components/schemas/AdminAccount");
        assertThat(generated.at("/components/schemas/AdminAccount/allOf/1/required"))
                .extracting(JsonNode::asText).contains("version");
        assertThat(responses.at("/400/$ref").asText()).isEqualTo("#/components/responses/InvalidInput");
        assertThat(responses.at("/404/$ref").asText()).isEqualTo("#/components/responses/NotFound");
        assertThat(responses.at("/409/content/application~1json/schema/allOf/1/properties/data/properties/reason/enum"))
                .extracting(JsonNode::asText).containsExactly("VERSION_CONFLICT");
        for (var operation : List.of(api.path("/auth/login").path("post"), api.path("/auth/me").path("get"))) {
            assertThat(operation.at("/responses/200/content/application~1json/schema/properties/data/$ref").asText())
                    .isEqualTo("#/components/schemas/Account");
        }
        assertThat(generated.at("/components/schemas/Account/properties/version").isMissingNode()).isTrue();
    }

    private static void sortRequiredFields(JsonNode node) {
        // Swagger 的 Schema 模型会排序 required，字段顺序不影响校验语义。
        if (node.get("required") instanceof ArrayNode required) {
            var sorted = required.valueStream().map(JsonNode::asText).sorted().toList();
            required.removeAll();
            sorted.forEach(required::add);
        }
        node.elements().forEachRemaining(M1IntegrationTest::sortRequiredFields);
    }

    private Browser login(String name) {
        var browser = new Browser();
        browser.refreshCsrf();
        data(browser.post("/auth/login", Map.of("loginName", name, "password", password)));
        browser.refreshCsrf();
        return browser;
    }

    private String createCanteen(boolean enabled) {
        return id(data(admin.post("/admin/canteens", named("食堂", enabled))));
    }

    private String createStall(String canteen, boolean enabled) {
        return id(data(admin.post("/admin/canteens/" + canteen + "/stalls",
                Map.of("name", "面食档口", "pickupLocation", "二楼", "enabled", enabled))));
    }

    private String createMenuVariant(String stall) {
        String station = id(data(admin.post(staffPath(stall, "/stations"), named("炒制", true))));
        var created = data(admin.post(staffPath(stall, "/dishes"), dish("米饭", List.of(variant(station, true)))));
        return id(created.path("variants").get(0));
    }

    private Map<String, Object> createAccount(String name, String role, List<String> stalls) {
        return Map.of("loginName", name, "role", role, "initialPassword", password, "stallIds", stalls);
    }

    private static Map<String, Object> updateAccount(String role, boolean enabled, List<String> stalls, long version) {
        return Map.of("role", role, "enabled", enabled, "stallIds", stalls, "version", version);
    }

    private JsonNode adminAccount(Browser browser, String id) {
        for (var account : data(browser.get("/admin/accounts?pageSize=100")).path("records")) {
            if (id(account).equals(id)) {
                return account;
            }
        }
        throw new AssertionError("账号未出现在管理员列表中 " + id);
    }

    private long sessionRevision(String id) {
        return jdbc.queryForObject("SELECT session_revision FROM account WHERE id = ?", Long.class, id);
    }

    private static Map<String, Object> named(String name, boolean enabled) {
        return Map.of("name", name, "enabled", enabled);
    }

    private static Map<String, Object> dish(String name, List<Map<String, Object>> variants) {
        return Map.of("name", name, "category", "主食", "description", "每日现做",
                "imageUrl", "https://example.invalid/menu.png", "variants", variants);
    }

    private static Map<String, Object> variant(String station, boolean enabled) {
        return new HashMap<>(Map.of("label", "标准份", "stationId", station,
                "maxBatchQty", 4, "batchMinutes", 6, "enabled", enabled));
    }

    private static Map<String, Object> menu(String variant, String date, long price, boolean onSale) {
        return Map.of("variantId", variant, "serviceDate", date, "unitPriceFen", price, "quota", 12, "onSale", onSale);
    }

    private static Map<String, Object> editMenu(long price, int quota, boolean onSale, long version) {
        return Map.of("unitPriceFen", price, "quota", quota, "onSale", onSale, "version", version);
    }

    private static String loginName() {
        return "user-" + UUID.randomUUID();
    }

    private static String staffPath(String stall, String suffix) {
        return "/staff/stalls/" + stall + suffix;
    }

    private static String id(JsonNode node) {
        assertThat(node.path("id").isTextual()).isTrue();
        return node.path("id").asText();
    }

    private static JsonNode data(ResponseEntity<JsonNode> response) {
        assertThat(response.getStatusCode().value()).withFailMessage("response: %s", response.getBody()).isEqualTo(200);
        assertThat(response.getBody().path("code").asInt()).isEqualTo(1);
        return response.getBody().path("data");
    }

    private static void expectError(ResponseEntity<JsonNode> response, int status, String reason) {
        assertThat(response.getStatusCode().value()).withFailMessage("response: %s", response.getBody()).isEqualTo(status);
        assertThat(response.getBody().path("code").asInt(-1)).isZero();
        assertThat(response.getBody().at("/data/reason").asText()).isEqualTo(reason);
    }

    private class Browser {
        private String cookie;
        private String csrf;

        void refreshCsrf() {
            csrf = data(get("/auth/csrf")).path("token").asText();
            assertThat(csrf).isNotBlank();
        }

        ResponseEntity<JsonNode> get(String path) {
            return exchange(path, HttpMethod.GET, null);
        }

        ResponseEntity<JsonNode> post(String path, Object body) {
            return exchange(path, HttpMethod.POST, body);
        }

        ResponseEntity<JsonNode> put(String path, Object body) {
            return exchange(path, HttpMethod.PUT, body);
        }

        private ResponseEntity<JsonNode> exchange(String path, HttpMethod method, Object body) {
            var headers = new HttpHeaders();
            if (cookie != null) {
                headers.set(HttpHeaders.COOKIE, cookie);
            }
            if (method != HttpMethod.GET && csrf != null) {
                headers.set("X-CSRF-Token", csrf);
            }
            var response = http.exchange("/api/v1" + path, method, new HttpEntity<>(body, headers), JsonNode.class);
            for (String setCookie : response.getHeaders().getOrEmpty(HttpHeaders.SET_COOKIE)) {
                if (setCookie.startsWith("JSESSIONID=")) {
                    cookie = setCookie.split(";", 2)[0];
                }
            }
            return response;
        }
    }
}

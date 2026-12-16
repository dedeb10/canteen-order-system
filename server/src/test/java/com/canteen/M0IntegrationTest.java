package com.canteen;

import java.util.List;
import javax.sql.DataSource;
import com.fasterxml.jackson.databind.JsonNode;
import org.apache.ibatis.session.SqlSessionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;

@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=${TEST_DB_URL}",
        "spring.datasource.username=${TEST_DB_USER}",
        "spring.datasource.password=${TEST_DB_PASSWORD}",
        "canteen.cors.allowed-origins=http://localhost:5173"
})
class M0IntegrationTest {
    @Autowired TestRestTemplate http;
    @Autowired DataSource dataSource;
    @Autowired SqlSessionFactory mybatis;
    @Autowired Flyway flyway;

    @Test
    void mysqlConnectionAndFlywayBaselineAreReady() throws Exception {
        try (var connection = dataSource.getConnection(); var statement = connection.createStatement();
             var rows = statement.executeQuery("SELECT 1")) {
            assertThat(connection.getMetaData().getDatabaseProductName()).isEqualTo("MySQL");
            assertThat(rows.next()).isTrue();
            assertThat(rows.getInt(1)).isOne();
        }
        assertThat(mybatis.getConfiguration().getEnvironment().getDataSource()).isSameAs(dataSource);
        flyway.validate();
        assertThat(flyway.info().applied()).anyMatch(m -> "1".equals(m.getVersion().getVersion()));
    }

    @Test
    void healthIsPublicAndDoesNotAllocateASession() {
        var health = http.getForEntity("/api/health", JsonNode.class);
        assertThat(health.getStatusCode().value()).isEqualTo(200);
        assertThat(health.getBody().path("code").intValue()).isOne();
        assertThat(health.getBody().at("/data/status").asText()).isEqualTo("UP");
        assertThat(health.getHeaders().getFirst(HttpHeaders.SET_COOKIE)).isNull();
        assertThat(http.headForHeaders("/api/health").getContentType()).isNotNull();
    }

    @Test
    void csrfHeaderMustMatchTheSessionAndDoesNotGrantLogin() {
        var csrf = http.getForEntity("/api/v1/auth/csrf", JsonNode.class);
        assertThat(csrf.getStatusCode().value()).isEqualTo(200);
        String cookie = csrf.getHeaders().getFirst(HttpHeaders.SET_COOKIE);
        assertThat(cookie).startsWith("JSESSIONID=").contains("HttpOnly", "SameSite=Lax", "Secure");
        String token = csrf.getBody().at("/data/token").asText();
        assertThat(token).isNotBlank();

        String path = "/api/v1/student/orders";
        var headers = new HttpHeaders();
        assertError(http.getForEntity(path, JsonNode.class), 401, "LOGIN_REQUIRED");
        assertError(post(path, headers), 403, "SCOPE_DENIED");
        headers.set("X-CSRF-Token", token);
        assertError(post(path, headers), 403, "SCOPE_DENIED");
        headers.set(HttpHeaders.COOKIE, cookie.split(";", 2)[0]);
        assertError(post(path, headers), 401, "LOGIN_REQUIRED");
        headers.remove("X-CSRF-Token");
        assertError(post(path + "?_csrf=" + token, headers), 403, "SCOPE_DENIED");
    }

    @Test
    void onlyRegisteredChannelPostsAreExemptFromCsrf() {
        for (String callback : List.of("wechat/payment", "wechat/refund", "alipay/payment")) {
            var response = post("/api/v1/callbacks/" + callback, new HttpHeaders());
            // M0 尚无回调处理器。请求到达 MVC 后应返回 404。
            assertThat(response.getStatusCode().value()).isEqualTo(404);
        }
        assertError(post("/api/v1/callbacks/other", new HttpHeaders()), 403, "SCOPE_DENIED");
    }

    @Test
    void corsPreflightAcceptsOnlyConfiguredOrigins() {
        var headers = new HttpHeaders();
        headers.setOrigin("http://localhost:5173");
        headers.setAccessControlRequestMethod(HttpMethod.POST);
        headers.setAccessControlRequestHeaders(List.of("X-CSRF-Token", "Content-Type"));
        String path = "/api/v1/student/orders";
        var allowed = http.exchange(path, HttpMethod.OPTIONS, new HttpEntity<>(headers), String.class);
        assertThat(allowed.getStatusCode().value()).isEqualTo(200);
        assertThat(allowed.getHeaders().getAccessControlAllowOrigin()).isEqualTo("http://localhost:5173");
        assertThat(allowed.getHeaders().getAccessControlAllowCredentials()).isTrue();

        headers.setOrigin("https://other.invalid");
        var denied = http.exchange(path, HttpMethod.OPTIONS, new HttpEntity<>(headers), String.class);
        assertThat(denied.getStatusCode().value()).isEqualTo(403);
        assertThat(denied.getHeaders().getAccessControlAllowOrigin()).isNull();
    }

    @Test
    void swaggerUiDefaultsToTheReleaseContractAndRetainsTheHistoricalContract() {
        assertThat(http.getForObject("/swagger-ui/index.html", String.class)).contains("swagger-ui");
        var config = http.getForObject("/v3/api-docs/swagger-config", JsonNode.class);
        assertThat(config.path("urls.primaryName").asText()).isEqualTo("M2 Release");
        assertThat(config.path("urls")).extracting(n -> n.path("url").asText())
                .containsExactlyInAnyOrder("/openapi/openapi-m2-release.json",
                        "/openapi/openapi-m1-release.json", "/openapi/openapi-v0.2.0.json");
        assertThat(http.getForObject("/openapi/openapi-m2-release.json", JsonNode.class).at("/info/version").asText())
                .isEqualTo("0.4.0-m2");
        assertThat(http.getForObject("/openapi/openapi-m1-release.json", JsonNode.class).at("/info/version").asText())
                .isEqualTo("0.3.0-m1");
        var contract = http.getForObject("/openapi/openapi-v0.2.0.json", JsonNode.class);
        assertThat(contract.at("/info/version").asText()).isEqualTo("0.2.0");
        assertThat(contract.at("/servers/0/url").asText()).isEqualTo("/api/v1");
    }

    private ResponseEntity<JsonNode> post(String path, HttpHeaders headers) {
        return http.exchange(path, HttpMethod.POST, new HttpEntity<>(headers), JsonNode.class);
    }

    private static void assertError(ResponseEntity<JsonNode> response, int status, String reason) {
        assertThat(response.getStatusCode().value()).isEqualTo(status);
        assertThat(response.getBody().path("code").asInt(-1)).isZero();
        assertThat(response.getBody().at("/data/reason").asText()).isEqualTo(reason);
    }
}

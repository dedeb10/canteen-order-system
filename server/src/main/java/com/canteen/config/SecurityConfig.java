package com.canteen.config;

import java.io.IOException;
import java.util.List;
import com.canteen.common.Result;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration(proxyBeanMethods = false)
public class SecurityConfig {
    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, ObjectMapper json,
                                            UrlBasedCorsConfigurationSource corsSource) throws Exception {
        var paths = PathPatternRequestMatcher.withDefaults();
        var callbacks = new OrRequestMatcher(
                paths.matcher(HttpMethod.POST, "/api/v1/callbacks/wechat/payment"),
                paths.matcher(HttpMethod.POST, "/api/v1/callbacks/wechat/refund"),
                paths.matcher(HttpMethod.POST, "/api/v1/callbacks/alipay/payment"));
        String[] publicReads = {"/api/health", "/api/v1/auth/csrf", "/swagger-ui.html", "/swagger-ui/**",
                "/v3/api-docs", "/v3/api-docs/swagger-config", "/openapi/openapi-v0.2.0.json"};
        var tokens = new HttpSessionCsrfTokenRepository();
        tokens.setHeaderName("X-CSRF-Token");

        return http
                .cors(cors -> cors.configurationSource(corsSource))
                .csrf(csrf -> csrf.csrfTokenRepository(tokens)
                        .csrfTokenRequestHandler(new HeaderCsrfTokenRequestHandler())
                        .requireCsrfProtectionMatcher(req -> !List.of("GET", "HEAD").contains(req.getMethod()))
                        .ignoringRequestMatchers(callbacks))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
                .requestCache(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(auth -> auth
                        .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                        .requestMatchers(HttpMethod.GET, publicReads).permitAll()
                        .requestMatchers(HttpMethod.HEAD, publicReads).permitAll()
                        .requestMatchers(callbacks).permitAll()
                        .anyRequest().authenticated())
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((req, res, ex) -> writeError(json, res, 401, "请先登录", "LOGIN_REQUIRED"))
                        .accessDeniedHandler((req, res, ex) -> writeError(json, res, 403, "请求未获授权", "SCOPE_DENIED")))
                .build();
    }

    @Bean
    UrlBasedCorsConfigurationSource corsSource(@Value("${canteen.cors.allowed-origins}") List<String> origins) {
        var cors = new CorsConfiguration();
        cors.setAllowedOrigins(origins);
        cors.setAllowedMethods(List.of("GET", "HEAD", "POST", "PUT"));
        cors.setAllowedHeaders(List.of("Content-Type", "X-CSRF-Token", "Idempotency-Key"));
        cors.setAllowCredentials(true);
        cors.validateAllowCredentials();
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        return source;
    }

    private static void writeError(ObjectMapper json, HttpServletResponse response, int status,
                                   String message, String reason) throws IOException {
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        json.writeValue(response.getOutputStream(), Result.error(message, reason));
    }
}

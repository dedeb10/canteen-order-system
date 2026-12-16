package com.canteen.config;

import java.io.IOException;
import java.util.List;
import com.canteen.common.Result;
import com.canteen.service.AccountService;
import com.canteen.vo.AccountVO;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration(proxyBeanMethods = false)
public class SecurityConfig {
    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, ObjectMapper json,
                                            UrlBasedCorsConfigurationSource corsSource, AccountService accounts,
                                            HttpSessionSecurityContextRepository contexts,
                                            HttpSessionCsrfTokenRepository tokens) throws Exception {
        var paths = PathPatternRequestMatcher.withDefaults();
        var callbacks = new OrRequestMatcher(
                paths.matcher(HttpMethod.POST, "/api/v1/callbacks/wechat/payment"),
                paths.matcher(HttpMethod.POST, "/api/v1/callbacks/wechat/refund"),
                paths.matcher(HttpMethod.POST, "/api/v1/callbacks/alipay/payment"));
        String[] publicReads = {"/api/health", "/api/v1/auth/csrf", "/api/v1/canteens",
                "/api/v1/canteens/{canteenId}/stalls", "/api/v1/stalls/{stallId}/menu",
                "/api/v1/menu-items/{menuItemId}", "/swagger-ui.html", "/swagger-ui/**",
                "/v3/api-docs", "/v3/api-docs/swagger-config",
                "/openapi/openapi-m2-release.json",
                "/openapi/openapi-m1-release.json", "/openapi/openapi-v0.2.0.json"};

        return http
                .cors(cors -> cors.configurationSource(corsSource))
                .securityContext(context -> context.securityContextRepository(contexts))
                .addFilterAfter(new CurrentAccountFilter(accounts), SecurityContextHolderFilter.class)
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
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/login").permitAll()
                        .requestMatchers(callbacks).permitAll()
                        .requestMatchers("/api/v1/admin/**").hasRole("ADMIN")
                        .requestMatchers("/api/v1/student/**").hasRole("STUDENT")
                        .requestMatchers(paths.matcher("/api/v1/staff/stalls/{stallId}/**"))
                        .access((authentication, context) -> {
                            var account = (AccountVO) context.getRequest().getAttribute(CurrentAccountFilter.ATTRIBUTE);
                            return new AuthorizationDecision(account != null && switch (account.role()) {
                                case ADMIN -> true;
                                case STAFF -> account.stallIds().contains(context.getVariables().get("stallId"));
                                case STUDENT -> false;
                            });
                        })
                        .requestMatchers("/api/v1/reports/**").hasAnyRole("ADMIN", "STAFF")
                        .anyRequest().authenticated())
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((req, res, ex) -> writeError(json, res, 401, "请先登录", "LOGIN_REQUIRED"))
                        .accessDeniedHandler((req, res, ex) -> writeError(json, res, 403, "请求未获授权", "SCOPE_DENIED")))
                .build();
    }

    @Bean
    HttpSessionSecurityContextRepository securityContexts() {
        return new HttpSessionSecurityContextRepository();
    }

    @Bean
    HttpSessionCsrfTokenRepository csrfTokens() {
        var tokens = new HttpSessionCsrfTokenRepository();
        tokens.setHeaderName("X-CSRF-Token");
        return tokens;
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(12);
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

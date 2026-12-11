package com.canteen.controller.api;

import java.util.List;
import com.canteen.common.Result;
import com.canteen.config.CurrentAccountFilter;
import com.canteen.dto.AccountDTO;
import com.canteen.service.AccountService;
import com.canteen.vo.AccountVO;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.security.web.authentication.session.ChangeSessionIdAuthenticationStrategy;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfAuthenticationStrategy;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {
    private final AccountService accounts;
    private final HttpSessionSecurityContextRepository contexts;
    private final CsrfAuthenticationStrategy csrf;
    private final ChangeSessionIdAuthenticationStrategy rotateSession = new ChangeSessionIdAuthenticationStrategy();
    private final SecurityContextLogoutHandler logoutHandler = new SecurityContextLogoutHandler();

    public AuthController(AccountService accounts, HttpSessionSecurityContextRepository contexts,
                          HttpSessionCsrfTokenRepository csrfTokens) {
        this.accounts = accounts;
        this.contexts = contexts;
        this.csrf = new CsrfAuthenticationStrategy(csrfTokens);
        logoutHandler.setSecurityContextRepository(contexts);
    }

    @Operation(operationId = "login")
    @PostMapping("/login")
    public Result<AccountVO> login(@Valid @RequestBody AccountDTO.Login input,
                                   HttpServletRequest request, HttpServletResponse response) {
        var account = accounts.authenticate(input);
        var authentication = UsernamePasswordAuthenticationToken.authenticated(account.identity(), null,
                List.of(new SimpleGrantedAuthority("ROLE_" + account.identity().role().name())));
        rotateSession.onAuthentication(authentication, request, response);
        csrf.onAuthentication(authentication, request, response);
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        contexts.saveContext(context, request, response);
        return Result.success(account.account());
    }

    @Operation(operationId = "me")
    @GetMapping("/me")
    public Result<AccountVO> me(@Parameter(hidden = true)
                                @RequestAttribute(CurrentAccountFilter.ATTRIBUTE) AccountVO account) {
        return Result.success(account);
    }

    @Operation(operationId = "logout")
    @PostMapping("/logout")
    public Result<LoggedOutVO> logout(HttpServletRequest request, HttpServletResponse response) {
        logoutHandler.logout(request, response, SecurityContextHolder.getContext().getAuthentication());
        return Result.success(new LoggedOutVO(true));
    }

    public record LoggedOutVO(boolean loggedOut) {}
}

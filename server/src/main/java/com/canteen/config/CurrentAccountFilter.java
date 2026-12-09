package com.canteen.config;

import java.io.IOException;
import com.canteen.service.AccountService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.web.filter.OncePerRequestFilter;

public final class CurrentAccountFilter extends OncePerRequestFilter {
    public static final String ATTRIBUTE = "canteen.currentAccount";
    private final AccountService accounts;
    private final SecurityContextLogoutHandler logout = new SecurityContextLogoutHandler();

    CurrentAccountFilter(AccountService accounts) {
        this.accounts = accounts;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof SessionIdentity identity) {
            var account = accounts.current(identity);
            if (account == null) {
                logout.logout(request, response, authentication);
            } else {
                request.setAttribute(ATTRIBUTE, account);
            }
        }
        chain.doFilter(request, response);
    }
}

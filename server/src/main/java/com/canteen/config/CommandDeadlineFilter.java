package com.canteen.config;

import java.io.IOException;
import com.canteen.common.Result;
import com.canteen.exception.ApiException;
import com.canteen.service.ScheduleTransactions;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerMapping;

// Spring Session 本身也要借连接，必须先于 SessionRepositoryFilter 开始计时。
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class CommandDeadlineFilter extends OncePerRequestFilter {
    public static final String DEADLINE = "canteen.commandDeadline";
    private final ObjectMapper json;
    private final OrRequestMatcher commands;

    public CommandDeadlineFilter(ObjectMapper json) {
        this.json = json;
        var paths = PathPatternRequestMatcher.withDefaults();
        commands = new OrRequestMatcher(paths.matcher("/api/v1/student/orders"),
                paths.matcher("/api/v1/student/orders/{id}/cancel"),
                paths.matcher("/api/v1/staff/stalls/{stall}/batches/{id}/start"));
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !"POST".equals(request.getMethod()) || !commands.matches(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        request.setAttribute(DEADLINE, ScheduleTransactions.deadline());
        try {
            chain.doFilter(request, response);
        } catch (CannotCreateTransactionException ex) {
            // 仅处理进入控制器前的取连接失败，不能把提交后的 Session 保存失败当作未落单。
            if (response.isCommitted() || request.getAttribute(HandlerMapping.BEST_MATCHING_HANDLER_ATTRIBUTE) != null) {
                throw ex;
            }
            var busy = ApiException.busy();
            response.setStatus(busy.status().value());
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            json.writeValue(response.getOutputStream(), new Result<>(0, busy.getMessage(), busy.data()));
        }
    }
}

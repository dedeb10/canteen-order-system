package com.canteen.controller.api;

import com.canteen.common.Result;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class CsrfController {
    @Operation(operationId = "getCsrf", summary = "领取当前会话的 CSRF token")
    @GetMapping("/api/v1/auth/csrf")
    public Result<CsrfTokenVO> getCsrf(@Parameter(hidden = true) CsrfToken csrfToken) {
        return Result.success(new CsrfTokenVO(csrfToken.getToken()));
    }

    public record CsrfTokenVO(String token) {}
}

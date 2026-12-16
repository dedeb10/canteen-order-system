package com.canteen.exception;

import java.util.Map;
import com.canteen.common.Result.ErrorData;
import org.springframework.http.HttpStatus;

public class ApiException extends RuntimeException {
    private final HttpStatus status;
    private final String reason;
    private final Map<String, ?> details;

    private ApiException(HttpStatus status, String reason, String message) {
        this(status, reason, message, Map.of());
    }

    private ApiException(HttpStatus status, String reason, String message, Map<String, ?> details) {
        super(message);
        this.status = status;
        this.reason = reason;
        this.details = details;
    }

    public HttpStatus status() { return status; }
    public String reason() { return reason; }

    public ErrorData data() { return new ErrorData(reason, details); }

    public static ApiException denied() {
        return new ApiException(HttpStatus.FORBIDDEN, "SCOPE_DENIED", "请求未获授权");
    }

    public static ApiException busy() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "RESOURCE_BUSY", "资源暂时繁忙，请稍后重试");
    }

    public static ApiException conflict(String reason, String message, Map<String, ?> details) {
        return new ApiException(HttpStatus.CONFLICT, reason, message, details);
    }

    public static ApiException invalid(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "INVALID_INPUT", message);
    }

    public static ApiException loginFailed() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "LOGIN_REQUIRED", "账号或密码无效");
    }

    public static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "资源不存在");
    }

    public static ApiException conflict(String message) {
        return new ApiException(HttpStatus.CONFLICT, "STATE_CHANGED", message);
    }

    public static ApiException versionConflict() {
        return new ApiException(HttpStatus.CONFLICT, "VERSION_CONFLICT", "记录已更新，请刷新后重试");
    }
}

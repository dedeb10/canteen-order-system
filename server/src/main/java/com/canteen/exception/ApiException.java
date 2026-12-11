package com.canteen.exception;

import org.springframework.http.HttpStatus;

public class ApiException extends RuntimeException {
    private final HttpStatus status;
    private final String reason;

    private ApiException(HttpStatus status, String reason, String message) {
        super(message);
        this.status = status;
        this.reason = reason;
    }

    public HttpStatus status() { return status; }
    public String reason() { return reason; }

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

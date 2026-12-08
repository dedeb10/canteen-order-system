package com.canteen.common;

public record Result<T>(int code, String msg, T data) {
    public static <T> Result<T> success(T data) {
        return new Result<>(1, "成功", data);
    }

    public static Result<ErrorData> error(String message, String reason) {
        return new Result<>(0, message, new ErrorData(reason));
    }

    public record ErrorData(String reason) {}
}

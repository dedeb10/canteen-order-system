package com.canteen.exception;

import com.canteen.common.Result;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

// 渠道回调有独立的失败协议，只有普通 API 使用 Result。
@RestControllerAdvice(basePackages = "com.canteen.controller.api")
public class ApiExceptionHandler {
    @ExceptionHandler(ApiException.class)
    public ResponseEntity<Result<Result.ErrorData>> businessError(ApiException ex) {
        return ResponseEntity.status(ex.status()).body(new Result<>(0, ex.getMessage(), ex.data()));
    }

    @ResponseStatus(HttpStatus.BAD_REQUEST)
    @ExceptionHandler({MethodArgumentNotValidException.class, HttpMessageNotReadableException.class,
            ServletRequestBindingException.class, MethodArgumentTypeMismatchException.class})
    public Result<Result.ErrorData> invalidInput() {
        return Result.error("请求参数无效", "INVALID_INPUT");
    }

    @ResponseStatus(HttpStatus.BAD_REQUEST)
    @ExceptionHandler(HandlerMethodValidationException.class)
    public Result<Result.ErrorData> invalidMethodArgument(HandlerMethodValidationException ex) {
        if (ex.isForReturnValue()) {
            throw ex;
        }
        return invalidInput();
    }
}

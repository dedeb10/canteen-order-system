package com.canteen.controller.api;

import com.canteen.common.Result;
import io.swagger.v3.oas.annotations.Operation;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {
    @Operation(summary = "检查服务是否运行")
    @GetMapping("/api/health")
    public Result<HealthVO> health() {
        return Result.success(new HealthVO("UP"));
    }

    public record HealthVO(String status) {}
}

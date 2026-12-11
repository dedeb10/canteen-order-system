package com.canteen.controller.api;

import com.canteen.common.Ids;
import com.canteen.common.PageResult;
import com.canteen.common.Result;
import com.canteen.dto.AccountDTO;
import com.canteen.service.AccountService;
import com.canteen.vo.AdminAccountVO;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/accounts")
public class AdminAccountController {
    private final AccountService accounts;

    public AdminAccountController(AccountService accounts) {
        this.accounts = accounts;
    }

    @Operation(operationId = "accounts")
    @GetMapping
    public Result<PageResult<AdminAccountVO>> list(@RequestParam(defaultValue = "1") @Min(1) int page,
                                                  @RequestParam(defaultValue = "20") @Min(1) @Max(100) int pageSize) {
        return Result.success(accounts.list(page, pageSize));
    }

    @Operation(operationId = "createAccount")
    @PostMapping
    public Result<AdminAccountVO> create(@RequestBody @Valid AccountDTO.Create input) {
        return Result.success(accounts.create(input));
    }

    @Operation(operationId = "updateAccount")
    @PutMapping("/{accountId}")
    public Result<AdminAccountVO> update(@PathVariable String accountId, @RequestBody @Valid AccountDTO.Update input) {
        return Result.success(accounts.update(Ids.parse(accountId), input));
    }
}

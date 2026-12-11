package com.canteen.dto;

import java.util.List;
import com.canteen.entity.Account.Role;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

public final class AccountDTO {
    private AccountDTO() {}

    public record Login(@NotBlank @Size(max = 128) String loginName,
                        @NotBlank @Size(max = 72) String password) {}

    public record Create(@NotBlank @Size(max = 128) String loginName, @NotNull Role role,
                         @NotBlank @Size(max = 72) String initialPassword, @NotNull List<@NotNull String> stallIds) {}

    public record Update(@NotNull Role role, @NotNull Boolean enabled, @NotNull List<@NotNull String> stallIds,
                         @NotNull @PositiveOrZero Long version) {}
}

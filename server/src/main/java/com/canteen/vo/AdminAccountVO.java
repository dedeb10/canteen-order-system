package com.canteen.vo;

import java.util.List;
import com.canteen.entity.Account.Role;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.PositiveOrZero;

@Schema(name = "AdminAccount", requiredProperties = {"id", "loginName", "role", "stallIds", "enabled", "version"})
public record AdminAccountVO(String id, String loginName, Role role, List<String> stallIds, boolean enabled,
                             @PositiveOrZero long version) {}

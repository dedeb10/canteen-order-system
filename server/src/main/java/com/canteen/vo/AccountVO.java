package com.canteen.vo;

import java.util.List;
import com.canteen.entity.Account.Role;

public record AccountVO(String id, String loginName, Role role, List<String> stallIds, boolean enabled) {}

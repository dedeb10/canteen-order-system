package com.canteen.config;

import java.io.Serializable;
import java.security.Principal;
import com.canteen.entity.Account.Role;

public record SessionIdentity(long id, long revision, Role role) implements Principal, Serializable {
    @Override
    public String getName() {
        return Long.toString(id);
    }
}

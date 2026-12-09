package com.canteen.entity;

public record Account(long id, String loginName, Role role, boolean enabled, long sessionRevision, long version) {
    public enum Role { STUDENT, STAFF, ADMIN }
}

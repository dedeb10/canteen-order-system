package com.canteen.common;

import com.canteen.exception.ApiException;

public final class Ids {
    private Ids() {}

    public static long parse(String value) {
        try {
            long id = Long.parseLong(value);
            if (id > 0 && Long.toString(id).equals(value)) {
                return id;
            }
        } catch (NumberFormatException ignored) {
            // 无法解析或超出 BIGINT 范围。
        }
        throw ApiException.invalid("资源 ID 无效");
    }
}

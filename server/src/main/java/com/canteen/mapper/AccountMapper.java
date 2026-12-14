package com.canteen.mapper;

import java.util.List;
import com.canteen.entity.Account;
import com.canteen.entity.Account.Role;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface AccountMapper {
    String ACCOUNT_COLUMNS = "id, login_name, role, enabled, session_revision, version";

    @Select("SELECT " + ACCOUNT_COLUMNS + " FROM account WHERE id = #{id}")
    Account find(long id);

    @Select("SELECT " + ACCOUNT_COLUMNS + " FROM account WHERE id = #{id} FOR UPDATE")
    Account lock(long id);

    @Select("SELECT " + ACCOUNT_COLUMNS + " FROM account WHERE id = #{id} FOR SHARE")
    Account share(long id);

    @Select("SELECT id, password_hash FROM account WHERE login_name = #{loginName}")
    Credentials credentials(String loginName);

    @Select("SELECT COUNT(*) FROM account")
    long count();

    @Select("SELECT " + ACCOUNT_COLUMNS + " FROM account ORDER BY id LIMIT #{size} OFFSET #{offset}")
    List<Account> page(int size, long offset);

    @Select("SELECT stall_id FROM staff_stall WHERE account_id = #{accountId} ORDER BY stall_id")
    List<Long> stalls(long accountId);

    List<StallGrant> grantsForAccounts(List<Long> accountIds);

    @Insert("INSERT INTO account(login_name, password_hash, role, enabled) VALUES(#{loginName}, #{passwordHash}, #{role}, TRUE)")
    void insert(String loginName, String passwordHash, Role role);

    @Select("SELECT LAST_INSERT_ID()")
    long lastInsertedId();

    @Update("""
            UPDATE account SET role = #{role}, enabled = #{enabled}, session_revision = #{revision},
                version = version + 1
            WHERE id = #{id} AND version = #{expectedVersion}
            """)
    int update(long id, Role role, boolean enabled, long revision, long expectedVersion);

    @Delete("DELETE FROM staff_stall WHERE account_id = #{accountId}")
    void clearStalls(long accountId);

    void insertStalls(long accountId, List<Long> stallIds);

    record Credentials(long id, String passwordHash) {}
    record StallGrant(long accountId, long stallId) {}
}

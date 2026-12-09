package com.canteen.service;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import com.canteen.common.Ids;
import com.canteen.common.PageResult;
import com.canteen.config.SessionIdentity;
import com.canteen.dto.AccountDTO;
import com.canteen.entity.Account;
import com.canteen.entity.Account.Role;
import com.canteen.exception.ApiException;
import com.canteen.mapper.AccountMapper;
import com.canteen.vo.AccountVO;
import com.canteen.vo.AdminAccountVO;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountService {
    private final AccountMapper accounts;
    private final PasswordEncoder passwords;
    private final String dummyHash;

    public AccountService(AccountMapper accounts, PasswordEncoder passwords) {
        this.accounts = accounts;
        this.passwords = passwords;
        this.dummyHash = passwords.encode("missing-account");
    }

    @Transactional(readOnly = true)
    public LoginAccount authenticate(AccountDTO.Login input) {
        checkPassword(input.password());
        var credentials = accounts.credentials(input.loginName());
        String hash = credentials == null ? dummyHash : credentials.passwordHash();
        if (!passwords.matches(input.password(), hash) || credentials == null) {
            throw ApiException.loginFailed();
        }
        Account account = accounts.find(credentials.id());
        if (account == null || !account.enabled()) {
            throw ApiException.loginFailed();
        }
        return new LoginAccount(new SessionIdentity(account.id(), account.sessionRevision(), account.role()),
                view(account, accounts.stalls(account.id())));
    }

    @Transactional(readOnly = true)
    public AccountVO current(SessionIdentity identity) {
        Account account = accounts.find(identity.id());
        if (account == null || !account.enabled()
                || account.sessionRevision() != identity.revision() || account.role() != identity.role()) {
            return null;
        }
        return view(account, accounts.stalls(account.id()));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResult<AdminAccountVO> list(int page, int size) {
        long total = accounts.count();
        var rows = accounts.page(size, (page - 1L) * size);
        if (rows.isEmpty()) {
            return new PageResult<>(total, List.of());
        }
        Map<Long, List<Long>> grants = new HashMap<>();
        for (var grant : accounts.grantsForAccounts(rows.stream().map(Account::id).toList())) {
            grants.computeIfAbsent(grant.accountId(), id -> new ArrayList<>()).add(grant.stallId());
        }
        return new PageResult<>(total, rows.stream()
                .map(row -> adminView(row, grants.getOrDefault(row.id(), List.of()))).toList());
    }

    @Transactional
    public AdminAccountVO create(AccountDTO.Create input) {
        var stallIds = checkedStalls(input.role(), input.stallIds());
        checkPassword(input.initialPassword());
        try {
            accounts.insert(input.loginName(), passwords.encode(input.initialPassword()), input.role());
        } catch (DuplicateKeyException ex) {
            throw ApiException.conflict("账号已存在");
        }
        long id = accounts.lastInsertedId();
        replaceStalls(id, stallIds);
        return adminView(accounts.find(id), stallIds);
    }

    @Transactional
    public AdminAccountVO update(long id, AccountDTO.Update input) {
        var before = accounts.lock(id);
        if (before == null) {
            throw ApiException.notFound();
        }
        if (before.version() != input.version()) {
            throw ApiException.versionConflict();
        }
        var stallIds = checkedStalls(input.role(), input.stallIds());
        var oldStalls = accounts.stalls(id);
        // 和权限变更同事务提交，使变更前的所有会话立即无法通过鉴权。
        boolean revoke = !input.enabled() || input.role() != before.role() || !stallIds.containsAll(oldStalls);
        long revision = before.sessionRevision() + (revoke ? 1 : 0);
        if (accounts.update(id, input.role(), input.enabled(), revision, input.version()) != 1) {
            throw ApiException.versionConflict();
        }
        if (!stallIds.equals(oldStalls)) {
            replaceStalls(id, stallIds);
        }
        return adminView(accounts.find(id), stallIds);
    }

    private void replaceStalls(long id, List<Long> stallIds) {
        accounts.clearStalls(id);
        if (!stallIds.isEmpty()) {
            try {
                accounts.insertStalls(id, stallIds);
            } catch (DataIntegrityViolationException ex) {
                throw ApiException.invalid("授权档口不存在");
            }
        }
    }

    private static List<Long> checkedStalls(Role role, List<String> input) {
        if (role != Role.STAFF && !input.isEmpty()) {
            throw ApiException.invalid("仅档口工作人员可以关联档口");
        }
        var ids = input.stream().map(Ids::parse).sorted().distinct().toList();
        if (ids.size() != input.size()) {
            throw ApiException.invalid("授权档口不能重复");
        }
        return ids;
    }

    private static void checkPassword(String password) {
        if (password.indexOf(0) >= 0 || password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw ApiException.invalid("密码须为不超过 72 个 UTF-8 字节的有效文本");
        }
    }

    private static AccountVO view(Account account, List<Long> stalls) {
        return new AccountVO(Long.toString(account.id()), account.loginName(), account.role(),
                stalls.stream().map(String::valueOf).toList(), account.enabled());
    }

    private static AdminAccountVO adminView(Account account, List<Long> stalls) {
        return new AdminAccountVO(Long.toString(account.id()), account.loginName(), account.role(),
                stalls.stream().map(String::valueOf).toList(), account.enabled(), account.version());
    }

    public record LoginAccount(SessionIdentity identity, AccountVO account) {}
}

# M1 接口变更提案（产品规则已确认，待契约复核）

项目负责人确认两项规则。学生直接使用本校学号自助注册，无需身份凭证。每日菜单首版支持从草稿发布。角色沿用 `STUDENT / STAFF / ADMIN`。整日撤回、草稿条目移除和菜品默认价留待后续需求。

以下路径均以 `/api/v1` 为前缀。下列字段和行为提交 GPT 复核，正式接口以共享契约的新版本为准。

## 学号自助注册

| 接口 | 请求 | 成功响应 | 错误 |
| --- | --- | --- | --- |
| `POST /auth/register` | 匿名调用，携带预登录 Session 的 `X-CSRF-Token`。JSON 仅接收 `loginName`（学号）和 `password`，两者必填 | 200 `Result<Account>`。固定 `role=STUDENT`、`stallIds=[]`、`enabled=true`，注册后走现有登录流程 | 400 `INVALID_INPUT`（格式无效、缺少字段或含额外字段），403 `SCOPE_DENIED`（CSRF），409 `STATE_CHANGED`（账号已存在） |

- 建议学号按字符串原值保存，大小写敏感，保留前导零。沿用现有 `loginName` 的 128 字符上限，拒绝空值和前后空白。学校未提供正式编码规则，具体字符范围交由契约复核。
- 请求 schema 使用 `additionalProperties: false`，后端拒绝额外字段。注册复用现有 BCrypt 密码校验，密码上限 72 个 UTF-8 字节。
- 自助注册和管理员建号共用账号唯一约束，重复请求不得覆盖已有账号。由于注册无需学号持有人验证，账号归属采用先注册先占用，注册成功只代表系统建号。这也意味着他人可能抢注学号。

## 每日菜单草稿与发布

每日菜单按 `stallId + serviceDate` 唯一，有草稿、已发布两种状态。发布是单向转换，发布后仍可通过现有菜单项更新接口调整价格、配额和 `onSale`，保留菜单项历史。建议新增以下接口，调用方为 `ADMIN` 或获授权档口的 `STAFF`。

| 接口 | 请求 | 成功响应 | 错误 |
| --- | --- | --- | --- |
| `POST /staff/stalls/{stallId}/daily-menus` | `serviceDate`（ISO 日期）、CSRF 头 | 200 `data:{stallId,serviceDate,published,version}`，初始 `published=false`、`version=0` | 400 `INVALID_INPUT`，404 `NOT_FOUND`（档口不存在），409 `STATE_CHANGED`（该日菜单已存在） |
| `GET /staff/stalls/{stallId}/daily-menus/{serviceDate}` | 档口 ID、供餐日 | 200 `data:{stallId,serviceDate,published,version,items:MenuItem[]}` | 400 `INVALID_INPUT`，404 `NOT_FOUND` |
| `POST /staff/stalls/{stallId}/daily-menus/{serviceDate}/publish` | 档口 ID、供餐日、`version`（非负整数）、CSRF 头 | 200 `data:{stallId,serviceDate,published,version}`，发布后 `published=true`、版本号加一 | 400 `INVALID_INPUT`，404 `NOT_FOUND`，409 `VERSION_CONFLICT`（版本过旧）或 `STATE_CHANGED`（已发布或草稿为空） |

- 上述管理接口共用 401 `LOGIN_REQUIRED` 和 403 `SCOPE_DENIED`。现有 `POST /staff/stalls/{stallId}/menu-items` 建议仅向已建好的草稿加项，整日菜单缺失返回 404，已发布返回 409 `STATE_CHANGED`。每次草稿菜单项新增或更新都在同一事务推进整日菜单版本。菜单项更新仍校验自己的 `version`。
- 发布和菜单项写入在同一事务边界下校验状态和版本。公共菜单列表只读取已发布内容，草稿日期返回空列表，草稿菜单项详情返回 404。后续试算和下单沿用发布状态与 `onSale` 校验。
- 迁移时为现有菜单项按档口和日期回填已发布记录，保留原有公开可见性和每日价格。前端管理端按先建草稿、再加项、最后发布的流程接入新契约。

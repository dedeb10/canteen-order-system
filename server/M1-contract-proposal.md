# M1 接口变更提案（待审）

基线为 v0.2.0，路径均以 `/api/v1` 为前缀。新接口沿用 `Result<T>`、字符串 ID、整型分和 `X-CSRF-Token`，经 GPT 与项目负责人批准后再写入共享契约。

## 学生自助注册

建议 `POST /auth/register`。匿名可调用，需携带登录前领取的 CSRF token。

| 请求 | 成功响应 | 错误 |
| --- | --- | --- |
| `loginName`、`password`。服务端固定角色为 `STUDENT`、`stallIds=[]`，校验 BCrypt 72 UTF-8 字节上限，请求体拒绝角色或档口字段 | HTTP 200，`data: Account`，随后走现有登录流程 | 400 `INVALID_INPUT`（含非允许字段），403 `SCOPE_DENIED`（CSRF），409 `STATE_CHANGED`（账号已存在） |

若 `loginName` 表示必须属于本校的学号，请先确定学籍名单或一次性邀请码等验证来源，再冻结注册请求字段。格式校验只验证格式。

## 档口工作人员分权

当前 `Account.role`、账号创建及更新，以及 `x-roles` 统一使用 `STAFF` 覆盖档口负责人与后厨人员。建议本轮继续使用 `STAFF`，若确认拆分则同步更新三个账号写入/读取 schema、鉴权声明和前端 Mock，并明确现有 `STAFF` 的迁移映射。

| 若批准拆分 | 接口与错误 |
| --- | --- |
| `STALL_MANAGER` | 授权档口的工位、菜品、每日菜单、档口报表。账号接口仍用现有字段和 `Account` 响应 |
| `KITCHEN_STAFF` | 授权档口的后厨看板、开工、备好、档口订单与取餐核销，随对应里程碑上线 |
| 两者共用 | `stallIds` 为授权档口列表。401 `LOGIN_REQUIRED`（匿名），403 `SCOPE_DENIED`（角色或档口无权），400 `INVALID_INPUT`（账号字段非法）。角色改变或权限缩减时注销相关会话 |

## 每日菜单整日发布与移除

现有 `menu-items` 按档口、供餐日、规格维护，支持 `onSale` 单项停售和整型分价格。若需要整日草稿、整日发布和从草稿移除，建议增加独立发布状态，保留停售项的历史记录。

| 建议接口 | 请求 | 成功响应 | 错误 |
| --- | --- | --- | --- |
| `POST /staff/stalls/{stallId}/daily-menus` | `serviceDate`（ISO 日期） | 200 `data:{stallId, serviceDate, published, version}`，初始为草稿 | 400 `INVALID_INPUT`，409 `STATE_CHANGED`（日期重复） |
| `GET /staff/stalls/{stallId}/daily-menus/{serviceDate}` | 档口 ID 与供餐日 | 200 `data:{stallId, serviceDate, published, version, items: MenuItem[]}` | 404 `NOT_FOUND` |
| `PUT /staff/stalls/{stallId}/daily-menus/{serviceDate}` | `published`、`version` | 200 `data:{stallId, serviceDate, published, version}` | 400 `INVALID_INPUT`，404 `NOT_FOUND`，409 `VERSION_CONFLICT` 或 `STATE_CHANGED`（已承诺资源须保留） |
| `DELETE /staff/stalls/{stallId}/menu-items/{resourceId}?version=...` | 档口 ID、菜单项 ID、版本号、CSRF 头 | 200 `data:{removed:true}` | 400 `INVALID_INPUT`，404 `NOT_FOUND`，409 `VERSION_CONFLICT` 或 `STATE_CHANGED`（非草稿或已有引用） |

管理接口统一适用 401 `LOGIN_REQUIRED`、403 `SCOPE_DENIED`。批准后需同时定义已有每日菜单项的发布状态回填、先建草稿再写条目的流程，以及匿名菜单接口的发布过滤。建议菜品主体继续独立于每日价格，价格随每日菜单项维护。若需要菜品默认价，另在 `Dish` 和菜品写入请求增加 `defaultUnitPriceFen`（非负整数），每日菜单价仍显式保存。

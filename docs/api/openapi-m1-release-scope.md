# M1 Release Contract

## 契约关系

| 文件 | 用途 |
| --- | --- |
| [openapi-v0.2.0.json](openapi-v0.2.0.json) | 历史冻结契约 |
| [openapi-v0.3.0.json](openapi-v0.3.0.json) | 完整技术提案，保留后续功能 |
| [openapi-m1-release.json](openapi-m1-release.json) | M1 唯一机器可读发布契约，OpenAPI 3.0.3，`info.version=0.3.0-m1` |

发布版从 v0.3.0 筛选实际交付的操作和所需组件。公开菜单及单项菜单管理的五条操作沿用 v0.2.0 的结构，并按当前实现记载公开可见性、单项启售和停售及冲突行为。健康检查按现有 Spring Boot 控制器补入。账号分页默认值及显式错误响应依据控制器和服务行为。业务前缀保持 `/api/v1`。

## 已实现并验收

下表每个方法均属于「M1 已实现并验收」。业务路径以 `/api/v1` 为前缀，健康检查使用完整路径。公开接口允许匿名访问，已登录的三个角色也可使用。STAFF 仅能管理授权档口，ADMIN 可管理全部档口，STUDENT 可登录并访问公开资源。会话使用 HttpOnly `JSESSIONID` Cookie。POST/PUT（含登录）需提交同一会话的 `X-CSRF-Token`，登录成功后需重新领取 token。

| 领域 | 路径 | 方法 | 权限 |
| --- | --- | --- | --- |
| 健康检查 | `/api/health`（完整路径） | GET | 公开 |
| 会话 | `/auth/csrf` | GET | 公开 |
| 会话 | `/auth/login` | POST | 公开，需预登录 Session 和 CSRF |
| 会话 | `/auth/me` | GET | ADMIN、STAFF、STUDENT |
| 会话 | `/auth/logout` | POST | ADMIN、STAFF、STUDENT |
| 公开目录 | `/canteens` | GET | 公开 |
| 公开目录 | `/canteens/{canteenId}/stalls` | GET | 公开 |
| 公开目录 | `/stalls/{stallId}/menu` | GET | 公开 |
| 公开目录 | `/menu-items/{menuItemId}` | GET | 公开 |
| 账号 | `/admin/accounts` | GET、POST | ADMIN |
| 账号 | `/admin/accounts/{accountId}` | PUT | ADMIN |
| 食堂 | `/admin/canteens` | GET、POST | ADMIN |
| 食堂 | `/admin/canteens/{resourceId}` | PUT | ADMIN |
| 档口 | `/admin/canteens/{canteenId}/stalls` | GET、POST | ADMIN |
| 档口 | `/admin/canteens/{canteenId}/stalls/{resourceId}` | PUT | ADMIN |
| 工位 | `/staff/stalls/{stallId}/stations` | GET、POST | ADMIN、授权 STAFF |
| 工位 | `/staff/stalls/{stallId}/stations/{resourceId}` | PUT | ADMIN、授权 STAFF |
| 菜品与规格 | `/staff/stalls/{stallId}/dishes` | GET、POST | ADMIN、授权 STAFF |
| 菜品与规格 | `/staff/stalls/{stallId}/dishes/{resourceId}` | PUT | ADMIN、授权 STAFF |
| 单项菜单 | `/staff/stalls/{stallId}/menu-items` | GET、POST | ADMIN、授权 STAFF |
| 单项菜单 | `/staff/stalls/{stallId}/menu-items/{resourceId}` | PUT | ADMIN、授权 STAFF |

共 26 条业务操作和 1 条健康检查。验收证据包括后端 `8d44fcc6512488b903c5d336b14862caae6ed73b` 的 Spring MVC 映射、权限规则、`M0IntegrationTest` 和 `M1IntegrationTest` 的真实 HTTP 用例，以及前端 `a108dc8307a70ef08e7dd2ae8ba1e9c261d86208` 的 M1 Axios 调用、CSRF 请求和测试。后端审计以隔离 MySQL 上的 22 项测试和第三轮浏览器经 Vite Proxy 的联调证据为基础。本次核对后端源码和 Surefire 报告，并在上述前端提交重跑类型检查与 54 项测试。健康检查由后端集成测试覆盖，无前端调用。

在已核对的业务操作中，「已实现但未充分验收」和「暂不确定」均无条目。运行时文档的发布验收由 MAJ-01 完成，见下文。

## 仅提案，未实现

下表每个方法均属于「仅提案，未实现」。路径均相对于 `/api/v1`。演示页面或 Mock 不构成服务端交付。

| 领域 | 路径 | 方法 |
| --- | --- | --- |
| 学生自助注册 | `/auth/register` | POST |
| 整日菜单草稿 | `/staff/stalls/{stallId}/daily-menus` | POST |
| 整日菜单详情 | `/staff/stalls/{stallId}/daily-menus/{serviceDate}` | GET |
| 整日菜单发布 | `/staff/stalls/{stallId}/daily-menus/{serviceDate}/publish` | POST |
| 订单试算 | `/student/slot-offers` | POST |
| 学生订单 | `/student/orders` | GET、POST |
| 学生订单 | `/student/orders/{orderId}` | GET |
| 订单取消 | `/student/orders/{orderId}/cancel` | POST |
| 学生支付 | `/student/orders/{orderId}/payments` | POST |
| 学生支付 | `/student/orders/{orderId}/payments/{paymentId}` | GET |
| KDS 看板 | `/staff/stalls/{stallId}/board` | GET |
| 开工 | `/staff/stalls/{stallId}/batches/{batchId}/start` | POST |
| 备好 | `/staff/stalls/{stallId}/orders/{orderId}/ready` | POST |
| 取餐核销 | `/staff/stalls/{stallId}/pickup/lookup` | POST |
| 取餐核销 | `/staff/stalls/{stallId}/pickup/confirm` | POST |
| 档口订单 | `/staff/stalls/{stallId}/orders` | GET |
| 档口订单 | `/staff/stalls/{stallId}/orders/{orderId}` | GET |
| 报表 | `/reports/overview` | GET |
| 班次 | `/staff/stalls/{stallId}/shifts` | GET、POST |
| 班次 | `/staff/stalls/{stallId}/shifts/{resourceId}` | PUT |
| 取餐时段 | `/staff/stalls/{stallId}/slots` | GET、POST |
| 取餐时段 | `/staff/stalls/{stallId}/slots/{resourceId}` | PUT |
| 支付异常 | `/admin/payment-exceptions` | GET |
| 退款核对 | `/admin/refunds/{refundId}/reconcile` | POST |
| 微信支付回调 | `/callbacks/wechat/payment` | POST |
| 微信退款回调 | `/callbacks/wechat/refund` | POST |
| 支付宝支付回调 | `/callbacks/alipay/payment` | POST |

整日撤回、删除菜单项、独立删除菜品、菜品默认价格及 STAFF 角色拆分也未纳入 M1。当前学生账号由 ADMIN 创建。管理员或授权 STAFF 直接管理按供餐日和规格组织的菜单项，通过 `onSale` 启售或停售。

## D4 账号乐观锁

- `GET /admin/accounts` 的分页记录、`POST /admin/accounts` 和 `PUT /admin/accounts/{accountId}` 的成功响应使用 `AdminAccount`。其中 `version` 必填，类型为 `integer`、格式为 `int64`、最小值为 0。分页中每条记录的 `version`、`role`、`enabled` 和 `stallIds` 来自同一份已提交账号快照。
- 新建与迁移后的旧账号初始 `version=0`，每次成功 PUT 递增 1 并返回新版本。账号角色、启用状态、档口授权共享一个版本。认证 `/auth/login` 和 `/auth/me` 仍返回不包含该字段的 `Account`。
- PUT 的 `role`、`enabled`、`stallIds`、`version` 均必填。缺失、负数或类型非法的版本返回 `400 INVALID_INPUT`，不存在的账号返回 `404 NOT_FOUND`，过期版本返回 `409 VERSION_CONFLICT`。冲突无副作用，`session_revision` 独立承担会话失效。
- 旧 v0.2.0 的三字段账号 PUT 会被拒绝。前后端需协调切换。前端发送用户读取快照时的版本，服务端不得以数据库版本填补缺失字段。

## MAJ-01 交接给 Codex

1. 将仓库中的 `docs/api/openapi-m1-release.json` 作为发布输入。让 Maven 从同一份文件打包到 `static/openapi`，按现有公开文档策略放行 `GET/HEAD /openapi/openapi-m1-release.json`。Swagger UI 默认加载这份 M1 契约，保留标明历史版本的 v0.2.0 入口。
2. 继续由 SpringDoc 从实际控制器、DTO 和异常映射生成 `/v3/api-docs`。用现有注解或共用自定义器声明适用的安全和响应信息。补齐账号管理三条操作的成功响应及账号 PUT 的 400、404、409，保留会话角色、CSRF 请求头和 `Result` 错误格式。Auth DTO 保持独立。
3. 扩展现有 `M1IntegrationTest.migrationAndGeneratedDocumentationAreReady()`。从打包的发布文件读取预期契约，与实际 `/v3/api-docs` 双向比较完整路径和 HTTP 方法（应用 `servers` 前缀及健康检查覆盖规则），并核对 operationId、JSON 请求字段与类型、分页、角色、Cookie/CSRF、关键响应字段和错误状态。解析 `$ref` 与 `allOf` 后比较 D4 语义；保留两独立会话的真实 HTTP 冲突测试以验证状态和错误码行为。该回归检查应在后端 CI 中执行。
4. 交付证据应包含打包后的契约资源可读、Swagger UI 默认指向正确资源、生成文档与发布契约一致，以及隔离测试库上的 HTTP 回归结果。自助注册和整日草稿等后续功能留在提案。

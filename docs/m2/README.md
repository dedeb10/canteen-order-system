# M2 总体架构设计 · 预约下单与智能备餐调度

**状态为待项目负责人批准。** 本提交交付设计、接口与验收标准。批准前不启用新接口、不迁移数据库、不安排正式实施。批准后，前后端以本提交的 [M2 Release Contract](../api/openapi-m2-release.json) 为唯一机器可读依据。若有歧义，先由 GPT 修订契约并重新确认提交，禁止两端各自解释。

M2 要回答学生的两个问题。现在选择这个窗口，整单能否按时做完？若提交成功，系统能否在预留期内保住菜品份数、取餐容量和工位制作时间？试算只给出当前计划下的可行性，成功提交才建立承诺。

## 阅读顺序

| 设计与实施 | 用途 |
| --- | --- |
| [业务状态转换图](state-machines.md) | 订单、批次、占用及时间边界 |
| [调度算法](scheduling.md) | 固定输入、稳定顺序、伪代码、算例、复杂度 |
| [并发事务](transactions.md) | 锁序、幂等、回滚、超时清理和竞争证明 |
| [字段字典](data-dictionary.md) | V4 候选表、逻辑与物理字段、约束、索引和对账 |
| [验收矩阵](acceptance.md) | 共用数据、故障注入、真实 HTTP 与放行门槛 |
| [契约检查工具](verify_contract.py) | 在仓库根目录执行 `uv run --no-project docs/m2/verify_contract.py`，复核冻结范围、引用、正反例和两份任务书中的摘要 |
| [Codex 后端任务](backend-task.md) · [Antigravity 前端任务](frontend-task.md) | 分工、依赖和交付证据 |

## 冻结输入与版本关系

- 共同代码基线为 [main 3655c31](https://github.com/dedeb10/canteen-order-system/commit/3655c31a6e9e4e1887291d253fd1c18c31ecd74e)。[后端 PR #3](https://github.com/dedeb10/canteen-order-system/pull/3) 合入 `2835009`，[前端 PR #4](https://github.com/dedeb10/canteen-order-system/pull/4) 将 `93f96e6` 合入 `3655c31`。冻结树与前端候选树一致，`server/`、`db/` 与后端候选 `7104d9c` 一致。
- 已核对会话中的《M1 前端合并前最终独立审计》及两个合并记录。历史基线为 Maven 22 项、Vitest 59 项、26 条业务操作实际联调、Flyway V1–V3。M1 的菜单冲突曾用隔离库设定 occupied，本期增加真实预约驱动的占用检查。这里没有把历史结果当作 M2 通过证据。
- 依据 [开发方案](../dev_plan.md)、同名课程开发方案原件及 [技术规范](../tech_spec.md)。[v0.2.0](../api/openapi-v0.2.0.json) 保留历史接口意图。冻结主树没有 M1 Release JSON，实际发布输入是 [固定提交 6fc60af 的 M1 契约](https://github.com/dedeb10/canteen-order-system/blob/6fc60af29a4b1d5edb069eb3e502f843b3df3a3b/docs/api/openapi-m1-release.json)，其 SHA-256 与 `server/pom.xml` 一致。完整 v0.3.0 提案不作为发布源。
- M2 采用 OpenAPI 3.0.3，`info.version=0.4.0-m2`。沿用 `/api/v1` 和单独的 `/api/health`。逐对象保留 M1 的全部 21 条路径、27 个操作、组件及默认安全定义，增加 9 条路径、12 个操作，共 **30 条路径、39 个操作**。新增字段相对历史草案变化，不改 M1 客户端的请求格式。

## 架构与职责

```mermaid
flowchart LR
  A["学生购物车与确认页"] --> H["既有 Axios 客户端"]
  B["管理端时段与班次"] --> H
  H --> S["Session 校验、CSRF、角色与档口范围"]
  S --> R["试算与本人查询"]
  S --> W["下单、取消、排班与最小开工命令"]
  R --> P["同一个确定性排程器"]
  W --> P
  R --> Q["MyBatis 只读快照"]
  W --> T["事务服务与档口日锁"]
  E["到期扫描"] --> T
  Q --> D[("MySQL 8.0.34")]
  T --> D
```

维持单个 Spring Boot 3.5.16 应用、JDK 21、MyBatis 与 Spring Session JDBC。Controller 解析严格 JSON、路径、请求头和会话身份。Service 划定事务，Mapper 完成归属检查、锁定、条件更新与受影响行数检查。排程器只接收有序快照与同一服务器时刻，输出拟新增的批次与分配或首个失败原因，不依赖 HTTP 和数据库。Vue 3 继续使用原路由、Pinia、Vant、Element Plus 和 `Result<T>`。不新增独立调度服务、消息队列或分布式锁。

| 边界 | 决定 |
| --- | --- |
| M1 目录 | 复用 `dish_variant.station_id/max_batch_qty/batch_minutes/enabled`。保留原名与单位。取消不会重新开售。既有规格停用只阻止新预约，历史用成交与工艺快照。 |
| 三个容量 | 菜单按规格每日计份，时段按整单总份数计，工位以班次内不可重叠的完整批次计时。均成立才能提交。 |
| 学生侧 | 单档口、单日、同菜单 ID 一条。本人试算、下单、列表、详情与取消。换菜换时段先取消，原名额不保证恢复。 |
| 管理侧 | ADMIN 与授权 STAFF 维护时段及工位班次。保留一个最小开工 POST，用真实权限和事务验证待支付拦截与开工竞争。无需看板查询。 |
| 跨阶段 | M2 正常订单只会待支付、主动取消或超时取消。待备餐由隔离测试夹具准备。生产没有模拟到账、强制改状态或假付款通道。M3 才接收款、回调、对账、退款，M4 才接完整 KDS、备好、取餐与核销。注册、整日草稿发布、报表也不在本提交。 |

## 新增操作清单

下表省略业务前缀。所有操作要求同会话 HttpOnly `JSESSIONID`。POST 与 PUT 包括只读试算均需 `X-CSRF-Token`，登录后重新领取。仅标记“键”的操作必须有 `Idempotency-Key`。档口管理路径前缀 `S` 表示 `/staff/stalls/{stallId}`。

| 方法与路径 | operationId | 请求 → 成功 data | 作用域 |
| --- | --- | --- | --- |
| POST /student/slot-offers | slotOffers | Cart → SlotOffer[] | STUDENT |
| POST /student/orders | createOrder | CreateOrder → Order | STUDENT，键 |
| GET /student/orders | myOrders | page、pageSize、state 可选 → OrderPage | 本人 |
| GET /student/orders/{orderId} | getMyOrder | 路径 ID → Order | 本人 |
| POST /student/orders/{orderId}/cancel | cancelMyOrder | VersionCommand → Order | 本人，键 |
| GET S/slots | listManagedSlots | serviceDate → Slot[] | 授权档口 |
| POST S/slots | createSlots | SlotCreate → Slot | 授权档口 |
| PUT S/slots/{resourceId} | updateSlots | SlotUpdate → Slot | 授权档口 |
| GET S/shifts | listManagedShifts | serviceDate → Shift[] | 授权档口 |
| POST S/shifts | createShifts | ShiftCreate → Shift | 授权档口 |
| PUT S/shifts/{resourceId} | updateShifts | ShiftUpdate → Shift | 授权档口 |
| POST S/batches/{batchId}/start | startBatch | VersionCommand → StartedBatch | 授权档口，键 |

**购物车与确认。** 试算带 `stallId、serviceDate、items`，下单带 `stallId、slotId、expectedSlotStartAt、expectedSlotEndAt、items`。两者明细均为 `menuItemId、quantity、expectedUnitPriceFen`。用户选择时保存起止，避免首单成交前管理员改时却仍按原 ID 预约。时段的 `version` 用于管理 PUT，普通占用也会使它递增。学生提交起止和价格、锁内重算剩余份数，可避免仅因别人买了一份便拒绝仍可行的请求。日期由当前时段确定，起止变更须重选。

**统一边界。** 新 JSON 请求体拒绝未知字段、数值型 ID、用字符串代替整数、非整数、null 及非法日期。正 BIGINT ID 用规范十进制字符串，禁前导零。ID 比较按数值。金额使用整数分，服务端检查乘加溢出和前端安全整数上限。配额与数量按 INT。业务日为上海日期，窗口与班次精确到分钟，事件带 `+08:00`。错误取 `HTTP + data.reason`，不用提示文案判分支。全部成功为 HTTP 200、`code=1`。失败 `code=0`，详见 JSON 各操作的响应和样例。

| 判定顺序与错误 | 调用方动作 |
| --- | --- |
| 会话或权限不符，401 LOGIN_REQUIRED、403 SCOPE_DENIED | 先执行 M1 过滤链，写请求缺 CSRF 也可先得到 403。本人订单越权与不存在均为 404 NOT_FOUND。 |
| 参数错误，400 INVALID_INPUT | 拒绝空车、重复菜单 ID、跨档或跨日混单、坏版本、非法时间与份数。班次引用的工位无效或已停用时拒绝创建。路径资源不存在、学生查不到指定食堂或档口、时段不属于所选档口均返回 404。 |
| 成功命令重放或 409 KEY_REUSED | 同键同载荷回放原成功响应。换载荷拒绝，结果未知不得换键重发。 |
| 下单时 409 SLOT_CHANGED | 所选起止变化，重新试算并让学生重新选择。 |
| 409 MENU_UNAVAILABLE、PRICE_CHANGED、MENU_SHORTAGE | 按此优先级检查全车，同类按菜单 ID 取首项。停售或规格停用、变价、缺货分别处理。保留购物车，展示变价前后或剩余份数。 |
| 时段不可约、容量不足、工位不可行 | 试算对未来启用时段返回 200，按 `canBook` 和 `reasonCode` 呈现。下单依次检查 `SLOT_UNAVAILABLE、SLOT_FULL、NO_PLAN`，返回 409 和 `alternativeSlotIds`，含空数组情形。 |
| 409 VERSION_CONFLICT、STATE_CHANGED、BATCH_HAS_HELD | 使旧操作失效、刷新并重新确认。开工批次存在预留时等确认或到期。 |
| 503 RESOURCE_BUSY | 服务端已回滚。幂等命令原键重试，普通维护先查状态。 |

## 提请审批的产品取舍

1. 预留上限采用 300 秒，最迟到最早计划开工前 1 秒。预留不足时会给出其他可行时段。该间隔用于限定顺序，不能当成清理任务一定能及时完成的保证。
2. 排程按固定顺序稳定插入，不移动已承诺计划，也不保证找到所有理论可行解。管理时段即使停用也保留窗口边界，避免恢复时与其他窗口重叠。
3. 开工命令沿用历史路径。只实现预留拦截与首次开工状态转换，测试夹具没有任何生产入口。M3 上线前须将支付确认和已收款取消接入同一锁序和资金处理流程。
4. GPT 独占契约与设计。实施方只能提交差异说明、正反例及兼容性影响。批准标记以项目负责人确认的完整 Git 提交为准，不追踪文档分支浮动 HEAD。

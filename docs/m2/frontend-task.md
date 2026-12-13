# Antigravity 前端执行任务书 · M2

**等待负责人批准本次契约提交。** 批准后在 `canteen-frontend` 从冻结提交 `3655c31a6e9e4e1887291d253fd1c18c31ecd74e` 开始独立 `feature/frontend-M2`。先核对工作区与远程，禁止直接在 main 上开发。只改 `web/` 及其测试。不能修改 `server/`、`db/`、文档或契约，不自行合并。

唯一接口依据为批准 SHA 下的 [openapi-m2-release.json](../api/openapi-m2-release.json)，`0.4.0-m2`，Git blob SHA-256 为 `17c5b037bfabe24bb9ade66cc1c3e6c3bf532e8a2f6f869f0471c94fd0288cd1`。不从浮动分支猜字段。对照 [操作清单](README.md)、[状态机](state-machines.md)、[并发规则](transactions.md) 与 [验收矩阵](acceptance.md)。

## F1 · 清除预约流程中的演示依赖

| 现有入口 | 必须处理 |
| --- | --- |
| `web/src/api/client.ts` 的 `createApiBundle` | 学生试算、创建、列表、详情、取消以及管理时段与班次六个操作全部走真实主客户端。现有班次只有 list/create，补 update。保留显式测试 Mock，不能因 `VITE_MOCK_UNIMPLEMENTED` 的默认值把已交付调用转回 futureClient。 |
| `src/api/http.ts`、`src/types/api.ts` | 沿用 withCredentials、CSRF 登录轮换和统一异常。两条错误解包路径都要保留 menuItemId、expectedUnitPriceFen、currentUnitPriceFen、availableQty、alternativeSlotIds。新增 M2 枚举和条件字段。 |
| `src/stores/cart.ts`、`src/stores/session.ts` | 现有购物车只区分档口，补供餐日边界。会话身份与待确认命令隔离。登录成功恢复本次匿名加购意图，退出或换人不得泄露上一个账号的订单。 |
| `src/views/student/StudentCheckoutView.vue` | 移除真实路径的 `ensureDemoCartIfEmpty`、硬编码日期与支付弹层。空车返回选择菜单，不能自动补样例。有车时按购物车日期试算，禁止以旧菜单 ID 跨日提交。 |
| `src/views/student/StudentOrdersView.vue` | 使用真实分页、详情与取消。M2 Order 没有必填支付、退款、取餐或延误字段。拆开未来演示类型与正式 Order，不从演示数据补空。 |
| `src/views/admin/AdminPrepView.vue` | 现有 `Promise.all` 包含 `kitchenApi.getBoard`，必须拆出。真实排班只依赖可用管理请求，无看板时仍能维护时段、工位和班次。 |
| `src/mocks/contractMock.ts` | 同契约校验类型、必填、身份、版本、幂等键与冲突。显式按 menuItemId 判重，不能只靠数组元素全等。用固定用例驱动响应，不把 Mock 本地算力当作生产排程。 |

## F2 · 学生下单闭环

1. 复用 `/student/cart`、`/student/checkout`、`/student/orders`。匿名浏览与加购保留，试算及订单必须是 STUDENT。切档、切日有有效购物车时，先明确提示并等待确认。改数量、移除、切日期、重新核价后使旧选择失效。取消请求或用请求序列号丢弃迟到响应。
2. `Cart.items` 和 `CreateOrder.items` 均传字符串 menuItemId、正整数 quantity、整型分 expectedUnitPriceFen。试算只读但需 CSRF。展示每个可行和不可行窗口，区分满额、工位不可排与无时段。选择后冻结 slotId、原始 startAt/endAt 和所有明细，按契约映射为 expectedSlotStartAt / expectedSlotEndAt。不能根据本地时区重新拼接。
3. `PRICE_CHANGED` 保留车和旧价，展示旧价与服务端新价，学生主动确认才更新价格并重新试算。`MENU_SHORTAGE` 指明剩余份数，不自动减少。`MENU_UNAVAILABLE` 提示移除或换餐。时段停用、改时、满额与无计划均刷新试算，按最新可行时段展示替代，不自动下单。金额仅展示时转为元，禁止不安全整数或浮点回传。
4. 点击提交前冻结一次命令并生成键，双击保护和请求幂等都要做。超时、断网、响应丢失或 503 用原键原载荷恢复，支持刷新后同账号恢复。保存账号绑定的最少未决信息，不落 Cookie、密码和 CSRF。身份不符禁止重发。未决时不换键或清空购物车。收到明确成功只清除本次已提交快照，随后 GET 校正当前状态，防止回放旧响应造成误显示。
5. 展示档口、位置、窗口、成交明细、金额、预留截止与状态。明确本期无在线支付入口。以服务端 holdUntil 做倒计时，浏览器恢复前台及到期时刷新详情。到期后屏蔽旧取消操作，等待服务器结果，区分 USER 与 EXPIRED。不要用本机时间自行写状态。
6. 主动取消先说明会释放名额、改订无保证。提交所见订单版本和本次取消键。冲突使旧确认失效，即使刷新失败也不能将新版本配旧表单提交。仅显示本人数据。401、403 和登录退出延续 D2/D3。禁止把退出所用的 CSRF 有限重试泛化到建单。

## F3 · 档口产能维护

`/admin/prep` 继续只允许 ADMIN 或授权 STAFF。严格按档口、供餐日加载。切换时取消陈旧请求和旧弹窗。区分菜单剩余、时段余量和工位班次。展示 quota / occupied / remaining 与 enabled，班次显示工位和起止时间。整分钟上海时间、同日及不重叠做即时提示，最终由后端判断。

编辑弹窗冻结原始 ID、档口、日期和 version。更新不得提交工位或日期等不可变字段。版本冲突、改时受限、配额低于占用或班次截断计划均提示刷新并重新打开。禁止重用新版本自动提交旧意图。保留 M1 D4 三个账号写入口和 D5 菜单双冲突防护。无新增 KDS 操作界面，`startBatch` 只由后端真实 HTTP 验收，不把模拟看板 ID 发送给真实开工接口。

## F4 · 验收证据

- 保留 M1 59 项测试的断言意图，新增真实组件点击、乱序响应、连续重复提交、刷新后复用键、变价确认、跨日换车、到期、取消竞争、管理编辑冲突及刷新失败回归。断言实际 Axios URL、方法、请求头、正文、次数和错误后的数据，不能只改状态变量。
- `web/` 下运行 `npm.cmd test -- --reporter=verbose`、`npm.cmd run typecheck`、`npm.cmd run build`，记录通过、跳过和警告。先前大分块提示如仍存在，单独报告。
- 关闭两个 Mock 开关，用浏览器真实 Axios 经 Vite Proxy 与隔离 JAR/MySQL 验证 11 个前端操作。覆盖三种手机宽度、ADMIN 和 STAFF 范围、断网恢复与账号切换。提交脱敏网络证据和数据库关联结果。真实回归必查默认配置也不会把 M2 路由回演示适配器。
- 按 [验收矩阵](acceptance.md) 提交 F 组与参与的 A/B/C 组记录。字段或流程冲突先向 GPT 报告原请求与差异，不直接改契约、放松校验或在本地补造后端返回。

# M2 后端迁移与验收记录

适用分支为 `feature/backend-M2`，冻结基线为 `3655c31a6e9e4e1887291d253fd1c18c31ecd74e`。本记录覆盖后端自测。前端浏览器、实际 Axios 联调和 GPT 独立复核另行记录。

## 输入与复现

- [批准的 M2 契约](https://github.com/dedeb10/canteen-order-system/blob/ea9c4449608b059f040df387a35a8c8f15ed4e8e/docs/api/openapi-m2-release.json) 为 OpenAPI 3.0.3、`0.4.0-m2`。提交 `ea9c4449608b059f040df387a35a8c8f15ed4e8e`，Git blob SHA-256 为 `17c5b037bfabe24bb9ade66cc1c3e6c3bf532e8a2f6f869f0471c94fd0288cd1`。
- 按 [README](README.md) 配置独立测试库，在仓库根目录执行 `mvn -B -ntp -f server/pom.xml clean verify`。测试直接读取 `TEST_DB_URL`、`TEST_DB_USER`、`TEST_DB_PASSWORD`。使用 MySQL 8.0.34、UTC+08:00、JDK 21 和 Maven 3.9.4。各轮使用独立库，不与开发服务共享。
- A01–A02 使用固定提交取原始字节，校验后打包。错误 SHA-256 和不含发布文件的提交均在 `generate-resources` 被拒绝。JAR 内 JSON 与静态 HTTP 响应逐字节匹配。Swagger 配置默认选择 M2 Release。运行时 `/v3/api-docs` 仅规范化必填字段的集合顺序后比对全文，30 条路径、39 个操作，保留 M1 的 21 条路径、27 个操作和旧组件。
- 可复核的自动化证据在 `server/target/surefire-reports/`。候选 JAR 摘要、实际提交和单分支浅克隆构建日志随本次交付单独记录。

## Flyway 与数据结构（A03）

[V4 迁移](../db/migration/V4__m2_reservations_and_scheduling.sql) 复用 V2 工位和菜品规格、V3 账号版本。为菜单增加复合引用键，新增下列八张 InnoDB 表。实体 ID 采用 BIGINT，API 使用字符串。金额以 BIGINT 分存储。计划按上海整分钟表示，事件使用毫秒精度。

| 表 | 关键约束与用途 |
| --- | --- |
| `stall_day` | 档口和供餐日联合主键，所有窗口共享同一行锁 |
| `pickup_slot`、`station_shift` | 按档口日关联时段与工位班次，时间同日且递增。时段占用介于 0 和配额之间。版本初始为 0，修改校验原版本 |
| `orders`、`order_item` | 唯一订单号、本人分页与到期索引，同单菜单项唯一，保存成交价格、名称、规格和取餐地点 |
| `prep_batch`、`batch_item` | 工位班次、时段和规格归属约束，批次保留工艺快照。明细可拆批，分配按批次和明细唯一，以释放时间留存历史 |
| `command_record` | 账号、操作、大小写敏感的请求键联合唯一，保存请求摘要、结果 ID 和原始成功响应 |

空库 V1–V4 各执行一次。另一隔离库先运行 M1，备份并验证恢复，再由 V3 升级 V4。两次启动后账号、授权、食堂、档口、工位、菜品、规格和菜单快照一致，历史迁移无重复。实测非法外键、重复键、负占用、超额和无效区间均被数据库拒绝。另在异常 V3 副本中保留 3 份无订单来源的占用，`ck_m2_unexplained_occupancy` 在持久 DDL 前阻止升级，原值保留。

## HTTP 与权限（A04–A09、B06–B09）

下表省略 `/api/v1`，管理路径以 `/staff/stalls/{stallId}` 开头。候选 JAR 的 12 个新增操作都通过真实 HTTP 取得 200 并校验响应 Schema。错误与竞争另由隔离数据库及随机端口集成测试覆盖。写请求沿用 Session 与 CSRF。

| 操作 | 方法和路径 | 实测要点 |
| --- | --- | --- |
| listManagedSlots、createSlots、updateSlots | GET / POST `/slots`，PUT `/slots/{resourceId}` | 档口日过滤、停用、相邻窗口、重叠、已引用改时、缩容、旧版本 |
| listManagedShifts、createShifts、updateShifts | GET / POST `/shifts`，PUT `/shifts/{resourceId}` | 工位归属、跨工位并行、同工位重叠、原版本与截断计划 |
| slotOffers | POST `/student/slot-offers` | 只读试算，重复菜单、跨日、跨档、非法类型、空车、额外字段被拒绝 |
| createOrder | POST `/student/orders` | 重新核价和排程，变价、缺货、停售、窗口变化、无产能和推荐时段 |
| myOrders、getMyOrder | GET `/student/orders`、`/student/orders/{orderId}` | 仅本人，按创建时间和数字 ID 倒序，校验状态过滤、分页和历史成交快照 |
| cancelMyOrder | POST `/student/orders/{orderId}/cancel` | 本人原版本、重复取消回放、已开工拒绝、释放本人分配 |
| startBatch | POST `/batches/{batchId}/start` | 批次归属、版本、待支付阻断、首次开工时间及重复开工 |

匿名持有效 CSRF 试算为 401。无 CSRF、角色错误、STAFF 无路径档口授权为 403。按 A05，其他学生的订单对当前学生不可见，详情与取消均为 404，授权路径下错属批次也为 404。已确认状态只通过隔离库夹具准备。部署代码没有支付、确认到账、看板、备好或核销接口。

## 事务和排程

- 试算、管理查询与本人查询采用只读 REPEATABLE READ。写事务采用 READ COMMITTED，依次锁定所需的账号、命令、食堂、档口、档口日及业务行。首次写入先按联合主键建日行，再取排他锁。M1 菜单创建仍先锁档口，菜单 PUT 在日锁后锁菜单并校验原版本。
- 试算与提交共用 [Planner](src/main/java/com/canteen/service/Planner.java)。每个候选独立扣减临时空档。先填同窗口同工艺的未开工批次，再从取餐起点向前按批量上限拆分。全日共享工位时间轴，单批不跨班次。整车可排才落库，预留截止取建单后 300 秒与最早开工前 1 秒中的较早值。
- 建单、取消和开工先校验权限，再校验幂等键和规范化请求摘要。重放原成功结果，改变载荷返回 `KEY_REUSED`。菜单、时段、订单、批次、分配、版本及回执同事务提交。主动取消与到期共用回补逻辑。只有无有效分配的批次才关闭。
- 后台每秒按截止时间和 ID 分页扫描，逐单独立事务回收。命令发现到期记录时先退出原事务，回收后重新取锁并重算。MySQL 1205、1213 整笔回滚后最多重试两次，耗尽返回 503 `RESOURCE_BUSY`。

## 测试证据

完整构建通过 237 项，失败、错误、跳过均为 0。其中 M0/M1 回归 22 项，排程纯函数 7 项，M2 HTTP 集成 11 项、并发 160 项、事务与恢复 37 项。重复轮次计入总数。

| 对应项 | 测试入口和结果 |
| --- | --- |
| B01–B05、C09 | `PlannerTest` 和 `M2IntegrationTest` 验证 2700 / 2400 分两单，炒饭 11:54–12:00 合批 2+2，汤 11:57–12:00 并行。另测合批后拆分、跨窗口冲突、缺班次整单失败、相邻班次、截止等号和大数量 |
| C01–C06、C14 | `M2ConcurrencyTest` 8 组各 20 轮。独立会话经屏障并发争最后份数、时段、工位或合批余量，均一笔成功、一笔冲突。同键重试只落一单。另测首日并发建行、改价、改班、停规格。`M2TransactionTest` 验证持有日锁时同日另一窗口等待，另一档口可提交 |
| C07–C08 | `M2TransactionTest` 分别在菜单占用、时段占用、批次写入、分配中途、回执写回和取消回补后注入故障。逐表比较前后快照，六处均完整回滚，原键可重试。部分取消保留他人计划，最后一份释放后原区间可复用 |
| C10–C12 | 两个回收器与主动取消竞争 20 轮，只回补一次。另验真实短预留、命令前清理及候选 JAR 重启补扫。混合批次返回 `BATCH_HAS_HELD`。取消与开工分别先获日锁，均为一次 200、一次 409 `VERSION_CONFLICT` |
| C13 | 真实 InnoDB 死锁选中一笔事务回滚，随后重试成功。另在扣减后注入 1213，观察先回滚再提交。分别验证 InnoDB 连续三次锁等待和 JDBC 先取消语句，两者均返回 HTTP 503，无占用或命令残留，连接池设置恢复，原键可重试 |

每项 M2 HTTP 集成测试结束后，在同一事务执行[六组对账 SQL](src/test/resources/m2-reconcile.sql)，检查菜单和时段占用、明细分配、批次容量与状态、工位区间冲突、未完成命令。验收要求每组返回零行。

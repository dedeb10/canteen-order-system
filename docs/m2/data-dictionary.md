# M2 数据库字段字典

这是 Flyway V4 的建模输入，尚未执行迁移。冻结的 [V2](../../db/migration/V2__m1_accounts_catalog_and_sessions.sql) 与 [V3](../../db/migration/V3__m1_account_version.sql) 必须保留原校验值。沿用 MySQL 8.0.34、InnoDB、utf8mb4。时间会话统一 `+08:00`，与现有 JDBC 和 Jackson Asia/Shanghai 一致。数据库列名小写下划线，HTTP 用 [M2 JSON](../api/openapi-m2-release.json) 的小驼峰。

## 1. 既有表与类型

| 既有字段 | M2 含义 |
| --- | --- |
| account.id / role / enabled / session_revision / version，staff_stall | 身份、授权、会话失效、账号编辑版本沿用 M1。订单的 student_id 来自服务端身份。历史订单即使账号改权也不得级联删除。 |
| canteen.enabled，stall.canteen_id / enabled / name / pickup_location | 新单校验开放状态。下单快照保留档口名称与取餐位置。停用后历史订单查询、取消和回收不受阻。 |
| station.id / stall_id / enabled | 单工位一条时间轴。停用阻止新排产，已有承诺继续履行。 |
| dish_variant.id / stall_id / dish_id / station_id / label / enabled | 制作规格是既有实体。保留 `(stall_id,id)` 唯一键和工位外键。 |
| dish_variant.max_batch_qty / batch_minutes | 需求中的 `batch_size / duration_min`，对应 `maxBatchQty / batchMinutes`，两者为正 INT。不要再建同义列。 |
| menu_item.stall_id / service_date / variant_id | 每日每档每规格唯一。补充 `UNIQUE(stall_id,service_date,id)` 供明细复合外键，保留原唯一键。菜单单价列为 `unit_price_fen`。 |
| menu_item.quota / occupied / on_sale / version | 份数满足 `0 ≤ occupied ≤ quota`。成功占用或释放按菜单项各推进一次版本。禁用与停售不回写历史。 |

下列各表除明确注明可空外全部 `NOT NULL`。`id` 为正有符号 BIGINT AUTO_INCREMENT 主键，`*_id` 同型，API 传字符串。`version` 为 BIGINT DEFAULT 0 并检查非负。日期 DATE，起止与排程时间 DATETIME(0)，必须严格同日、整分钟。事件 DATETIME(3)，取同一数据库时钟。份数 INT、金额 BIGINT。布尔仅 0/1。状态与键用 ASCII 区分大小写，状态用 VARCHAR + CHECK。所有外键默认 RESTRICT，不级联删除历史。下文 PK、UK、IX、FK 分别表示主键、唯一键、普通索引和外键。

## 2. 档口日与产能

| 表 | 列及类型 | 约束与用途 |
| --- | --- | --- |
| stall_day | stall_id BIGINT，service_date DATE | PK(stall_id,service_date)，FK stall_id → stall.id。只作稳定锁行，按需创建，不保存另一套计数或日发布状态。 |
| pickup_slot | id，stall_id，service_date，start_at，end_at | UK(stall_id,service_date,id)，FK(stall_id,service_date) → stall_day，IX(stall_id,service_date,start_at,id)。 |
| pickup_slot | quota INT，occupied INT DEFAULT 0，enabled BOOLEAN，version | quota ≥ 1，0 ≤ occupied ≤ quota。`remaining` 读时计算为差值。停用保留记录。 |
| station_shift | id，stall_id，service_date，station_id，start_at，end_at，version | FK 档口日，FK(stall_id,station_id) → station(stall_id,id)，UK(stall_id,service_date,station_id,id)，IX(stall_id,service_date,station_id,start_at,id)。 |

两种区间表都检查 `DATE(start_at)=DATE(end_at)=service_date`（实际 SQL 分两项比较）、`SECOND(start_at)=SECOND(end_at)=0` 及 `start_at < end_at`。接口层先拒绝非法精度，防止数据库舍入。锁内排除自身后检查 `start_at < :newEnd AND end_at > :newStart`。相同起点唯一约束不能替代区间检查。班次按同一工位过滤。shift PUT 不接收工位和日期，slot PUT 不接收日期与占用量。时段曾被任意订单或批次引用即不可改时，班次必须仍覆盖本班次所有非 CLOSED 批次。

## 3. 订单与明细

| 表 | 列及类型 | 约束与用途 |
| --- | --- | --- |
| orders | id，order_no VARCHAR(40) ASCII，student_id，stall_id，service_date，slot_id | UK(order_no)，FK student_id → account.id，FK(stall_id,service_date,slot_id) → pickup_slot(stall_id,service_date,id)。编号由服务端生成，禁止用编号代替本人过滤。 |
| orders | stall_name_snapshot VARCHAR(150)，pickup_location_snapshot VARCHAR(255) | 映射 `stallName / pickupLocation`。slot 起止由不可改时的时段引用读取，容量与版本取响应时快照。 |
| orders | state VARCHAR(24)，total_fen BIGINT，version | PENDING_PAYMENT、PENDING_PREP、PREPARING、CANCELLED。金额为非负成交快照，等于所有明细单价乘份数之和。 |
| orders | created_at，hold_until，started_at 可空，cancelled_at 可空，cancel_reason VARCHAR(12) 可空 | hold_until > created_at 且至多相差 300 秒。仅 PREPARING 有首次开工时间。仅 CANCELLED 同时有取消时间和 USER 或 EXPIRED 原因。 |
| order_item | id，order_id，stall_id，service_date，menu_item_id，variant_id | UK(order_id,menu_item_id)。FK(stall_id,service_date,order_id) → orders(stall_id,service_date,id)，FK(stall_id,service_date,menu_item_id) → menu_item(stall_id,service_date,id)，FK(stall_id,variant_id) → dish_variant(stall_id,id)。 |
| order_item | name_snapshot VARCHAR(150)，spec_snapshot VARCHAR(150)，unit_price_fen BIGINT，qty INT | 名称和口味映射 `name / specLabel`。qty > 0，价格非负。`lineAmountFen` 以成交价精确乘数量，不落冗余金额。 |

订单额外 UK(stall_id,service_date,id)，IX(student_id,created_at,id)，IX(student_id,state,created_at,id)，IX(state,hold_until,id) 用于到期扫描，IX(stall_id,service_date,state,hold_until,id) 用于日内检查。明细增加 IX(menu_item_id,order_id)。交叉验证明细的 variant_id 等于该行菜单不可变的 variant_id，不能由前端指定。取消保留订单与行。金额使用受检乘加，订单金额和价格均限制在 `0..9007199254740991` 分。超出 M2 表达范围拒绝建单，不能截断或反写 M1 单价。

## 4. 制作计划与多对多分配

| 表 | 列及类型 | 约束与用途 |
| --- | --- | --- |
| prep_batch | id，stall_id，service_date，slot_id，station_id，shift_id，variant_id | FK 同档同日时段，FK(stall_id,service_date,station_id,shift_id) → station_shift(stall_id,service_date,station_id,id)，FK(stall_id,variant_id) → dish_variant(stall_id,id)。 |
| prep_batch | capacity INT，batch_minutes INT，name_snapshot VARCHAR(150)，spec_snapshot VARCHAR(150) | 来自建批时规格上限、工时、菜名及标签。容量和工时均正，历史不被改配方覆盖。 |
| prep_batch | plan_start，plan_end，state VARCHAR(12)，version，started_at 可空，closed_at 可空 | PLANNED、STARTED、CLOSED。起止同日整分钟，差值精确等于 batch_minutes。实际开工才写 started_at，空批关闭写 closed_at。计划本身永不移动。 |
| batch_item | batch_id，order_item_id，qty INT，released_at DATETIME(3) 可空 | PK(batch_id,order_item_id)，分别 FK 至 prep_batch.id 和 order_item.id，IX(order_item_id,batch_id)。qty > 0。释放只设置原本为空的 released_at，不改 qty。 |

- 批次索引 IX(stall_id,service_date,station_id,plan_start,id)、IX(stall_id,service_date,slot_id,variant_id,state,plan_start,id)、IX(shift_id,state)。相同时间允许历史空批和新批并存，不对所有历史起点建立排他唯一键。
- 跨行不变量在日锁内校验。每条分配的档口、日期、规格与明细一致，时段与订单一致。每行所有历史分配之和等于行数量，取消后其有效分配为零。有效份数之和不能大于批量上限。批次须在引用班次内、结束不晚于取餐起点、同工位时间轴不重叠。有效与已释放以 released_at 唯一区分。
- 菜单、明细、批次引用的规格禁止物理删除。保留 `CatalogService.replaceVariants` 的软停用与引用冲突语义，引用约束阻止漏检。调整今后的制作工时只影响新计划，工艺不匹配的旧批不得追加。

## 5. command_record 幂等结果

| 列及类型 | 规则 |
| --- | --- |
| actor_id BIGINT，operation VARCHAR(32) ASCII，request_key VARCHAR(128) ASCII | 三列联合 PK，后两列 `ascii_bin`，FK actor_id → account.id。operation 为 createOrder、cancelMyOrder 或 startBatch 的 operationId。 |
| request_hash BINARY(32) | 规范请求 UTF-8 的 SHA-256，包含目标路径参数和客户端版本。 |
| result_id BIGINT 可空，response_json JSON 可空，created_at DATETIME(3) | 前两列只在事务内占键期间为空，成功提交前必须同时补齐。result_id 根据操作指向订单或批次，逻辑引用。只存本人成功响应，不存 Cookie、CSRF 或密码。 |

命令与业务同事务提交。M2 不清理已提交的成功键，不为失败占用永久键，不持久化单独的 PROCESSING 状态。回放前重新检查身份、角色及资源归属。版本和计数变动规则见 [状态图](state-machines.md)。

## 6. 迁移与对账

1. 从空库与含 M1 样本的 V3 库分别演练。先检查菜单现有占用来源。若发现无法关联 M2 订单的非零占用，停止上线核对，禁止自动清零或伪造分配。历史隔离测试曾手设占用，不能带入基线。
2. V4 依次补充菜单索引，创建 stall_day、pickup_slot、station_shift、orders、order_item、prep_batch、batch_item、command_record。既有菜单不要求预建日行。检查父子列有符号性、索引次序、外键与 CHECK 实际有效，重新启动不重跑。没有班次和时段时不生成虚构容量。
3. 先在隔离环境备份并验证恢复。迁移失败时停止发布，检查实际已完成的 DDL 和 Flyway 历史，按审核后的恢复或前向修复流程处理。上线已产生预约后，回退须先停新写并保留到期处理，不能直接把活动订单留给不认识预留的旧服务。
4. 每个竞争用例后在同一一致性快照执行下面的检查，期望均为零行，另校验所有有效订单的批次分配和两个版本计数。

```sql
SELECT m.id, m.occupied, COALESCE(x.qty,0) AS expected
FROM menu_item m LEFT JOIN (
  SELECT i.menu_item_id, SUM(i.qty) AS qty
  FROM order_item i JOIN orders o ON o.id=i.order_id
  WHERE o.state <> 'CANCELLED' GROUP BY i.menu_item_id
) x ON x.menu_item_id=m.id
WHERE m.occupied <> COALESCE(x.qty,0);

SELECT s.id, s.occupied, COALESCE(x.qty,0) AS expected
FROM pickup_slot s LEFT JOIN (
  SELECT o.slot_id, SUM(i.qty) AS qty
  FROM orders o JOIN order_item i ON i.order_id=o.id
  WHERE o.state <> 'CANCELLED' GROUP BY o.slot_id
) x ON x.slot_id=s.id
WHERE s.occupied <> COALESCE(x.qty,0);

SELECT i.id
FROM order_item i JOIN orders o ON o.id=i.order_id
LEFT JOIN batch_item a ON a.order_item_id=i.id
GROUP BY i.id,i.qty,o.state
HAVING COALESCE(SUM(a.qty),0) <> i.qty
    OR COALESCE(SUM(IF(a.released_at IS NULL,a.qty,0)),0)
       <> IF(o.state='CANCELLED',0,i.qty);

SELECT b.id
FROM prep_batch b LEFT JOIN batch_item a
  ON a.batch_id=b.id AND a.released_at IS NULL
GROUP BY b.id,b.capacity,b.state
HAVING COALESCE(SUM(a.qty),0) > b.capacity
    OR (b.state='CLOSED') <> (COALESCE(SUM(a.qty),0)=0);

SELECT a.id, b.id
FROM prep_batch a JOIN prep_batch b
  ON a.station_id=b.station_id AND a.service_date=b.service_date AND a.id<b.id
 AND a.plan_start<b.plan_end AND b.plan_start<a.plan_end
WHERE a.state<>'CLOSED' AND b.state<>'CLOSED';

SELECT actor_id, operation FROM command_record
WHERE result_id IS NULL OR response_json IS NULL;
```

空批等式为 M2 专用，M4 引入备齐关批时须区分关闭原因。所有测试只在隔离库运行。

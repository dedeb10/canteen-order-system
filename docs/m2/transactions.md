# 并发、幂等与事务设计

## 1. 串行范围与读语义

MySQL 8.0.34 InnoDB。一个排程写事务只服务一个 `(stall_id,service_date)`。日行把所有时段纳入同一临界区，防止两笔订单在“尚无批次”的相同空档各自插入。行锁只保护遵循协议的写路径。客户端基于陈旧快照的修改仍须校验 version 或明确的期望字段。权限检查也不能由锁代替。

| 入口 | 隔离与可见性 |
| --- | --- |
| `slotOffers`、本人列表、详情和管理查询 | `@Transactional(readOnly=true, isolation=REPEATABLE_READ)`，同一连接用普通查询读同一快照，禁止夹用当前读。一次采样 now，试算不创建日行、不触发回收、不占键。分页 count 和明细同快照。 |
| 新增写入口及到期任务 | 在最外层新事务指定 READ COMMITTED，不改全局默认。归属预读仅用于定位，日锁后重新查询。版本、数量和状态基于锁定读与条件更新。成功提交完成后才对外成功。 |
| M1 目录写入 | 保留既有工位、菜品和建菜单时的档口排他锁。菜单 PUT 原为单行锁，需遵守下述先档口、再日行、再菜单的次序。M1 权限、字段和错误协议保持不变。 |

默认 RR 的普通读取会复用已有快照，RC 的普通查询每次取新快照。锁定读可以拿到最新可用记录。精确命中唯一索引与范围扫描的锁范围不同。因此不能靠“查询无重叠记录”保障两个插入者互斥，也不能把等锁前的预读作为最终判据。[MySQL 隔离级别](https://dev.mysql.com/doc/refman/8.0/en/innodb-transaction-isolation-levels.html) · [锁定读](https://dev.mysql.com/doc/refman/8.0/en/innodb-locking-reads.html)

## 2. 全局锁序

每条写路径只拿需要的子集，不能反向补锁。跨行按**数值主键升序**，复合键按各列升序。先收集 ID，逐键精确锁或用经 EXPLAIN 证明按键扫描的查询。仅在结果末尾写 ORDER BY 不保证取锁次序。避免跨表 JOIN 一次锁住未控制顺序的多张表。

1. **操作者。** 先走 M1 Security 与 CSRF。事务中对当前账号按 ID 取 `FOR SHARE`，核对 enabled、角色和 session_revision，必要时核对档口授权。AccountService 改权先锁账号，故授权不会在本次写事务内被并发撤销。任务没有用户主体，只能执行到期命令。
2. **幂等记录。** 三个键控命令先在 command_record 占位或读取原结果。只对相同主体与操作的相同键排队。本人和档口范围必须在返回任何缓存结果前核实，非本人按 404 处理。已成功结果路径不再拿资源锁。
3. **目录父行。** 预读只定位档口、食堂和不可变的日期。按食堂、档口顺序取 `FOR SHARE`。其他档口可同时持有相同食堂的共享锁。目录改配用 `FOR UPDATE` 直接取得所需排他锁，不能先共享再升级。以 M1 `CatalogMapper.lockStall` 为档口级配置写屏障。菜单创建先锁档口再锁日行。影响全档的工位和规格变更只持档口排他锁，不逐日反查锁定。停用只停止新承诺，原单仍可处理。
4. **日行。** 对 slots、shifts、菜单单项写入、预约、取消、到期和开工执行同一日锁过程。无行时先插入，主键冲突走无副作用更新，再按完整联合主键取 `FOR UPDATE`。首次并发也能串行。不能对缺失行只发 SELECT。若目标不存在则回滚临时写入。
5. **已有业务行。** 日锁后重新查询目标、归属、有效分配及全日工位时间轴。按 `orders → menu_item → pickup_slot → station_shift → prep_batch → order_item → batch_item` 锁定本次涉及行。同日写入已互斥，查询全日其他时段仅作建议时可在日锁内普通读取。开工先预读批次关联订单 ID，再按上述顺序取锁并复核关联集合。不得先锁批次再等订单。
6. **变更及结果。** 预检后才写入新行和分配。所有有关联的既有行均已取锁，外键父行须先于子行存在。更新占用、版本与命令结果，受影响行数或分配守恒不符即抛异常，整个事务回滚。禁止事务里远程调用、长轮询、等待用户或启动异步写入。

```sql
INSERT INTO stall_day(stall_id, service_date)
VALUES (:stall, :day)
ON DUPLICATE KEY UPDATE service_date = stall_day.service_date;

SELECT stall_id FROM stall_day
WHERE stall_id = :stall AND service_date = :day FOR UPDATE;
```

这里使用唯一主键碰撞时的排他锁，不能用忽略所有错误的 INSERT IGNORE。父表外键和唯一性检查也可能加锁。[MySQL 不同语句的锁](https://dev.mysql.com/doc/refman/8.0/en/innodb-locks-set.html)

## 3. 命令幂等

- 作用域 `(actor_id,operationId,Idempotency-Key)`。键为 1–128 个契约允许的 ASCII 字符，大小写敏感。建单、取消、开工分别独立。匿名、无权限、格式错误先拒绝。试算和查询不写键。普通班次和时段创建靠区间互斥防重复，响应未知先查列表。
- 摘要对严格解析后的类型化值计算。按下列固定字段顺序、无多余空白的 JSON 数组，编码 UTF-8 后做 SHA-256。ID 规范字符串，整数十进制，时间为契约规定的上海整分钟文本，items 先拒绝重复再按数值 menuItemId 排序。Cookie、CSRF、当前价格和服务端时间不参与摘要。
  - 下单 `["createOrder",stallId,slotId,expectedSlotStartAt,expectedSlotEndAt,[[menuItemId,quantity,expectedUnitPriceFen],…]]`。
  - 取消 `["cancelMyOrder",orderId,version]`。
  - 开工 `["startBatch",stallId,batchId,version]`。
- 同事务执行占位 INSERT，重复主键只做原值更新，不能覆盖旧 hash 或结果。随后按主键 `FOR UPDATE` 读取。首次事务未提交时，第二次请求等待其提交或回滚。不得依赖 JDBC 的 affectedRows 判断是否首次。已有 hash 不同返回 409 KEY_REUSED。相同且有结果则直接回放原 HTTP 200 响应，包括原 ID、version 和 holdUntil，**先回放，后谈版本**。相同且结果为空只可能是本事务新插入，发现已提交空记录视为一致性故障。
- 新请求将成功 Result 的 JSON 和实体 ID 与业务行同事务写回。提交后响应丢失，重发原键只获得原响应。回放并不证明订单仍有效，界面重新 GET。失败全部回滚，未成功的请求不永久绑定键。用户改了数量、目标或确认新价格，先解决旧请求结果不确定性，再生成新动作键。两个不同键代表两次独立意图，不能声称自动去重。
- 草稿键只绑定当前账号、操作、路径参数和完整提交快照。浏览器刷新须可恢复尚未知结果的键。不得把登录凭据放入快照。账号切换时禁止用其他身份重试。

## 4. 写入与回滚

### 预约

1. 通过 slotId 在当前档口定位供餐日。先验证目标存在与归属，日锁后复查起止和预期窗口。若有改时，返回 SLOT_CHANGED 并重新选择。菜单必须属于该档口该日。对全车检查停售、逐项价格、份数与总额，再比较时段状态和容量，最后调用[排程器](scheduling.md)。冲突候选以同一原快照推荐。不得根据客户端余量、总价或试算结果直接入库。
2. 下单在锁齐后采样数据库 `CURRENT_TIMESTAMP(3)`，作为 `createdAt` 和排程输入。写订单、明细，逐项条件占用菜单、时段，写新批次和分配，对已有合批行校验版本和容量后推进版本。按临时序号对应真实 ID，不用自增 ID 连续性做推断。
3. 写回命令结果前重读数据库时刻。若预留已经没有正时长，整笔回滚，重新用新时刻试排或返回 NO_PLAN 和重新计算的替代结果。不得把过期计划作为新承诺。最终回包晚于截止时客户端以详情为准。
4. 新单、明细、占用、批次、分配、版本和成功响应同进同退。确认每次单行 CAS 影响 1 行。预期版本不符为 409 VERSION_CONFLICT，业务余量不足按契约精确返回。日锁下无合理解释的行数异常或负数属于内部故障，整笔回滚并报警，不能伪装成正常缺货。

```sql
UPDATE menu_item
SET occupied = occupied + :qty, version = version + 1
WHERE id = :id AND stall_id = :stall AND service_date = :day
  AND version = :lockedVersion AND on_sale = 1
  AND unit_price_fen = :expected AND quota - occupied >= :qty;

UPDATE pickup_slot
SET occupied = occupied + :totalQty, version = version + 1
WHERE id = :slot AND stall_id = :stall AND service_date = :day
  AND enabled = 1 AND version = :lockedVersion
  AND start_at = :expectedStart AND end_at = :expectedEnd
  AND quota - occupied >= :totalQty;
```

`:lockedVersion` 是新预约锁内读取值。管理 PUT、取消及开工则必须用客户端快照版本，SQL 带 ID、归属、期望版本以及适用的原状态。时段、菜单和班次编辑的版本冲突先于重叠或 quota 规则判断。旧请求不得刷新版本后自行提交。

### 取消与开工

- 取消按本人 ID 过滤，锁内校验订单版本、可取消状态和当前所有关联批次。订单条件更新成功才允许回补。每个菜单扣回原行数量，时段扣回总份数，要求 occupied ≥ 回补值，版本递增。不要求当前 on_sale 或 enabled 为真，不改这些字段。逐行设置尚未释放的分配时间，核对数量。重新汇总受影响的每个批次，有效分配份数为零才关批，仍有订单则保留原时间，均加一次版本。整个路径失败即回滚。
- 开工按档口和 batchId 过滤，核对版本、状态，重新聚合仍有效的 heldQty、paidQty。只要有待支付份数即报 BATCH_HAS_HELD。空批不能开工。有已确认份数且无预留才把批次由 PLANNED 改为 STARTED，逐一按版本更新仍为 PENDING_PREP 的订单。所有时间用同一时刻。已 PREPARING 的订单不重复推进。不写扣减。
- 先取消改变了批次版本，先开工改变了订单版本。两边读到同一组原始快照时只会有一个成功，[状态图](state-machines.md) 给出两个终局。重复取消与定时任务竞争也只能完成一次释放。

### 截止与回收

采用后台扫描加命令前检查。正常每秒按 `(state,hold_until,id)` 非锁定分页取最早到期的 100 个 ID，满页继续，逐单独立短事务按同一顺序锁定。多个实例可看到相同候选。只有仍为 PENDING_PAYMENT 且 `hold_until <= dbNow` 的记录可按原状态和版本改为 CANCELLED / EXPIRED 并调用共用释放逻辑。已变更则跳过。失败回滚、记录并稍后重试，禁止一个坏单阻断整页。记录最老过期延迟、回收失败与积压量。

下单、开工和取消在日锁内、业务写入前检查该日到期预留。若有到期项，退出并回滚当前尝试（包括空键），释放日锁后按上述回收事务处理到期 ID，再以原键重新进锁、重读、重新定时。不得持锁调用另一个连接去争同一日锁。取消的目标已超时，先回收，原请求再次读取后按旧版本冲突或已取消处理。开工受影响的批次须按最新版本重新确认。单次请求至多两轮主动回收，仍无法清完则返回 503 RESOURCE_BUSY，交给后台继续。独立回收提交不归入失败预约的扣减。后台暂停时，GET 可短暂看到待清理占用，写路径仍不能越过截止开工或续期。

## 5. 死锁、超时与保证

- 风险集中在跨时段反向拿批次、相反顺序的购物车、M1 改工艺与建单、主键首次插入、外键检查以及到期任务持订单锁再请求日锁。固定锁序、精确索引、短事务为主要控制手段。不同档口共享食堂读锁且使用不同日行，可并行。相同档口不同日允许并行，目录排他变更可能使双方等待。
- InnoDB 检测到死锁会回滚整个事务，锁等待超时默认可能只回滚当前语句。服务层对两者都显式让异常越过事务代理，确保整笔回滚之后才重试。[MySQL 错误处理](https://dev.mysql.com/doc/refman/8.0/en/innodb-error-handling.html)
- 建议事务外协调器调用独立 Bean 或 TransactionTemplate。1213 / 1205 仅在确认整笔回滚后，新事务最多重试两次，随机退避 20–50 ms、50–150 ms。各尝试重取账号、日锁、时刻和计划，键与载荷保持不变。给连接设置可恢复的锁等待上限，建议 2 秒。整个 HTTP 请求预算 8 秒以内，含主动回收，避免叠加重试超出 Axios 10 秒。耗尽返回 503。禁止在同一个已失败事务里继续写。400、语义 409 不自动重试。提交结果未知时先按原键恢复，不把通信失败解释为已回滚。
- 最后一份和同工位最后一个区间的两个竞争者必须争同一日行。先提交后，后者在锁内必然看到更新后的 occupied、计划和分配，最多一笔获得该资源。不同窗口也共享这个证明。若先行事务回滚，未提交的预留和键同时消失。此保证依赖所有写入口遵守同一协议，验收需检查旁路。

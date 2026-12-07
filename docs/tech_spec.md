# 项目编码规范与技术栈分析

高校食堂预订取餐与备餐调度系统　｜　参考工程 `sky-take-out`

建议沿用现有 Controller、Service、Mapper 分层、普通 MyBatis 和订单事务写法。旧项目按外卖地址履约，新项目按档口和预约时间交餐。订单能否进入后厨、由谁核销，都需要新的业务约束。

## 1　工程结构与依赖版本

参考目录包含 140 个 Java 文件、4 个 Maven POM、11 个 Mapper XML 和 2 个 YAML。根包为 `com.sky`。三个 Maven 模块共同构成一个服务，`sky-server` 引用另外两个模块。

| 模块或能力 | 源码实际采用的方案 | 新项目采用方案 |
| --- | --- | --- |
| `sky-common` | 按 `result`、`exception`、`constant`、`context`、`properties`、`utils` 等包组织共享类型和工具。 | 沿用职责分包，精简为单体内部模块或清晰包结构。 |
| `sky-pojo` | `entity` 对应持久化对象，`dto` 接收请求，`vo` 返回视图对象。常用 Lombok `@Data`、`@Builder`。 | 保持 Entity / DTO / VO 分工，统一整型“分”与字符串 ID 序列化约定。 |
| `sky-server` | `controller` 按 `admin`、`user`、`notify` 分包，另设 `service/impl`、`mapper`、`config`、`interceptor`、`handler`、`task`。 | 沿用分层；鉴权改由 Spring Security（服务端 Session + CSRF）承接，回调单独放行并绕过统一 JSON 异常包装。 |
| Web 与编译 | Spring Boot 2.7.3、Spring MVC；`server` 编译插件显式指定 source/target 9。 | **升级为 JDK 21 + Spring Boot 3.4.x / 3.5.x**（稳妥兼容支付 SDK 与周边组件，避免 Spring Boot 4.x / Jackson 3 破坏性变更）。 |
| 数据库访问 | MySQL JDBC、MyBatis starter 2.2.0、PageHelper starter 1.3.0、Druid 1.2.1。 | **MySQL 8.0 + MyBatis Spring Boot Starter 3.0.x + HikariCP（Boot 默认连接池）**；不引入 Druid 与旧版 PageHelper 冲突依赖，分页用 SQL `LIMIT`/`OFFSET` 或显式 `count + list`。 |
| 接口与辅助依赖 | Knife4j 3.0.2、JJWT 0.9.1、Lombok 1.18.20、Fastjson 1.2.76、AspectJ 1.9.4。HTTP 响应走 Jackson。 | **SpringDoc OpenAPI 2.x**（Swagger UI）与 Jackson；不使用 JJWT（改用服务端 Session）及 Fastjson。 |

源码定位：`pom.xml` 6–32、`pom.xml` 14–52、89–139、`pom.xml` 17–25。

其他旧声明包括 POI 3.16、阿里云 OSS 3.10.2、微信支付 SDK 0.4.8、HttpClient 4.5.13、JAXB 2.3.1 和 commons-lang 2.6；POJO 单独声明 Jackson Databind 2.9.2。新项目统一由 Spring Boot 3.4.x/3.5.x BOM 管理 Jackson 与 HTTP 客户端版本，微信支付（H5）与支付宝（手机网站支付）引入各自官方当前维护的 Java SDK。

## 2　沿一笔订单核对代码和接口

旧入口为 `POST /user/order/submit`。`OrdersController` 接收 `OrdersSubmitDTO`，调用 `OrdersService.submit`；`OrdersServiceImpl` 在同一事务内校验地址、用户和购物车，写入主单、批量写明细、清理该用户购物车，最后返回 `OrderSubmitVO`。

源码定位：`OrdersController.java` 21–33、`OrdersServiceImpl.java` 71–128、`OrderDetailMapper.xml` 5–10。

| 约定 | 旧项目的具体写法 | 新项目必须遵循的规范 |
| --- | --- | --- |
| Java 命名 | 类名用大驼峰，字段和方法用小驼峰。请求、查询和响应按职责命名，如 `DishDTO`、`OrdersPageQueryDTO`、`DishVO`。 | 保持 DTO、VO 与 Entity 分工；同一业务概念统一单复数，避免同时出现 `Order` 和 `Orders` 两种前缀。 |
| SQL、ID 与金额 | 表和列用小写下划线，如 `order_detail.order_id`；Java 用 `orderId`。简单查询用注解，动态筛选、批量写入用 XML；金额用 `BigDecimal`。 | 保留 MyBatis 写法，主单写入回填 `id`，API 将 `BIGINT` 主键序列化为字符串。**全链路金额统一使用整型“分”（DB `BIGINT`、Java `Long`/`Integer`、API `integer`），禁止混用 `BigDecimal` 或浮点，仅前端展示层换算为元。** |
| 接口响应 | `Result<T>` 含 `code`、`msg`、`data`，成功为 1，`error` 工厂返回 0。分页对象包含 `total`、`records`。 | 三端共用响应解析；业务失败附带结构化 `data.reason` 枚举及对应 HTTP 400/401/403/404/409。**支付/退款渠道回调不得使用 `Result<T>` 包装，验签失败或异常严禁返回 HTTP 200。** |
| 时间与文档 | 全局日期 `yyyy-MM-dd`，日期时间到分钟，时间 `HH:mm:ss`。Swagger 2 Docket 扫描 `com.sky.controller`。 | 升级为 SpringDoc OpenAPI 2.x。业务时区固定 `Asia/Shanghai`，事件时间采用带偏移的 ISO-8601（至少精确到秒），供餐日用 `yyyy-MM-dd`。 |
| 异常与审计 | 业务异常继承 `BaseException`，由 `@RestControllerAdvice` 统一映射；另有 SQL 约束异常分支。`@AutoFill` 配合切面填写审计字段。 | 保留集中异常处理与审计字段，但将渠道回调包排除在 `Result` 异常拦截之外。售罄、时段已满、工位排满、含未付款预留、版本冲突均通过显式 `reason` 区分，勿依赖数据库错误文本措辞。 |

源码定位：`Result.java` 14–34、`PageResult.java` 18–20、`application.yml` 24–28、`JacksonObjectMapper.java` 27–46、`GlobalExceptionHandler.java` 24–44。

参考工程没有建表脚本。新项目在 `db/` 中由迁移脚本（Flyway 或受控版本化 SQL）显式声明全部主键、外键/逻辑引用、唯一约束（如 `stall_day` 复合主键、菜单项唯一键、幂等记录唯一键、渠道交易号唯一键）与索引。

## 3　迁移到档口自提时需要改动的地方

### 下单时同时核对金额、菜品、重复项和时段

旧提交方法从请求复制订单金额，写入前没有按菜单重算。菜品实体有价格和启售状态，缺少档口每日可售份数。新项目须在提交与试算时先校验 `items` 中 `menuItemId` 无重复（重复报 400），由服务端以当日菜单按整型“分”核价，在同一事务（锁 `stall_day`）内原子占用菜品余量、时段产能、工位排程并写订单。明细保存成交价和规格快照；旧工程批量 `INSERT` 遗漏 `dishFlavor` 的问题不可重现。已引用规格采用 `enabled=false` 软停用而非物理删除。

源码定位：`OrdersServiceImpl.java` 94–118、`Dish.java` 22–48、`OrderDetail.java` 22–43、`OrderDetailMapper.xml` 5–10。

### 后厨看哪一单，由服务端实时鉴权限定

旧项目的两个 JWT 拦截器区分 `/admin/**` 和 `/user/**`，详情和取消按订单 ID 查询存在越权隐患；旧代码还用 MD5 存密码、日志打印令牌、配置文件硬编码凭据。

新项目全面弃用 JWT，改用 **Spring Security 服务端 Session + `JSESSIONID` HttpOnly Cookie + `X-CSRF-Token`**（除渠道回调外，所有非 GET/HEAD 请求均校验 CSRF）；密码采用 BCrypt 哈希，支付凭据通过环境变量注入。**每次请求在服务端从数据库/共享缓存实时核对账号的 `enabled`、`role` 与 `stallIds`，且管理员禁用或改权时立即失效目标用户 Session**；所有查询、统计与写操作均强制按本人或授权档口过滤。

源码定位：`WebMvcConfiguration.java` 44–53、`OrdersServiceImpl.java` 185–245、`EmployeeServiceImpl.java` 54、`JwtTokenAdminInterceptor.java` 48–49。

### 备好、领取、超时对应不同的事实

旧状态流转面向外卖配送，定时任务会自动完成旧单。食堂自提必须以工作人员手输短码并确认交付作为 `PICKED_UP` 依据；过期未领只标 `pickupOverdue=true`，不改交付状态。

- 开工校验：禁止对 `heldQty > 0` 的批次开工（返回 409 `BATCH_HAS_HELD`）。
- 备好校验：订单 `markReady` 须校验所涉全部有效批次已开工，且由服务端维护批次向 `CLOSED` 的自动关闭。
- 乐观锁更新：订单、批次、菜单项、预约时段、工位班次的并发修改均在 `WHERE` 条件中同时校验归属档口、预期状态与 `version`，防止双点击或覆盖写入。

源码定位：`Orders.java` 24–36、`OrdersMapper.xml` 12–40、81–90、`OrderTask.java` 21–52。

### 可运行性与测试边界

参考目录只含 Redis、HTTP 客户端示例测试，且存在静态缺陷（配送任务 cron 写了七个字段，营业额 SQL 缺 `WHERE`）。新项目后端须在 M1–M4 补齐单元与集成测试，覆盖并发争抢最后 1 份、含未付款预留拦截开工、多工位备好前置校验、渠道回调验签失败非 200 响应、以及账号禁用即时失效 Session。

源码定位：`OrderTask.java` 40、`OrdersMapper.java` 58–62。

## 4　四张界面参考图的使用位置

项目根目录有四张 PNG，参考工程中没有 Vue 单文件组件、`package.json`、路由或 CSS。以下判断来自图片。Antigravity 可以借鉴布局和操作顺序，前端目录、组件和配色仍需单独设计。

| 参考图与入口 | 界面借鉴与改造要点 | 原图编号 |
| --- | --- | --- |
| 学生订餐（`/student`） | 首页搜索与横向分类在上，图文菜品列表居中（支持匿名浏览）；详情和确认页把主要操作放在底部。将地址、配送费替换为档口位置、可约时段与取餐信息。 | 原图 `9e07fe72` |
| 后厨实际使用环境（`/kitchen`） | 触屏照片展示深色框架、浅色大卡片和三列状态。每列有数量，每张卡强调一个动作；档口选择只显示授权范围；工位排程卡片直接展示工位名、菜品名、规格及实际开工时间。 | 原图 `39c7f371` |
| 后厨状态与动作（`/kitchen`） | 深色看板把订单号、明细、等待时长和通栏按钮放在同一卡片。预约取餐时间要比内部编号更醒目；“备好”和“核销”明确分开；延误/超时标签以服务端返回字段为准。 | 原图 `9bd518dc` |
| 管理端宽屏布局（`/admin`） | 浅色工作台用侧栏导航、顶部状态计数和卡片网格。借用导航骨架；菜单、时段、工位、异常资金和订单查询各有页面，管理表格与后厨操作卡分开。 | 原图 `a364cb6f` |

图中没有真实食堂产能数据。卡片列数、屏幕上显示的等待时长和“已延迟”标签，都不能用来设定单个档口的预约上限。

## 附录 A　管理脚手架与界面组件

2026 年 12 月 6 日查阅 GitHub 官方仓库。Star 为当次读数，日期为仓库最近推送时间（UTC），用于核实维护活动。A 表示可作完整脚手架的候选，B 表示可按模块采用。

- **A　RuoYi-Vue（管理后台服务）** — 3,308 Star，MIT，最近推送 2026-12-03 10:57 UTC  
  根目录含 `ruoyi-admin`、`framework`、`system`、`quartz` 和 `sql`，采用 Spring Security、JWT、Redis、MyBatis。默认分支使用 Boot 4，`springboot3` 和 `springboot2` 另行维护。由于本项目采用 **Spring Boot 3.4.x/3.5.x + 服务端 Session + 档口级隔离**，不建议整套引入若依后端以免引入不必要的 JWT/Redis/部门权限包袱。
- **A（配套）　RuoYi-Vue3（管理后台前端）** — 6,824 Star，MIT，最近推送 2026-11-25 04:03 UTC  
  Vue 3、Vite、Element Plus、Pinia。可仅按 B 类借鉴其 `src/layout` 侧栏骨架；其默认拦截器按 `code=200` 判成功且走 JWT 头，而本项目统一 `code=1` + Session Cookie + `X-CSRF-Token`，切勿直接照搬其请求拦截器。
- **B　Vant（手机端订餐控件）** — 24,426 Star，MIT，最近推送 2026-12-06 09:55 UTC  
  v4.10.2 包含 `Search`、`Card`、`Stepper`、`Picker`、`SubmitBar`、`Tabbar`。可直接用于搜索、改份数、选时段和确认下单。容量和售罄由后端判定。锁定 Vue 3 兼容的发行版本。
- **B　Element Plus（管理表单与列表）** — 27,891 Star，MIT，最近推送 2026-12-03 15:10 UTC  
  2.14.9 提供 `Table`、`Form`、`Pagination`、`Tag`、`Button` 及 `theme-chalk` 暗色变量。管理端可直接按需引入；KDS 的三列布局、卡片层级和可触达按钮按厨房触控环境用原生网格定制。要求 Vue `^3.3.7`，与 Vant 共用工程时需锁定兼容版本。

## 附录 B　厨房、库存与实时更新

B 类能力可通过既有框架或组件采用。C 类仅用于对照业务做法，需结合本校食堂的生产和交付规则重新设计。

- **B　Spring Framework（定时任务与单向推送）** — 60,344 Star，Apache-2.0，最近推送 2026-12-05 14:46 UTC  
  在 `spring-context` 提供 `@Scheduled`，在 `spring-webmvc` 提供 `SseEmitter`，版本随所选 **Spring Boot 3.4.x / 3.5.x** 自动对齐。KDS 首版先用 3 秒轮询验证业务；若后续需要缩短通知延时并升级为 SSE，由于本项目采用同源服务端 Session + HttpOnly Cookie，浏览器原生 `EventSource` 会自动携带会话 Cookie，无需额外的自定义认证头方案。
- **C　URY（餐饮订单和厨房工作台）** — 437 Star，AGPL-3.0，最近推送 2026-12-04 08:45 UTC  
  `mosaic` 提供 Vue 3/Vite 厨房前端，可参照按生产单元显示餐票、完成出餐、声音提醒。组件依赖 Frappe 订单模型和 Socket.IO，仅借鉴操作流程，不引入其代码（注意 AGPL-3.0 协议）。档口预约和取餐码核销单独设计。
- **C　ERPNext（销售与库存流水）** — 41,910 Star，GPL-3.0，最近推送 2026-12-06 12:32 UTC  
  可借鉴变动来源与冲销记录的账务思路；每日可售菜品份数与实际食材结存分别定义，不引入其重型依赖。

**总体选型结论**：后端新建干净的 Spring Boot 3.4.x / 3.5.x + MyBatis 3.0.x + SpringDoc 2.x 单体，沿用参考工程清晰分层但彻底替换鉴权、金额整型化与排程事务；前端新建单一 Vue 3 + Vite 工程，移动端按需引入 Vant，管理端按需引入 Element Plus，KDS 用原生网格实现。

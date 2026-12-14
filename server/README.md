# 后端启动与验收

以下 PowerShell 命令在仓库根目录执行。验收环境使用 JDK 21、Maven 3.9.4、Git 和 MySQL 8.0.34。Maven 从 `db/migration/` 读取迁移脚本，并按 `pom.xml` 固定的提交和 SHA-256 校验 M1、M2 发布文件后打包。单分支或浅克隆缺少契约对象时，Maven 会通过 `origin` 自动获取固定提交，首次构建需要具备访问 `origin` 的网络和权限。打包后的 JAR 可以独立运行。

## 准备数据库

先在 MySQL 中准备应用库和独立测试库，字符集使用 `utf8mb4`。账号须有对应库的读写、迁移和创建临时表权限。Flyway 登记 V1 基线，V2 建立账号、目录、菜单及会话表，V3 增加账号版本，V4 增加预约和排程表。后续启动会校验已应用的迁移。

升级前备份并核查 `SELECT id, occupied FROM menu_item WHERE occupied <> 0`。V3 尚无订单明细可以解释旧占用。若查到记录，先核对来源，保留原始数据。V4 会在业务表变更前拒绝此类升级。

```sql
CREATE DATABASE canteen_order_system CHARACTER SET utf8mb4;
CREATE DATABASE canteen_order_system_test CHARACTER SET utf8mb4;
```

应用默认连接 `127.0.0.1:3306/canteen_order_system`。可通过 `DB_HOST`、`DB_PORT`、`DB_NAME` 修改地址和库名，或用 `SPRING_DATASOURCE_URL` 提供完整 JDBC 地址。默认 JDBC 会话使用 UTC+08:00，Jackson 业务时区为 `Asia/Shanghai`。

## 启动服务

```powershell
$appCredential = Get-Credential -Message '输入应用库的 MySQL 账号和密码'
$env:DB_USER = $appCredential.UserName
$env:DB_PASSWORD = $appCredential.GetNetworkCredential().Password
$env:SERVER_PORT = '8081'
mvn -f server/pom.xml spring-boot:run "-Dspring-boot.run.profiles=dev"
```

也可运行已构建的 JAR。端口默认 8080，以下地址按示例中的 8081 给出。

```powershell
java -jar server/target/canteen-order-system-0.1.0.jar --spring.profiles.active=dev
```

| 用途 | 地址 |
| --- | --- |
| 进程健康检查 | `http://localhost:8081/api/health` |
| 当前会话的 CSRF token | `http://localhost:8081/api/v1/auth/csrf` |
| Swagger UI | `http://localhost:8081/swagger-ui/index.html` |
| M2 运行时 OpenAPI | `http://localhost:8081/v3/api-docs` |
| M2 Release Contract | `http://localhost:8081/openapi/openapi-m2-release.json` |
| M1 Release Contract | `http://localhost:8081/openapi/openapi-m1-release.json` |
| 历史 v0.2.0 契约 | `http://localhost:8081/openapi/openapi-v0.2.0.json` |

Swagger UI 默认加载 M2 Release Contract。SpringDoc 扫描 Controller 后校对路径、方法和操作名，使用同一份发布契约呈现请求、响应和权限定义。`GET /api/health` 检查进程存活。数据库连通性由启动迁移和集成测试验证。

## 浏览器会话

浏览器从 `GET /api/v1/auth/csrf` 取得 `data.token`，同时接收 `JSESSIONID`。请求 `POST /api/v1/auth/login` 时提交 `loginName`、`password` 和同一 Cookie，在 `X-CSRF-Token` 请求头中传回 token。成功后浏览器更新 Cookie，并再次领取 CSRF token。使用 `GET /api/v1/auth/me` 查询当前账号，使用带 CSRF 的 `POST /api/v1/auth/logout` 注销当前会话。

Spring Session 将会话存入 MySQL。Cookie 使用 `HttpOnly`、`SameSite=Lax`，默认启用 `Secure`。`dev` 配置支持本地 HTTP，可用 `SESSION_COOKIE_SECURE` 覆盖。禁用账号、改角色或缩减授权档口时，事务同步递增账号的会话修订号。存量会话从事务提交起失去访问权，服务端在下次收到该会话时注销它。

默认部署使用同源访问。`dev` 允许来自 `http://localhost:5173` 和 `http://127.0.0.1:5173` 的带凭据请求。可通过 `CORS_ALLOWED_ORIGINS` 指定逗号分隔的完整来源。本地前后端使用相同主机名，跨端口请求需设置 `credentials: 'include'`。

有效的 CORS 预检由 CORS 过滤器处理。其余非 GET/HEAD 请求校验 CSRF，豁免范围仅为契约列出的三个渠道回调 POST。渠道回调处理在 M3 实现。

## 首个管理员和 M1 接口

迁移后由数据库管理员通过可信客户端初始化首个 `ADMIN`。可使用 Apache `htpasswd -nB -C 12 admin` 交互生成 BCrypt 哈希，在 SQL 客户端中填入输出的哈希部分。初始化后，由管理员通过账号接口维护学生与工作人员。

```sql
INSERT INTO account (login_name, password_hash, role, enabled)
VALUES ('admin', '<BCrypt hash>', 'ADMIN', TRUE);
```

下表省略 `/api/v1` 前缀。

| 访问权限 | 接口 |
| --- | --- |
| 匿名 | `POST /auth/login`，`GET /canteens`、`/canteens/{canteenId}/stalls`、`/stalls/{stallId}/menu`、`/menu-items/{menuItemId}` |
| 已登录账号 | `GET /auth/me`，`POST /auth/logout` |
| ADMIN | `GET/POST /admin/accounts`，`PUT /admin/accounts/{accountId}` |
| ADMIN | `GET/POST /admin/canteens`、`/admin/canteens/{canteenId}/stalls`，在相应资源路径追加 `/{resourceId}` 后使用 PUT |
| ADMIN 或授权档口的 STAFF | `GET/POST /staff/stalls/{stallId}/stations`、`/staff/stalls/{stallId}/dishes`、`/staff/stalls/{stallId}/menu-items`，在相应资源路径追加 `/{resourceId}` 后使用 PUT |

公共菜单与后台菜单列表按 `serviceDate=yyyy-MM-dd` 查询。公共菜单可另按 `category` 和 `keyword` 筛选。菜单价格以分为单位，手动停售项的可售量为 0。规格停用后退出公共菜单，后台继续保留引用和停售标记。菜单更新携带 `version` 并保留供餐日和规格归属。

学生自助注册、工作人员角色细分、整日菜单发布与移除的接口方案见 [M1 接口变更提案](M1-contract-proposal.md)。

## M2 预约与排程

管理员或授权 STAFF 在已有工位和菜品规格上配置班次、取餐时段。学生用购物车试算，再携带确认的单价和窗口起止提交订单。试算不锁定库存。建单、取消和开工需带 `Idempotency-Key`，结果未知时用相同的键和请求重试，再查询最新状态。

服务在启动后自动回收过期预留。测试会创建订单并有意制造行锁等待和死锁，务必使用隔离的 MySQL 8.0.34 测试库。详见 [M2 迁移、事务及验收记录](M2-acceptance.md)。

## 测试与构建

集成测试连接专用的真实 MySQL 测试库，启动随机端口的 Tomcat。测试账号须能在测试库执行 Flyway 迁移。使用以下 PowerShell 配置可独立运行两条 Maven 命令。

```powershell
$testCredential = Get-Credential -Message '输入测试库的 MySQL 账号和密码'
$env:TEST_DB_USER = $testCredential.UserName
$env:TEST_DB_PASSWORD = $testCredential.GetNetworkCredential().Password
$env:TEST_DB_URL = 'jdbc:mysql://127.0.0.1:3306/canteen_order_system_test?connectionTimeZone=%2B08:00&forceConnectionTimeZoneToSession=true'
mvn -f server/pom.xml test
mvn -B -ntp -f server/pom.xml clean verify
```

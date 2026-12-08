# M0 后端启动与验收

以下 PowerShell 命令在仓库根目录执行。需要 JDK 21、Maven 3.9.4 和 MySQL 8.0。Maven 从同一工作树的 `db/migration/` 和 `docs/api/` 读取迁移脚本与共享契约，打包后的 JAR 可以独立运行。

## 准备数据库

先在 MySQL 中准备应用库和独立测试库，字符集使用 `utf8mb4`。账号须有对应库的读写和迁移权限。首次启动时 Flyway 创建 `flyway_schema_history` 并登记 V1，重复启动时校验已应用的迁移。后续迁移在 `db/migration/` 追加新的版本号。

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
| M0 运行时 OpenAPI | `http://localhost:8081/v3/api-docs` |
| 共享设计契约 | `http://localhost:8081/openapi/openapi-v0.2.0.json` |

Swagger UI 可切换 M0 已实现的接口与 v0.2.0 设计契约。`GET /api/health` 是进程存活检查，响应示例为 `{"code":1,"msg":"成功","data":{"status":"UP"}}`。数据库连通性由启动迁移和集成测试单独验证。

## 浏览器会话

浏览器从 `GET /api/v1/auth/csrf` 取得 `data.token`，同时接收 `JSESSIONID`。后续写请求应携带同一 Cookie，并在 `X-CSRF-Token` 请求头中传回 token。服务端按需创建 Session，Cookie 使用 `HttpOnly`、`SameSite=Lax`，默认启用 `Secure`。`dev` 配置支持本地 HTTP，可用 `SESSION_COOKIE_SECURE` 覆盖。

默认部署使用同源访问。`dev` 允许来自 `http://localhost:5173` 和 `http://127.0.0.1:5173` 的带凭据请求。可通过 `CORS_ALLOWED_ORIGINS` 指定逗号分隔的完整来源。本地前后端使用相同主机名，跨端口请求需设置 `credentials: 'include'`。

有效的 CORS 预检由 CORS 过滤器处理。其余非 GET/HEAD 请求校验 CSRF，豁免范围仅为契约列出的三个渠道回调 POST。M0 仅提供 Session 和 CSRF 基础，账号登录与授权归属在 M1 实现，渠道回调处理在 M3 实现。

## 测试与构建

集成测试连接专用的真实 MySQL 测试库，启动随机端口的 Tomcat。测试账号须能在测试库执行 Flyway 迁移。使用以下 PowerShell 配置可独立运行两条 Maven 命令。

```powershell
$testCredential = Get-Credential -Message '输入测试库的 MySQL 账号和密码'
$env:TEST_DB_USER = $testCredential.UserName
$env:TEST_DB_PASSWORD = $testCredential.GetNetworkCredential().Password
$env:TEST_DB_URL = 'jdbc:mysql://127.0.0.1:3306/canteen_order_system_test?connectionTimeZone=%2B08:00&forceConnectionTimeZoneToSession=true'
mvn -f server/pom.xml test
mvn -f server/pom.xml clean verify
```

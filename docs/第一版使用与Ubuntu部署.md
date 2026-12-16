# 第一版使用与 Ubuntu 部署

> 2026-12-16：已改为独立前后端部署。最新启动及路径规则见[前后端分离与资源路径](前后端分离与资源路径.md)。本地需同时启动 Java API 与前端服务。

## 1. 当前实现

- Java 17、Spring Boot 3.4.12、MySQL，RESTful JSON API。
- view（静态 HTML/CSS/JavaScript）、controller、manage、data/dao 分层。
- 首页、独立报修用户登录页、独立后勤登录页、按角色切换的工作台。
- 提交报修、审核与时限设定、技能匹配派单、接单、维修结果、确认、返修、一次性评价。
- PNG/JPEG 图片上传和带权限的图片读取、处理时间线、状态统计、分页筛选。
- EDF 与受安全缓冲限制的就近任务排序建议；正式派单重新计算人员负载和完成余量。
- 管理员创建账号；演示账号可通过环境变量显式初始化。

首版使用原生浏览器技术实现 view，无需 Node.js 构建。框架选择并非课程硬性要求，因此暂不引入 Vue，保留后续替换空间。

页面位于独立 `frontend/`，业务接口位于 `controller`，所有 SQL 位于 `data/dao`。返修回到待接单队列，避免打断维修人员正在处理的其他工单。

## 2. 本地运行（Java 17 + Maven 3.9 + MySQL）

1. 创建专用数据库和用户，不复用其他项目数据库：

```sql
CREATE DATABASE campus_repair CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'campus'@'localhost' IDENTIFIED BY '自行设置的数据库密码';
GRANT ALL PRIVILEGES ON campus_repair.* TO 'campus'@'localhost';
```

2. PowerShell 配置当前终端环境，然后启动：

```powershell
$env:DB_PASSWORD='自行设置的数据库密码'
$env:SEED_DEMO='true'
$env:DEMO_PASSWORD='自行设置的至少12字符演示密码'
cd backend
mvn spring-boot:run
```

若默认 Java 不是 17，请先配置 `JAVA_HOME`。运行测试：`mvn -f backend/pom.xml verify`。

3. 另开终端在仓库根目录执行 `npm run dev`，打开 http://localhost:5173 。Java 默认 8080 端口仅提供 API。初次启动自动执行 `backend/src/main/resources/schema.sql` 建表。

| 账号 | 入口 | 角色 |
| --- | --- | --- |
| student | 报修用户登录 | 师生报修用户 |
| logistics | 后勤登录 | 后勤调度 |
| electrician | 后勤登录 | 电气维修员，初始位置 1 号楼 |
| plumber | 后勤登录 | 水务维修员，初始位置 2 号楼 |
| admin | 后勤登录 | 管理员 |

上述账号密码均由首次运行时的 `DEMO_PASSWORD` 指定，无公开固定密码。已有账号不会因重启而覆盖密码。初始化后关闭 `SEED_DEMO`。不要在互联网长期运行共享演示密码的系统；正式试用前改用独立账号与密码。

## 3. Ubuntu 24.04 LTS：Docker Compose 部署

### 前提

安装 Git、Docker Engine、Compose 插件（按 Docker 官方 Ubuntu 安装步骤配置软件源）。云服务器安全组允许必要的 SSH、80、443；不要开放 3306。启用 UFW 前先允许实际 SSH 端口。

### 获取和配置

```bash
git clone https://github.com/zhb459300-sketch/web-course-final.git
cd web-course-final
cp .env.example .env
chmod 600 .env
nano .env
```

把 `.env` 中数据库密码、root 密码和演示密码替换成独立强密码。首次可保留 `SEED_DEMO=true`，使用 HTTPS 后设 `COOKIE_SECURE=true`。不要把 `.env` 提交到 Git。

### 构建启动

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 app
curl -I http://127.0.0.1:8080/
```

Compose 内部运行 MySQL 8.4，数据库不发布端口，应用仅绑定宿主 `127.0.0.1:8080`。首次构建会下载 Maven 依赖，需联网。镜像构建包含测试；图片与数据库分别持久化到命名卷。

### 域名、Nginx 和 HTTPS

1. 域名 A 记录指向服务器公网 IP，若服务器位于中国内地按服务商要求先完成备案。
2. 安装 `nginx`、`certbot` 和 `python3-certbot-nginx`。
3. 复制 `deploy/nginx.conf` 到 Nginx 站点配置目录，将示例域名替换为真实域名，启用配置。
4. 运行 `sudo nginx -t`，通过后重载 Nginx。
5. 运行 `sudo certbot --nginx -d 你的域名`，配置 HTTPS 与 HTTP 跳转。
6. 将 `.env` 的 `COOKIE_SECURE` 设为 `true`，运行 `docker compose up -d app`。
7. 执行 `sudo certbot renew --dry-run` 验证续期。
8. 用手机外部网络验证登录、上传和完整流程。

不要在仅 HTTP 环境开启 Secure Cookie，否则浏览器不会发送登录会话。上线前配置请求频率限制，特别是两个登录接口；当前应用层没有专门的账号锁定或登录限流。

## 4. 派单规则与演示方式

1. 学生提交“电气”或“水务”报修，楼栋为 1～20；审核前截止时间只是占位值。
2. 后勤审核时设置正式完成截止时间、预计维修时长及紧急标志。
3. 查看“派单顺序”：同技能候选按 EDF 排列，全部任务预计余量至少 10 分钟时尝试把近处任务提前。
4. 根据建议顺序逐条选择工单，查看匹配人员和余量，再确认派单。
5. 维修人员接单、提交维修结果；师生确认解决或返修，完成后评价。

首版距离模型：同楼栋 0 分钟、不同楼栋 15 分钟。这是演示假设，不是真实校园距离。人员初始位置存储在账号，暂不自动采集定位；已分配任务按既定顺序估算，不自动重排。维修中任务按完整预计工时保守计算，不作实时剩余工时预测。

多名同技能人员的建议可能有重叠，顺序页面不是自动全局排班。正式派单逐项事务确认，重新检查队列；余量不足则拒绝并提示协调，不自动延长截止时间。当前无法直接回改已审核时限，需后续补充受审计的重新审核功能。

## 5. RESTful 接口

前缀 `/api/v1`，登录态由 HttpOnly 会话 Cookie 保存。先 `GET /auth/csrf` 获取 token，写请求带 `X-CSRF-Token`。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | /auth/csrf | 获取 CSRF token |
| POST | /auth/user/sessions | 报修用户登录 |
| POST | /auth/logistics/sessions | 后勤登录 |
| GET / DELETE | /auth/session | 当前用户 / 退出 |
| POST | /accounts | 管理员创建账号 |
| GET | /workers | 查询维修人员 |
| GET / POST | /work-orders | 分页查询 / 提交报修 |
| GET | /work-orders/{id} | 详情及操作记录 |
| POST | /work-orders/{id}/reviews | 审核 |
| GET | /work-orders/{id}/assignment-suggestions | 人员建议 |
| GET | /dispatch-plan | EDF 与就近顺序建议 |
| POST | /work-orders/{id}/assignments | 正式派单 |
| POST | /work-orders/{id}/acceptances | 接单 |
| POST | /work-orders/{id}/repair-records | 维修结果 |
| POST | /work-orders/{id}/confirmations | 确认或返修 |
| POST | /work-orders/{id}/evaluations | 评价 |
| POST | /work-orders/{id}/attachments | 上传图片，multipart 的 file 字段 |
| GET | /attachments/{id} | 授权读取图片 |
| GET | /statistics | 后勤状态统计 |

字段结构见 controller 中的 Java record。错误格式为 `{"message":"提示"}`。未登录 401、无权限 403、不存在 404、状态冲突 409，参数错误 400。

## 6. 备份、升级和恢复

- 更新前记录 `git rev-parse HEAD`，备份数据库与 uploads 命名卷；妥善保存 `.env`。
- 数据库示例：`docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -u root --single-transaction campus_repair' > backup.sql`。
- 图片备份：`docker compose cp app:/app/uploads ./uploads-backup`，然后复制至安全的异机存储。
- 升级：`git pull --ff-only` 后 `docker compose up -d --build`，复测完整流程。
- 不运行 `docker compose down -v`，该命令会删除持久数据。
- 恢复前在隔离实例验证 SQL 导入和图片还原，再切换服务；仅回退代码不能撤销数据库结构变化。
- 当前 `CREATE TABLE IF NOT EXISTS` 只负责首次建表，不具备自动迁移既有结构的能力，后续字段变更必须配套版本化迁移。

## 7. 第一版边界

已实现可运行的核心闭环，尚未覆盖早期完整规划中的：校区/设施台账 CRUD、转派申请、自动超时通知、维修人员在岗与服务区域配置、密码重置、复杂统计、自动全局排班及第三方校园登录。

未配置真实服务器与域名，不代表已上线。上线前需在目标 Ubuntu 环境验证 Compose、证书和备份恢复。课程文档和正式答辩材料可在功能稳定后继续完善。

# 修好 · 校园设施报修与工单协同平台

Web 应用开发期末作业，任务 F。**第一版 v0.1.0**，仓库仍暂用 `web-course-final`，后续可以重命名。

![首页预览](docs/screenshots/home-desktop.png)

## 已实现

最新流程改为**后勤审核 → 维修人员自主接单 → 维修确认**。EDF 与距离策略用于推荐工单，不再由后勤强制派单，详见[自主接单流程](docs/自主接单流程.md)。

- 首页、报修用户登录、后勤登录与不同角色工作台。
- 报修 → 审核 → 派单 → 接单 → 维修 → 确认 → 评价，支持确认阶段返修。
- 图片上传、授权查看、工单操作时间线、状态统计与分页筛选。
- 最早截止时间优先（EDF），时间充足时允许就近任务提前的派单建议。
- Java 17 + Spring Boot + MySQL，RESTful API，Ubuntu Docker Compose 部署配置。

## 分层

```text
view                 静态 HTML / CSS / JavaScript 页面
  ↓
controller           HTTP 接口、参数校验、会话验证
  ↓
manage               业务规则、权限、事务、派单算法
  ↓
data/dao             JDBC 参数化数据库访问
  ↓
MySQL                持久数据
```

前端位于 `frontend/`，由独立 Nginx 提供；Java 后端位于 `backend/`，仅提供 REST API。通过 `/api/` 同域反向代理。详见[前后端分离与资源路径](docs/前后端分离与资源路径.md)。

## 快速启动

安装 Docker Engine 和 Compose 插件后：

```bash
cp .env.example .env
# 编辑 .env，替换所有密码后再启动
docker compose up -d --build
```

本机访问 http://localhost:8080 。云服务器通过 Nginx 和 HTTPS 公开访问，应用默认只绑定 127.0.0.1。

首次显式启用 `SEED_DEMO=true` 时创建 `student`、`logistics`、`electrician`、`plumber`、`admin` 演示账号，密码由你设置的 `DEMO_PASSWORD` 决定。不要向公开仓库提交密码或真实师生数据。

本地使用 Java 17、Maven、MySQL 也可启动；测试命令：`mvn -f backend/pom.xml verify`。

## 文档

- [第一版使用、接口与 Ubuntu 部署](docs/第一版使用与Ubuntu部署.md)
- [技术分层与页面要求](docs/技术分层与页面要求.md)
- [截止时间与距离派单算法](docs/截止时间与距离派单算法.md)
- [完整实施计划与分工](任务F实施计划与分工.md)

## 当前边界

实验场景已更新为 [15 栋楼、300 个房间和 3 名预设维修人员](docs/实验场景.md)。楼栋按 3×5 网格计算通行距离，以下首版固定跨楼栋 15 分钟的描述已被替代。

首版聚焦核心闭环，未完成完整设施台账、转派、自动超时通知、实时定位和全局自动排班；距离暂用同楼栋 0 分钟、跨楼栋 15 分钟的演示模型。具体限制见使用文档。提供部署文件不代表已经部署到真实 Ubuntu 服务器。

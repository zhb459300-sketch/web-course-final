# 域名与 HTTPS 上线记录

2026-12-26 完成 cqhisbigsb.cn、www.cqhisbigsb.cn 的 Nginx 域名绑定及 Let's Encrypt 证书配置，HTTP 自动跳转 HTTPS。

- 证书首次到期时间：2027-03-26，自动续期由 certbot.timer 执行。
- COOKIE_SECURE=true，已重启后端生效。
- 页脚显示“浙ICP备2026116858号-1”，链接至工信部备案查询网站；不展示备案服务码。
- HTTPS 校验通过：页面、深层路由、CSS、JS 均200，匿名业务API为401，Secure会话Cookie和登录身份查询正常。
- 权威DNS和服务器解析正常；部分客户端仍可能存在旧的否定缓存，应等待刷新，不修改hosts作为永久方案。
- ACME账号当前未设置通知邮箱，后续可由站点负责人提供运维邮箱补充。

服务器保留原Nginx配置副本 campus-repair.pre-domain。HTTPS生效后请使用域名访问，IP HTTP不再是推荐登录入口。

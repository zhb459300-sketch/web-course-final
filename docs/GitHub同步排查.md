# GitHub 同步排查与重试

检查日期：2026-12-16。

## 已确认的现象

- 失败信息为连接重置、443 端口连接超时、读取响应超时；并非密码错误或推送权限拒绝。
- GitHub API 可访问，当前账号对仓库具有 push 权限。
- 同期 `curl https://github.com` 连接超时，而 `https://api.github.com` 返回 200。TCP 端口探测有时成功，也不能保证后续 TLS/HTTP 数据交换稳定。
- 未发现 Git 代理或代理环境变量，Windows 系统代理未启用；没有 GitHub hosts 覆盖。
- 因此目前最有证据的原因是直连 github.com 的链路间歇性不稳定，不能仅凭本机结果判定是路由器、运营商还是远端边缘节点的问题。
- HTTP/1.1 与 HTTP/2 的探测也会受到上述网络波动影响，不能认定 HTTP/2 是唯一原因。

## 本次处理

仅对当前仓库设置 `http.version=HTTP/1.1`、`http.lowSpeedLimit=100`、`http.lowSpeedTime=20`，减少协议变量，并在长时间无数据时退出；不更改全局 Git 配置。实际总超时由下面脚本控制。

新增 Windows 同步脚本：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\sync-github.ps1
```

每次最长 45 秒，网络错误最多重试 3 次，间隔 2 秒、4 秒。权限、认证和历史冲突等错误立即停止，不通过重试掩盖。脚本只推送已提交的 main，不自动提交、不强制推送、不重写历史。中断时可能已经上传成功，再次普通推送可以安全确认。

若仍失败，本地提交保留，待网络恢复后重试。若用户已有稳定代理，可在确认实际端口后为该仓库配置代理；本次没有发现可用的常见本地代理端口，不擅自填写不存在的代理地址。

没有关闭 TLS 校验、固定 GitHub IP、修改 DNS、安装代理或更换账号。重试改善临时故障的恢复能力，并不能修复外部网络链路本身。

撤销本次仓库级配置（没有影响原有全局设置）：

```powershell
git config --local --unset http.version
git config --local --unset http.lowSpeedLimit
git config --local --unset http.lowSpeedTime
```

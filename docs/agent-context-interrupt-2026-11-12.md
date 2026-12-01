# 会话自动中断排查（2026-11-12）

## 已确认原因

`handleSdkSetContext()` 在保存页面绑定时无条件调用 `piGateway.dispose(session.id)`。Portal 的项目配置刷新发现新页面/版本后，会调用 `bindAgentSessionToPage()` → `POST /set-context`。这可能发生在 Agent 仍生成画板时；关闭 Pi 的 stdin 会终止该进程，随后任务报 `Pi stdout disconnected`。

工作区历史中共找到 5 次该报错，5 次前均紧邻 `session_ready`（上下文已变化）。最近一次为北京时间 2026-11-12 11:15:03 更新到 `ai-companion/v1`，11:15:05 失败；此前模型仍在正常完成 Write/Edit 工具。11 月 10 日两次同类记录也分别发生于页面注册、配置修改后。

另一个独立原因：`创建产品模板` 会话在 2026-11-12 10:57:19 的 Bash 工具中执行 `kill -TERM 64069`，重启承载自身的 Agent Gateway。该运行没有终态事件，之后读取历史时被恢复逻辑标记为 interrupted。这类服务重启不由本次上下文修复解决。

历史另有 Provider 超时、用户手动停止等记录；不能将所有中断统一归因于本缺陷或 Pi 核心。

## 修改

- `server/agent-server.mjs`：页面绑定只更新、持久化上下文和发出状态事件，保留 Pi 进程。Pi 的 cwd 是工作区根目录，页面路径不影响进程启动配置；真正的工作区、Provider 等配置变化仍由 Gateway `ensure()` 的签名检查处理。
- `tests/pi-context-lifecycle.test.mjs`：使用实际子进程复现运行中从全局绑定到页面、重复同步、切换页面，检查进程和任务持续活动，并验证手动停止仍有效。修改前失败（上下文同步销毁进程），修改后通过。
- `tests/pi-gateway.test.mjs`：真实 Pi + 本机模型端点 + HTTP/SSE；在等待工具审批时变更版本、恢复版本，审批和原生 Session 保持，批准后写文件并正常完成。

## 验证与生效范围

以下 23 项测试全部通过，语法检查通过：

```sh
node --test tests/pi-context-lifecycle.test.mjs tests/pi-runtime.test.mjs tests/pi-sessions.test.mjs tests/agent-connection-lifecycle.test.mjs
node --test tests/pi-gateway.test.mjs
node --check server/agent-server.mjs
```

测试使用独立临时工作区，没有改写生产会话。未修改 Portal UI 或业务画板。排查结束时 8081 health 显示 `activeRuns: 1`，因此没有重启生产服务；本次服务端源码修复需在下次重启 Gateway 后生效。

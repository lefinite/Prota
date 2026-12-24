# 侧栏 Agent 模型切换与连接阻塞

范围：Portal Agent HTTP 客户端、Magpie 状态订阅、会话流生命周期、新会话模型/权限初始状态。

| 级别 | 证据 | 影响 | 修复与复检 |
| --- | --- | --- | --- |
| P1 | 用户 Codex 侧栏真实页面：`_agentModelSwitching=true`，`magpieClient` 尚未初始化；127.0.0.1:8081 health 请求 5 秒被超时取消，localhost:8081 health 立即返回 200；系统中 Codex 对 127.0.0.1:8081 有 6 条已建立连接 | 初始化和模型切换请求排队且无超时恢复 | Portal 使用匹配 localhost 的 Agent 地址；普通 HTTP 请求加 30 秒超时，保留调用方取消信号；用户原侧栏刷新后成功初始化 |
| P1 | Magpie 每页同时保持永久 EventSource 与 2 秒轮询；会话级 SSE 在任务完成后仍继续 reader.read；无 pagehide 清理 | 多页面累计占用 HTTP/1.1 连接，符合连接池耗尽现象 | 删除冗余 EventSource，继续已有可见性轮询；任务结束取消持久 reader，pagehide 中止流，bfcache 恢复时重连 |
| P1 | 集成测试检查新会话权限，初始列表记录未包含创建接口返回的模型/权限 | 历史刷新前短暂显示旧配置 | 新建记录保留服务端完整返回值 |

实际验证直接在用户已打开的 Codex 侧栏 `http://localhost:8080/portal/index.html` 进行：打开菜单，点击 Hy4，确认标题为 Hy4 且菜单勾选；再点击 GLM-5.3-Flash，确认恢复原标题与勾选。原始会话与画布保持，输入框刷新前为空。截图 `/tmp/prota-model-switch-fixed.png`。

连接生命周期回归测试覆盖：排队请求超时、调用者取消、流不套用控制请求超时、任务终止释放持久 reader。Token/产品 UI contract 与增量 lint 通过。未改变 Token、布局或业务画板源码；没有重启服务或中断运行中的 Agent 任务。

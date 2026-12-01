# 设置内容重构 · 2026-11-12

## 范围与方向

保留桌面左侧竖向分类及原分类名称，重做右侧配置内容。用户明确纠正了上一轮以导航为重点的方向，本轮以连接管理、添加服务、模型选择、凭据编辑和发布配置的实际任务为中心。

- 模型配置：连接总览 → 管理连接 → 模型库 / 连接设置；新增连接先搜索并选择服务商，再填写凭据。模型列表支持搜索与多选，连接参数改为对齐的设置行，密钥可显隐，测试与余额操作紧邻凭据。
- 存储位置：实际路径和复制操作集中呈现，切换工作区、迁移内容分别说明后果并独立操作。
- 分享配置：先显示实时授权与发布状态，再配置分享地址；说明按需展开。
- 保留草稿、保存失败恢复、未保存退出确认、迁移事务和工作区隔离。

## Review → 修复 → 复检

| 级别 | 区域 / 证据 | 规范 | 影响及修复 | 复检 |
| --- | --- | --- | --- | --- |
| P1 | 原模型配置把服务商选择、模型库及连接参数堆在一个编辑区；[原图](settings-content-2026-11-12/before.png) | §3 / §7 | 新建独立连接总览与管理入口；在编辑器中分开模型库和连接设置，避免找密钥时穿过整个模型列表 | 总览、新增、编辑、保存流程通过 |
| P1 | 重构中在 390px 复现旧 `.settings-modal__pane--form` 的 440px 最小宽度导致横向溢出 | §5 | 在设置作用域清除历史最小宽度，窄屏表单改为单列 | 1440/1024/860/680/390 四个分类检查通过 |
| P1 | 新增服务商搜索属于浏览状态，不应进入配置草稿 | §4 | 草稿快照排除搜索字段；搜索不产生未保存确认 | 专项断言通过 |
| P1 | 密钥显隐状态应在切换连接、关闭设置时重置 | §4 | 使用专用显隐控制，在进入其他连接与关闭时恢复 password | 显示 / 隐藏及重新打开遮蔽断言通过 |
| P2 | 多轮 CSS 覆盖、字体及控件颜色分叉 | §2 / §6 | 替换设置模块的旧覆盖链，复用产品 Token；模型库样式同步使用 Token | Token 检查、增量 lint 通过 |
| P2 | 发布配置中长说明与地址卡片先于真实状态 | §3 / §9 | 授权 / 生效状态前置，地址选择压缩为紧凑控件，准备事项与操作说明折叠 | 未授权、已生效、过期、待应用及自有域名测试通过 |

七项自审：任务层级 2、版式 2、可读性 2、Token 一致性 2、状态闭环 2、响应式 / 键盘 2、样式和数据隔离 2。已验证的设置 UI 无遗留 P0/P1；Magpie 全链路回归存在下述网关等待限制，不能将其视为已全部验收。审美仍以用户实际评价为准。

## 实际界面证据

- [连接总览](settings-content-2026-11-12/connections.png)
- [服务商选择](settings-content-2026-11-12/add-service.png)
- [连接参数](settings-content-2026-11-12/configuration.png) / [新连接](settings-content-2026-11-12/add-credentials.png)
- [模型库](settings-content-2026-11-12/models.png)
- [发布设置（真实页面 + 已授权测试数据）](settings-content-2026-11-12/publishing-ready-fixture.png)
- [存储设置](settings-content-2026-11-12/storage.png)
- [1024px](settings-content-2026-11-12/configuration-1024.png) / [860px](settings-content-2026-11-12/configuration-860.png) / [390px](settings-content-2026-11-12/configuration-390.png)

## 修改文件

- `portal/modules/settings/index.js`：竖向外壳、搜索、草稿与关闭协调。
- `portal/modules/settings/connections.js`：连接总览、服务商选择、编辑视图、密钥显隐。
- `portal/modules/settings/settings.css`：设置内容及各状态的完整样式。
- `portal/agent/model-library.js` / `.css`：稳定的模型检索入口、模型选择布局与 Token。
- `tests/unified-settings.browser.mjs` / `tests/magpie-ui.browser.mjs`：按新的可见路径验证生产页面及真实本地服务。

本次未修改 Token 源，保留已有 `[hidden]` 的作用域强制规则，没有新增 `!important`。没有改写业务页面或工作区恢复材料。

## 验证

- `npm run ui:tokens:check`：通过。
- `npm run ui:test`：7 项通过。
- `npm run ui:browser`：组件契约、弹窗、焦点恢复、减少动态效果通过。
- `npm run ui:lint -- --base HEAD`：通过。
- `node tests/unified-settings.browser.mjs`：连接总览 / 新增服务、显隐密钥、搜索非草稿状态、保存失败、放弃确认、多视口、迁移、历史记录、预览、迭代、分享、工作区隔离通过。
- `node tests/magpie-ui.browser.mjs`：本轮曾完整通过一次，后续复跑在 `pinned binding` 超时。诊断确认客户端发出 POST `/api/agent/session/:id/model-binding`，本地网关尚未返回；无未保存确认拦截，前端正在等待响应。该完整网关链路的最终复检未通过，不能宣称全部回归通过。未在设置 UI 任务中改动其他进行中的网关工作。
- `git diff --check`：通过。

真实外部服务的 OAuth 和收费模型调用不在自动回归范围内；发布状态使用测试数据覆盖，实际配置界面截图使用本机页面渲染。

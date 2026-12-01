# 无限画布连线修复 Review（2026-11-12）

范围：共享无限画布产品工具层（连线路由、标签、线宽工具、控件拖出后的图形选择框），以及 Portal 的运行时健康检查。没有改写工作区业务文档、历史版本、布局或人工编辑恢复材料。原有未提交修改保留。

| 级别 | 证据 | 规范 | 影响及修复 | 复检 |
| --- | --- | --- | --- | --- |
| P1 | `canvas-connections.js:labelFor` 原实现允许垂直偏移与 100–1600 单位的 detached 位置；拥挤长标签单测 | §4 | 标签脱离线条。候选中心始终在线段上，拥挤时也不脱离 | 长标签、多分支单测及实际画布中心位置检查通过 |
| P1 | `obstacles` 将普通文本作为障碍；旧渲染器截图 `/tmp/prota-line-content-before-860.png` 显示原直线绕开文本 | §4 | 文本可能迫使连线改道或无法路由。普通文本退出避障，保留文本在连线上方的层级 | `/tmp/prota-line-content-860.png`；三种宽度均保持直线路径且文字可见 |
| P1 | 连线创建的 pointerup 空白分支原先仅清除预览，与快捷创建的空白松手分支未接通 | §3 / §4 | 控件拖到空白没有组件框。复用现有图形选择框，传递原始 DOM anchor，创建节点与边一次提交 | `/tmp/prota-control-shape-picker.png`；真实拖拽、Esc、选择、原控件锚点及一次撤销通过 |
| P2 | 原连线工具条没有粗细控制，选中又强制设为 3 px | §3.1 / §4 | 新增原生可键盘操作的紧凑线宽下拉，0.5–10 px；选中不改宽度 | `/tmp/prota-line-tools-{1440,1024,860}.png`；选择、键盘、撤销、重载通过 |

P0：未发现。P0/P1：本次范围无未解决项。

复用现有工具条、浮层、菜单、颜色 Token 和 34px 控件规格；未新增常驻侧栏、Token 或 `!important`。运行时升至 64、连线编辑器升至 21；同步升级检查。共有数据校验在 JS/Python 两端限制线宽；共享打包和旧编辑器升级保留业务文件。

验证通过：

- `node --test tests/canvas-editor-upgrade.test.mjs tests/canvas-connections.test.mjs tests/canvas-core.test.mjs`（43 项）。
- `python3 -m unittest tests.test_canvas_store tests.test_canvas_runtime_package`（24 项）。
- `node tests/canvas-connections.browser.mjs`。
- `node tests/canvas-control-connections.browser.mjs`。
- `node tests/canvas-line-content.browser.mjs`（1440/1024/860，独立文本、标签位置、键盘线宽）。
- `node tests/canvas-segment-connections.browser.mjs`。
- `node tests/canvas-flow-quick-create.browser.mjs`（包括只读、复制继承、重载）。其中旧测试仍硬编码迁移前强调色，已更新为产品现有颜色；未改动颜色实现。
- `npm run ui:tokens:check`、`npm run ui:test`、`npm run ui:lint -- --base HEAD`、`npm run ui:browser`，以及 `git diff --check`。

真实截图已查看：860 宽度工具条、文本/标签及旧渲染器对比、控件拖出后的图形选择框。旧渲染器对比使用浏览器网络拦截载入 Git HEAD 的 `canvas-connections.js`，隔离夹具中生成，不回滚本地源码。

七项评分：2/2/2/2/2/2/2（14/14，限本次工具变化）。保留限制：密集图中无足够空间的长标签可能重叠，优先保证不脱离自身连线；没有重放用户当前业务画布，也没有正式部署分享域名的端到端验证。分享/只读及打包在隔离夹具中验证。

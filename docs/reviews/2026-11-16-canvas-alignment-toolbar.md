# 多选对齐工具栏复检

范围：共享无限画布产品工具层 `src/templates/infinite-canvas/app.js`；README 同步行为说明。

| 级别 | 区域/证据 | 违反条款 | 用户影响 | 修复动作 | 复检结果 |
| --- | --- | --- | --- | --- | --- |
| P2 | `#selection-tools`；`/tmp/prota-alignment-before-1440.png` | §3.1 常用操作可发现性 | 顶部对齐、垂直居中需要进入二级菜单 | 复用现有图标按钮与 Action，将两项移到一级，二级仅留底部对齐与等距 | 1440/1024/860 实际截图、点击、撤销、键盘 Enter、菜单 Esc 与边界检查通过 |

未发现本次范围内未解决的 P0/P1。沿用已有按钮、提示、焦点与 Token，无新增 CSS；未修改历史业务版本、配置或用户布局。

验证：`npm run ui:tokens:check`、`npm run ui:test`（7 项）、`npm run ui:lint -- --base HEAD`、`npm run ui:browser` 全部通过。实际画布通过临时隔离 fixture 验证顶部与垂直居中几何结果、单步撤销、二级菜单剩余项目、两对象时等距禁用、Enter 执行与 Esc 关闭。

截图：`/tmp/prota-alignment-after-{1440,1024,860}.png`。复核七项：2/2/2/2/2/2/2。本次不涉及加载、错误与空态变更。

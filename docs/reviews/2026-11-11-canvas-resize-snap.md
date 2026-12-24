# 无限画布缩放吸附复检

范围：共享无限画布编辑器的选区缩放、参考线与文本自适应高度。复用现有参考线、选择框和 Alt/Shift 操作约定，无新增控件或 Token，不修改业务画板、元数据或历史版本。

| 级别 | 证据 | 条款 | 影响 | 修复 | 复检 |
| --- | --- | --- | --- | --- | --- |
| P1 | `app.js` 的 scale 分支直接调用 resizeSelection，只有 move 分支调用 snap | §4 Canvas tool / §6.7 | 缩放无法精确贴齐其他对象 | 在 canvas-core.js 增加 snapResize，按活动边缘计算吸附，保留对侧锚点与尺寸下限 | 八方向、缩放阈值、Shift 比例、多选单测通过；文本右边缘浏览器吸附通过 |
| P2 | 实际缩放截图中，文字重新换行后底部手柄低于文本框；updatePositions 先于 fitContentHeight 更新选择框 | §4 状态同步 | 手柄位置滞后 | 高度自适应后刷新分组包围盒和选择框；参考线以实际结果校验 | 浏览器断言选择框高度等于文本高度；截图复核通过 |

真实页面截图：`/tmp/prota-resize-snap-evidence/resize-before-{1440,1024,860}.png` 与 `resize-snapped-{1440,1024,860}.png`。before 是同次操作缩放前，非旧代码截图。已查看 1440 和 860 的实际吸附截图，参考线穿过文本右边缘及目标左边缘，文本无裁切、工具可达。

验证：

- `node --test tests/canvas-core.test.mjs tests/canvas-editor-upgrade.test.mjs tests/canvas-baseline.test.mjs`：30 项通过。
- `node tests/canvas-resize-snap.browser.mjs`：1440/1024/860 宽度，文本吸附、参考线、Alt 临时释放、Esc 回滚、一次撤销、文字无裁切及保存重载通过。
- `node tests/canvas-text-autofit.browser.mjs`：输入、变宽/变窄、删字缩短、保存重载通过。
- `npm run ui:tokens:check`、`npm run ui:test`（7 项）、`npm run ui:lint -- --base HEAD`：通过。
- `npm run ui:browser`：组件契约页 1440/1024/860/390，焦点、Esc 和减少动效通过；不代替上述真实画布回归。

未覆盖：触屏缩放吸附、在实际生产分享域名验证。未发现本次范围内未解决的 P0/P1。键盘检查覆盖 Alt、Esc、撤销和保存；本次未引入键盘可聚焦组件。

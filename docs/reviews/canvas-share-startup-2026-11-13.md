# 分享启动首屏作者按钮隔离（2026-11-13）

范围：共享无限画布启动器、产品编辑器外壳的初始可见性、作者模式恢复和健康检查。不改用户业务画板、固定状态、分享数据或已发布部署。

## Review → 修复 → 复检

| 级别 | 证据 | 规范 | 修复 | 复检 |
| --- | --- | --- | --- | --- |
| P1 | 真实静态分享中暂停 `app.js`，旧外壳显示「把想法放到画布上」及「添加画板 / 交给 Agent」；`/tmp/prota-share-startup-before-1440.png` | §4、§6.7、§7 | 空引导默认 hidden；作者操作默认 hidden，确认可编辑模式后才显示；分享无空文档作者引导 | 同场景首屏截图 `/tmp/prota-share-startup-{1440,1024,860}.png`，按钮均不可见 |
| P2 | 初始空画布还绘制了尚未初始化图标的左右工具条 | §1、§3 | 外壳等到 canvas ready 再绘制；启动器等样式加载后才插入外壳 | 三视口首屏截图仅保留中性背景与分享宿主，不出现空工具条 |

未发现 P0。本次范围无未解决 P0/P1。用户未回复按钮原文；根据实际复现，将修复精确限定为产品空画布的这两个作者按钮，没有猜测或删除业务 Demo 内的按钮。

实现文件：`src/templates/infinite-canvas/index.html`、`styles.css`、`app.js`、`src/canvas-runtime/boot.js`；升级检查在 `portal/shell.js`。Runtime 66，连线编辑器版本不变。无新增 Token、强调色、侧栏、说明文案或 `!important`。新可见性选择器只作用于编辑器外壳，与 iframe 业务 CSS 隔离。

验证：

- `node tests/canvas-shared-runtime.browser.mjs`：真实 prepare 与私有网关；暂停 app.js 后三视口初始状态；本地真实空文档仍显示作者两个按钮及工具；初始化后的只读分享、控件连线、原数据字节不变、离线 ZIP，通过。
- 用 Git HEAD 的旧外壳替换隔离测试包重放同一场景，首屏断言按预期失败（empty visible 为 true），截取修复前证据；没有回滚工作区源码。
- `node --test tests/canvas-editor-upgrade.test.mjs`：12 项通过。
- `python3 -m unittest tests.test_canvas_store tests.test_canvas_runtime_package`：24 项通过。
- `npm run ui:tokens:check`、`npm run ui:test`、`npm run ui:lint -- --base HEAD`、`npm run ui:browser`、`git diff --check`：通过。
- 补充回归：连线编辑和实际控件拖出、恢复及保存重载。

已查看修复前 1440 截图和修复后 1440/860 截图。七项检查：核心任务、低噪声布局、原排版、现有 Token、启动/失败/作者状态、三视口、iframe 与数据隔离均满足本次范围要求。旧静态分享固定旧 Runtime，用户重新更新分享后才生效，本轮未代为部署。

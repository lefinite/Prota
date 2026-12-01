# 分享控件连线丢失 Review（2026-11-12）

范围：共享 Runtime 的控件页面身份校验、静态分享/ZIP 加载与运行时升级检查。未改动用户工作区、已发布分享、画布数据或恢复数据库。沿用现有产品外壳与 Token，没有新增样式。

## 复现证据

读取用户已发布的 `auth-phone-web-v3-static.html` 对应的冻结快照，在只读静态服务器上重现：26 条保存连线，仅 11 条成功渲染；缺失的 15 条全部有控件锚点，已加载的 iframe 均处于 complete。将修复后的连线模块用于同一快照，26 条全部可路由，没有缺失或 unroutable。随后使用新运行时真实生成独立的候选静态产物，未拦截 JS，再次验证 26/26。候选产物中的 canvas-data.js 与所有 boards 文件均与原分享逐字节一致。

| 级别 | 证据 | 违反规范 | 原因与修复 | 复检 |
| --- | --- | --- | --- | --- |
| P1 | `canvas-connections.js:pageKey/resolveAnchor`，原分享 11/26 | §4、§6.7 | 锚点存了本机绝对 pathname，分享冻结目录改变前缀后整条线被过滤。按 `boards/…` 规范化页面身份，读取时兼容旧绝对路径 | 实际分享 26/26；HTTP 网关测试通过 |
| P1 | ZIP 真正解压后通过 file:// 打开，旧锚点无法访问 iframe DOM | §4 | 普通浏览器本地 iframe 是不透明来源。DOM 不可读取时保留画板级关系，用 data-anchor-fallback 和 title 说明；不假装精确定位了控件 | 断网、无特殊浏览器启动参数，ZIP 连线存在且 fallback 标识正确 |
| P2 | 原有浏览器回归只测编辑态控件和普通分享节点 | §7 | 缺少真实冻结路径上的旧控件锚点断言。共享 Runtime 浏览器回归增加旧锚点、真实网关、响应式/缩放、数据字节保护和离线 ZIP | 三种宽度及离线回归通过 |

P0：未观察到数据丢失。修复范围内无未解决 P0/P1；线上部署尚未更新。

实现：新锚点使用可移植页面身份；旧锚点只在读取时兼容，不迁移业务数据。保留 hash、标题/表单摘要与 selector/tag/text 校验；真实业务切页、隐藏或删除控件仍按原交互规则隐藏对应控件连线。对页面摘要按结构裁剪，避免先截断 JSON 导致无效身份。Runtime 65 / 连线编辑器 22，Portal 健康检查同步。

## 验证

- `node --test tests/canvas-connections.test.mjs tests/canvas-editor-upgrade.test.mjs`：29 项通过。
- `python3 -m unittest tests.test_canvas_store tests.test_canvas_runtime_package`：24 项通过。
- `node tests/canvas-shared-runtime.browser.mjs`：真实 prepare + 私有网关 + 旧绝对锚点 + 1440/1024/860 宽度与 focus + 原数据字节不变 + 原始 ZIP 断网 file://，通过。
- `node tests/canvas-control-connections.browser.mjs`：实际控件连线、空白创建、切页/隐藏/恢复/删除、重载，通过。
- `npm run ui:tokens:check`、`npm run ui:test`、`npm run ui:lint -- --base HEAD`、`npm run ui:browser` 与 `git diff --check`：通过。
- 截图：`/tmp/prota-share-lines-before.png`、`/tmp/prota-share-lines-after.png`；真实分享夹具 `/tmp/prota-shared-anchor-{1440,1024,860}.png`。

候选修复产物：`/var/folders/1s/vllvqnrn3vj0znvhypb2pl1h0000gn/T/prota-share-lines-repair-6u0grq9j/repair-summary.json`。这是单份分享的本地验证产物，未部署，不能直接替代包含其他已发布分享的整站构建。

已发布静态分享冻结 Runtime，不会跟随本地修复变化；要使现有链接恢复，需要重新发布对应分享，并保留其他分享、原访问策略和原内容快照。本轮没有执行线上替换。候选构建发现原分享 v2 README 的历史引用缺失，本次未扩大到修复该无关历史引用。

七项判定：本次修复未引入新的信息层级、布局、排版或 Token；实际截图、键盘和三视口检查通过，iframe 与业务版本隔离保持。对 file:// 降级的限制明确披露；不宣称浏览器无法访问的控件已被精确定位。

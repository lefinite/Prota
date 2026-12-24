# 画布文本统一与缩放修复

范围：共享无限画布文本渲染、导入默认值、原位编辑、角点缩放；不改变内部业务画板的样式。仅把本次聊天创建的两条繁简产品说明改为默认字号与行高，保留当前文案和其他对象。

| 级别 | 证据 / 问题 | 修复 | 复检 |
| --- | --- | --- | --- |
| P1 | app.js 的 scale 手势只取文本新宽度，字号不参与缩放；纵向手柄被忽略 | 角点按比例缩放字号、宽度与相对内边距，左右边仅换行；北侧保持下沿锚点 | 实际指针操作验证 20→30px、H3 23.6→35.4px、撤销、Esc 与重新加载通过 |
| P1 | 普通、markdownDocument、关联 PRD 按来源分支渲染/编辑；创建默认 20/16px、内边距 16/28px，Agent 又写入 padding:0 | 一个文本渲染与原位编辑入口；统一新建/粘贴/导入 20px，默认行高1.55、边距.8em；来源只影响保存位置 | 三种来源相同字号时，正文20px、H3 23.6px、行高31px、边距16px完全一致 |
| P1 | 标题通用 margin 与首元素 reset 特异性不一致，会叠加顶部空白 | 标题与正文同一作用域，第一标题顶距0 | 浏览器断言 margin-top=0 |
| P2 | 导入文档专属工具栏、白底与普通文本不一致 | 原位编辑全部无工具栏、透明；展开编辑作为所有文本通用菜单动作 | 原有 Markdown、Mermaid、列表续写、展开编辑测试通过 |

历史节点的用户字号/行高保留，字号仍可由样式面板或角点调整；旧 padding 字段仅兼容读取数据，不再决定文本内边距。关联 PRD 的源文件同步、冲突检测及保存方式不变。

验证：
- ui:tokens:check、ui:test、ui:lint -- --base HEAD、ui:browser 均通过。
- canvas-core / canvas-editor-upgrade 单元测试通过。
- canvas-unified-text.browser.mjs：1440 / 1024 / 860，来源一致性、角点缩放、左右换行、Esc、undo、save/reload。
- canvas-plain-text、canvas-markdown、canvas-resize-snap、canvas-text-autofit 浏览器回归通过。
- canvas-shared-runtime：共享热更新、历史入口、固定运行时分享、私有访问、ZIP 和 file:// 离线测试通过。
- 实际繁简体转换页面读 DOM 确认两条产品说明均为20px正文、23.6px H3、31px行高、16px内边距，无内容裁切。
- 截图：work/text-unification-evidence/text-before.png、text-unified-{1440,1024,860}.png、text-scaled-{1440,1024,860}.png。

七项复检：核心任务2、版式2、可读性2、组件一致2、交互2、响应式/键盘1、样式隔离与数据安全2，合计13/14。画布核心操作验证至860px；390px仅验证产品工具组件，不声明完整画布编辑适配。无未解决P0/P1。

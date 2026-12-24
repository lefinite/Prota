# 无限画布 · Agent 协议速查

> 编辑器由产品共享 Runtime 提供；本文只说明业务 Agent 需要关心的最小契约。不要复制或修改编辑器运行文件。

## 1. 目录结构

```text
src/pages/{project_id}/{page_id}/{version}/
├── index.html          # 共享 Runtime 启动入口（禁止修改）
├── canvas-data.js      # 纯 JSON 布局与连线（window.PROTA_CANVAS = {...};）
├── assets/             # 当前版本本地图片等静态资源（可选）
└── boards/
    └── {board_id}/     # 单个业务画板，完全自包含
        ├── index.html
        ├── styles.css
        └── app.js
```

推荐用安装目录工具一键初始化与同步双配置（避免手改大型配置文件）：

```bash
node <APP_ROOT>/tools/prota-page.mjs init-canvas --project <projectId> --page <pageId> --name "<页面名>"
node <APP_ROOT>/tools/prota-page.mjs iterate --project <projectId> --page <pageId>
node <APP_ROOT>/tools/prota-page.mjs sync
```

## 2. `canvas-data.js` 格式

必须是纯 JSON 赋值，禁止写执行逻辑：

```js
window.PROTA_CANVAS = {
  "schemaVersion": 1,
  "revision": 0,
  "nodes": [
    {
      "id": "home",
      "type": "board",
      "name": "首页",
      "x": 0,
      "y": 0,
      "width": 1440,
      "height": 900,
      "src": "boards/home/index.html"
    }
  ],
  "edges": [
    {
      "id": "e1",
      "fromInstanceId": "home",
      "toInstanceId": "detail",
      "label": "点击查看",
      "kind": "main",
      "fromPort": "right",
      "toPort": "left"
    }
  ],
  "viewport": { "x": 120, "y": 100, "zoom": 1 }
};
```

- `id`：稳定标识，仅含字母、数字、`_`、`-`。
- `type`：`board` | `text` | `note` | `rect` | `ellipse` | `image` | `group`。
- 坐标 `x`/`y` 始终为世界坐标。常用尺寸：手机 H5 `390×844` / `412×915`，平板 `834×1194`，桌面 Web `1440×900`；多画板横向间距 `120–160px`。
- `edges`（可选）：`kind` 为 `main` | `exception`；`fromPort`/`toPort` 为 `auto` | `left` | `right` | `top` | `bottom`。

## 3. 画板状态契约（支持固定/恢复状态）

在每个业务画板 `app.js` 中挂载纯 JSON 状态捕获与恢复接口：

```js
window.ProtaBoardState = {
  version: 1,
  capture() { return structuredClone(appState); },
  restore(data) { appState = structuredClone(data); render(); }
};
```

- `capture()` 返回纯 JSON（≤ 256 KB），包含当前视图、筛选、标签、弹窗与演示数据。
- `restore(data)` 直接替换状态并重绘，不触发副作用请求或重放提交。

## 4. 自包含与隔离

- 业务画板仅使用相对路径、内联 SVG、原生 CSS/JS，不引用外网 CDN、模板目录或其他版本文件。
- 保证在 `iframe`、ZIP 打包与离线 `file://` 下均可独立运行与交互。

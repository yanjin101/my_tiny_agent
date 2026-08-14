# screen-mcp

screen 工具服务的**引擎**（自研 MCP server：截图 + Win32 FFI + v6 双通道 OCR + 自动放大 + YOLO 图标检测 + 15 个暴露 screen_* 工具）。移植自参考源 `mcp_service/mcp_tools/screen-mcp/`（参考源 = MYPI_REF），09 移植：复制实现 + scope 原语解耦改造——**vision 层不重复移植**，复用 07 已移植的 `src/ocr/`（同源，import 改为 `../ocr/*`）。

## 是什么

screen-mcp = 大脑控制小脑（kimi）操作屏幕的引擎本体，被消费层 `src/screen-tools/`（ScreenMcpBridge）spawn 为 stdio MCP server：

- **感知**（`screen_perceive` / `screen_perceive_region`）：GDI 截图 → Paddle v6 det+批量 rec（`../ocr/paddle.ts`）+ win OCR 常驻进程（`../ocr/win-ocr.ts`）双通道并行 → IoU 择优合并（`../ocr/merge.ts`）→ 低置信 2x 放大重识别（`../ocr/upscale.ts`）→ digest 确定性信号（content_changed / no_progress / blank_region）
- **确定性原语**（`screen_act` / `screen_layout_windows` / `screen_windows_list` / `screen_window_move` 等）：Win32 FFI 直调 user32/gdi32（`win32/ffi.ts`），零 OCR
- **截图缓存**（`cache.ts`）：整图指纹 + 行级 diff（只 OCR 变化行）+ contentRect 记忆

**与消费层的边界**：引擎不注册（computer-use 未注册拍板延续），唯一入口 = `bin/screen-mcp.js`（`SCREEN_MCP_BIN` env 探测，见 screen-tools/screen-bridge.ts）。工具面 schema 唯一事实源在引擎（MCP tools/list 运行时拉），消费层只按白名单暴露 13 个。

## 模块结构

```
src/screen-mcp/
├── types.ts               ← 模块类型兼容入口（re-export src/types.ts，满足 module-structure check）
├── bin/screen-mcp.js      ← CLI 入口（help --json / JSON 输出 / ERR_XXX；设 SCREEN_MCP_ROOT env）
├── src/
│   ├── types.ts           ← 引擎类型单一事实源（SCREEN_TOOLS 14 个契约 / PerceiveResult / OcrBlock…）
│   ├── cache.ts           ← 截图缓存（整图指纹 + 行级 diff + contentRect）
│   ├── digest.ts          ← 感知消化 + 指纹跟踪（content_changed / no_progress 确定性信号）
│   ├── mcp-server.ts      ← stdio MCP server（工具实现 + 协议主循环，最大文件）
│   ├── self-test.ts       ← 闭环验证（self-test）+ 性能基准（perf）
│   ├── index.ts           ← CLI 命令分发（mcp / self-test / perf / ffi-smoke）
│   ├── ocr 依赖           ← 复用 src/ocr/（paddle/win-ocr/merge/upscale/bmp/recognize，同源不重复移植）
│   └── win32/
│       ├── ffi.ts            ← Win32 FFI 原语（koffi 直调 user32/gdi32；仅 Windows）
│       ├── capture-session.ts ← GDI 截图会话（DC 复用，design 2.5）
│       └── ffi.smoke.ts      ← FFI 冒烟（真实窗口验证，不 mock）
└── tests/smoke-screen-tools.mts ← 消费层全链路真实冒烟（entry.ts → MCP 面 → 引擎）
```

## 环境变量（全注入，不硬编码——no-user-path）

- `SCREEN_MCP_ROOT` —— 引擎根（`bin/screen-mcp.js` 设置，`cliRoot()` 消费）
- `OCR_MODELS_DIR` / `OCR_MODEL_VERSION` —— 模型目录/版本（src/ocr 内部处理，引擎无需再传；默认 `.mypi/models` v6）
- `OCR_PROJECT_ROOT` / `OCR_VENV_PY` —— win OCR 项目根/venv python（src/ocr 内部处理）

## CLI

`node src/screen-mcp/bin/screen-mcp.js help`（Schema）/ `mcp`（stdio server，被消费层 spawn）/ `self-test`（闭环验证）/ `perf`（性能基准）/ `ffi-smoke`（FFI 冒烟）。

## 测试

- 引擎自测：`node src/screen-mcp/bin/screen-mcp.js self-test`（需模型就绪——`.mypi/models` 已部署 v6；某环节环境不满足（如 koffi 需真实屏幕）记录失败项）
- 消费层冒烟：`npx tsx src/screen-mcp/tests/smoke-screen-tools.mts`（真实链路：entry.ts → MCP 面 → 引擎 → window-facts）
- vision 纯函数测试：已由 `src/ocr/ocr.test.ts` + `src/ocr/win-ocr.test.ts` 覆盖（07 移植，不重复）

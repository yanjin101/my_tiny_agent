# screen-tools

screen 工具服务的**消费层**——小脑唯一 MCP 面（MCP stdio / streamable-http server 形态），screen-mcp 引擎内部封装不外露。移植自参考源 `openhand_service/tools/`（参考源 = MYPI_REF），08 移植：复制实现 + 适配（mcp-client 复用、venv/引擎路径 env 注入、win32-place 迁入本目录）。

## 是什么

screen 工具服务 = 大脑（本 agent）控制小脑（kimi）操作屏幕的唯一通道：**15 个暴露 screen_* 工具**（暴露面白名单，见 types.ts `EXPOSED_TOOL_NAMES`），经 MCP server 暴露给 kimi 会话。screen-mcp 引擎细节（截图 + v6 双通道 OCR + 择优 + digest 确定性信号 + YOLO 图标检测）由 `ScreenMcpBridge` 封装，小脑只见 screen_*，不见 desktop_* 内部原语。**plan 56/59：`OBSERVE_TOOL_NAMES`（感知类白名单 7 个：perceive/region/title/list/size/input_method/icons）——brain-link cu_observe 只读观察通道用（大脑眼睛，同步返回）**。

**链路（08 移植，computer-use 未注册拍板延续）**：
- `index.ts` 门面组装：`ScreenMcpBridge`（spawn 自研 screen-mcp）+ `dispatchScreenTool`（14 工具分发）+ `startScreenToolServer`（stdio 协议）
- `screen-bridge.ts` = 消费层与引擎唯一后端入口：`call(desktop_*, args)` 内部映射 `screen_*`（S11 适配层）
- `layout.ts` = Python 确定性原语（window-facts 只读窗口枚举 + win32-place 布局/清障），venv 复用 `.mypi/ocr-venv`（OCR_VENV_PY env 覆盖）
- `digest.ts` = 感知指纹（content_changed / no_progress 确定性信号）+ 消化摘要
- `http-mcp.ts` = streamable-http 长驻传输层（service 管理生命周期，日志目录 SCREEN_TOOLS_LOG_DIR env 注入）

**环境变量（全注入，不硬编码——no-user-path）**：
- `OCR_PROJECT_ROOT` —— 项目根（layout 脚本路径基准；默认从 cwd 向上探测 src/screen-tools/ 标志）
- `OCR_VENV_PY` —— Python venv 可执行文件（默认 `.mypi/ocr-venv/Scripts/python.exe`，回退 `python`）
- `SCREEN_MCP_BIN` —— screen-mcp 引擎脚本路径（默认项目内 `src/screen-mcp/bin/screen-mcp.js`；引擎未移植时返回 null → `ERR_SCREEN_MCP_NOT_FOUND`）
- `SCREEN_TOOLS_LOG_DIR` —— http 长驻日志目录（未设 = 静默）

## 模块结构

```
src/screen-tools/
├── types.ts              ← 模块类型单一事实源（ScreenToolSchema/PerceiveResult/EXPOSED_TOOL_NAMES + toWindows）
├── mcp-client 依赖       ← 复用 src/tools/builtins/mcp/mcp-client.ts（06 移植，re-export MCP_PROTOCOL_VERSION/McpServerConfig/MCPToolInfo/CallToolResult）
├── timeout.ts            ← withTimeout 超时包装（复制自 openhands-tools/timeout.ts，模块自包含）
├── throttle.ts           ← 鼠标事件节流（≥120ms 人类节奏，坑 21）
├── digest.ts             ← 感知消化 + 指纹跟踪（确定性信号）
├── layout.ts             ← Python 确定性原语（window-facts + win32-place，venv 探测）
├── screen-bridge.ts      ← ScreenMcpBridge（desktop_* → screen_* 映射，唯一 spawn 引擎点）
├── dispatch.ts           ← 13 screen_* 工具分发（参数转换）
├── server.ts             ← MCP stdio server（协议分发 + 5s 超时预算）
├── http-mcp.ts           ← streamable-http 长驻传输层（SDK，每请求独立 McpServer）
├── index.ts              ← 门面（startScreenToolService / startScreenToolServiceHttp）
├── entry.ts              ← ⚠️ 遗留 stdio 进程入口（审查：生产无人 spawn——service 拉起 http-entry-screen 8123，小脑 mcpConfig 指 http URL；仅 smoke 测试保留）
├── http-entry-screen.ts  ← http 长驻进程入口（service 拉起，--port 参数）
├── win32-place.py        ← 布局原语（ShowWindow + SetWindowPos，2026-08-05 迁入）
└── screen-tools.test.ts  ← 全 mock 测试（mock call/exec，不依赖真实引擎/屏幕/Python）
```

## 核心 API

- `startScreenToolService({bridge?, server?})` —— stdio MCP server 入口（`ScreenToolServerOptions` 注入 input/output 供测试）
- `startScreenToolServiceHttp({port, bridge?})` —— http 长驻入口（service 管理生命周期）
- `ScreenMcpBridge.call(desktop_*, args)` / `listTools()` —— 引擎唯一后端入口（运行时工具面拉取，消费层不维护 SCREEN_TOOLS 副本）；`listTools()` 消费引擎 tools/list 后调 `cacheScreenToolSchemas` 填充完整 schema 投影（plan 55）
- `getScreenToolSchema(name)` / `cacheScreenToolSchemas(tools)` / `resetScreenToolSchemaCache()` —— 按名取工具 schema（plan 55 升级：**完整 schema 投影优先**（运行时拉取的引擎 schema，含 description——校验 + 描述同源），未缓存回退必填字段镜像（校验不依赖拉取成功）；`cacheScreenToolSchemas` 由 ScreenMcpBridge.listTools 填充；reset 供测试隔离）
- `dispatchScreenTool(ctx, name, args)` —— 14 工具分发（未知工具抛 `ERR_SCREEN_TOOL_UNKNOWN`）
- `digestPerceive(call, targetHwnd?, region?)` —— 感知消化三模式（全屏/窗口/区域）
- `trackProgress` / `normalizeProgressKey` —— 指纹确定性信号（content_changed / no_progress）

## Scope 归属（08 移植）

screen 工具服务 = **进程级单例**（stdio server 单实例 / http 长驻独立进程），状态（节流 lastMouseTs、指纹 progressState）模块级共享，与参考源语义一致，不引入 per-session 状态（被管小脑会话身份在壳层，不在此模块）。

## 测试

`npx tsx src/test/run-all.ts`（注册于 run-all，串行执行）。全 mock：mock call + mock Python exec + mock McpClient 工厂，不依赖真实引擎/屏幕/Python。快速聚焦：`npx tsx src/test/run-all.ts --only screen-tools`（run-all 支持 `--only <name>` 子串过滤）。

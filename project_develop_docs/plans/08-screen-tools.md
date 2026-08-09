# Plan: 08-screen-tools — screen 工具服务（消费层 + 自研引擎，computer-use 链路）

> 创建日期: 2026-08-09 23:00
> 场景: 用户拍板"a 做好了这个工具完全可以开子agent让子agent粗糙的使用，具体使用方法可以参考原项目的test验证过程"（2026-08-09）——移植参考源 screen 工具服务（消费层 openhand_service/tools/ 剩余 + 引擎 mcp_service/mcp_tools/screen-mcp/ 核心），vision 层复用 07 已移植 src/ocr/，服务独立（不注册）供子 agent 经 MCP 连接使用。
> 状态：已完成（2026-08-09 消费层 + 引擎全部验收达成；消费层测试 29 绿 + 引擎 self-test 10/10 + 全链路 smoke exit=0；对抗式审查 agent-21 代码/spec 无🔴 5🟡 + agent-22 文档/流程无🔴 7🟡 已处置，审查报告落盘 audits/2026-08-09-screen-tools-review.md；引擎子计划见 plans/09-screen-mcp.md）
> 关联 spec: `project_develop_docs/specs/modules/screen-tools.md`
> 关联 design: `project_develop_docs/designs/screen-tools.md`
> Blocked by: 07-ocr（已完成）——vision 层复用 src/ocr/

## 变更范围

**新增 `src/screen-tools/`**（消费层，MCP 面，与 openhands-tools 平级）：
- `types.ts` — EXPOSED_TOOL_NAMES（11 白名单）+ PerceiveResult/CmdResult/WindowTitleResult/ToolCall/toWindows
- `mcp-client.ts` — McpClient（stdio JSON-RPC 2.0：initialize/tools/list/tools/call，pending Map）
- `screen-bridge.ts` — ScreenMcpBridge（desktop_*→screen_* 映射 + spawn 引擎 + 错误映射 ERR_SCREEN_MCP_*）+ resolveScreenMcpBin（SCREEN_MCP_BIN env > 项目内探测）
- `dispatch.ts` — dispatchScreenTool（12 工具分发 + 参数转换）
- `digest.ts` — digestPerceive（透传）+ trackProgress 指纹（content_changed/no_progress）
- `throttle.ts` — throttledMouse（≥120ms）+ sleep
- `layout.ts` — Python 确定性原语封装（execSync + window-facts.py + win32-place.py，venv 探测接 .mypi/ocr-venv）
- `server.ts` — startScreenToolServer（MCP stdio：initialize/tools/list/tools/call，5s 预算，input/output 可注入）
- `index.ts` — 门面（startScreenToolService/Http，白名单过滤）+ re-export
- `entry.ts` — MCP stdio 进程入口
- `http-entry-screen.ts` — http 长驻入口（--port 8123）
- `win32-place.py` — ctypes 布局原语（ShowWindow/SetWindowPos）
- `screen-tools.test.ts` — 全 mock 测试（dispatch/server mock call + mock exec + 虚拟流；bridge clientFactory fake）
- `README.md` — 模块认知

**新增 `src/screen-mcp/`**（自研引擎，vision 复用 src/ocr/）：
- `bin/screen-mcp.js` — CLI 入口（help/mcp/self-test/perf/ffi-smoke）
- `src/index.ts` — 子命令分发
- `src/types.ts` — SCREEN_TOOLS（14 工具 schema）+ PerceiveResult/UiElement
- `src/mcp-server.ts` — 14 工具注册 + 感知链路（并行→合并→放大→diff→ROI）
- `src/self-test.ts` — runSelfTest（模型/推理/性能/原语/工具面）
- `src/cache.ts` — ScreenshotCache（指纹 16 条 + 行基线 + contentRect）
- `src/digest.ts` — 引擎侧 digestPerceive + trackProgress
- `src/win32/ffi.ts` — koffi 直调 user32/gdi32（窗口枚举/截图/输入）
- `src/win32/capture-session.ts` — GdiCaptureSession（会话复用 + 24H2 黑屏修复）
- `src/win32/ffi.smoke.ts` — 真实 koffi 冒烟
- `tests/smoke-screen-tools.mts` — 全链路真实冒烟
- `README.md` — 模块认知

**新增 `built-in-cli/window-facts/`**：
- `bin/window-facts.py` — ctypes 窗口事实源（list/active/self-test）
- `README.md` + `window-facts.test.ts`

**改动**：
- `package.json` — dependencies 加 `koffi`（^2.16.3，Win32 FFI）
- `project_develop_docs/specs/project/check.config.json` — module-boundaries 登记 `screen-tools → screen-mcp` 禁止红线（进程边界）
- `src/test/run-all.ts` — 注册 screen-tools 测试
- `AGENTS.md` — 结构树补 `src/screen-tools/` + `src/screen-mcp/` + `built-in-cli/window-facts/`；移植节奏补 08
- `project_develop_docs/designs/README.md` — 索引补 08

**不改动**：src/openhands-tools/（cu_*/e2e_* 平级不混）；src/openhands-client/（tool-service/mcp-config 不移植）；src/ocr/（vision 复用不重复）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` 通过（tsc --noEmit 零错误，含新模块）
- [x] `npm run test` 通过（screen-tools.test.ts 全绿 + 原有测试不回归）
- [x] `npm run check` 通过（module-structure：新模块 types.ts 存在；module-boundaries：screen-tools→screen-mcp 红线登记；no-user-path 零违规）
- [x] `npm run verify` 通过（含 verify:decouple / verify:store 断言）
- [x] screen-tools.test.ts 全绿：工具面 11 白名单 / dispatch 12 工具映射（mock call+exec）/ server 协议（initialize/tools/list/call 成功+错误+超时）/ ScreenMcpBridge desktop_*→screen_* 映射（clientFactory fake）/ 指纹（content_changed/no_progress）/ 节流 / 超时
- [x] 引擎 self-test 全绿：`node src/screen-mcp/bin/screen-mcp.js self-test`（模型就绪/引擎加载/批量推理/性能 ≤1s/确定性原语/工具面 14/win-ocr 可用）——模型就绪后
- [x] smoke:screen-tools 全绿：真实 spawn entry.ts → initialize → tools/list 断言 11 个 screen_* → execFileSync window-facts active 拿真实 hwnd → tools/call screen_window_title 真实调用
- [x] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/screen-tools/ src/screen-mcp/` 无命中（http-mcp.ts 参考源的盘符 fallback 已去除）
- [x] src/screen-tools/ 不 import src/screen-mcp/（进程边界，module-boundaries 红线登记）；src/screen-mcp/ → src/ocr/ 允许（默认不拦）
- [x] 注册未接入（无 ToolRegistry 注册）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表——koffi 新增/复用 ocr-venv/tool-service 不移植/三接缝验证 已登记）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（src/screen-tools/README + src/screen-mcp/README + built-in-cli/window-facts/README）
- [x] AGENTS.md 结构树 + 移植节奏同步（screen 工具服务 08 已移植）
- [x] 坑记录分流（审查报告/已知坑——koffi 原生模块版本、venv 探测路径、进程边界）

## 实施步骤（分步，每步可验证）

### 步骤 1：依赖与环境准备
- [x] `package.json` 加 koffi（^2.16.3），npm install（验证 node ABI 兼容）
- [x] 建 `.mypi/temp`（引擎临时目录）
- [x] 复制参考源 `built-in-cli/window-facts/`（py + README + test）→ 本项目同路径
- [x] 复制参考源 `openhand_service/tools/win32-place.py` → `src/screen-tools/win32-place.py`

### 步骤 2：消费层移植（src/screen-tools/）
- [x] 移植 types.ts / mcp-client.ts（补 MCP_PROTOCOL_VERSION/McpServerConfig/MCPToolInfo 导出，对齐 06 已移植的 src/tools/builtins/mcp/mcp-client.ts 复用判断）
- [x] 移植 throttle.ts / digest.ts / layout.ts（layout venv 探测改 .mypi/ocr-venv + OCR_VENV_PY env）
- [x] 移植 screen-bridge.ts（resolveScreenMcpBin：SCREEN_MCP_BIN env > 项目内 src/screen-mcp/bin/screen-mcp.js 探测；去硬编码路径）
- [x] 移植 dispatch.ts / server.ts / index.ts / entry.ts / http-entry-screen.ts（http-mcp.ts 复用 06 已移植版，日志目录 env 注入）
- [x] 移植 screen-tools.test.ts（mock 化，注册 run-all）

### 步骤 3：引擎移植（src/screen-mcp/）
- [x] 移植 types.ts / cache.ts / digest.ts（import 复用 src/ocr/）
- [x] 移植 win32/ffi.ts / capture-session.ts / ffi.smoke.ts（koffi）
- [x] 移植 mcp-server.ts（感知链路编排，vision import 改 src/ocr/，env 接 OCR_*）
- [x] 移植 self-test.ts / bin/screen-mcp.js / src/index.ts（SCREEN_MCP_ROOT env）
- [x] 移植 tests/smoke-screen-tools.mts（全链路）

### 步骤 4：集成与验证
- [x] run-all 注册 screen-tools 测试 + 引擎 self-test 脚本（package.json scripts）
- [x] check.config.json module-boundaries 登记 screen-tools→screen-mcp 禁止红线
- [x] AGENTS.md / designs README / 模块 README 同步
- [x] `npm run verify` 全绿
- [x] 引擎 self-test + smoke 真实跑通（模型就绪后）

## 回滚方案

- 各步骤独立提交，任一步失败回退该步
- 引擎/消费层/环境三块独立，可部分回退（如 koffi 不兼容 → 回退步骤 1 依赖变更，消费层 mock 测试不受影响）

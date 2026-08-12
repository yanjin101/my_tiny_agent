# Spec: screen-tools（screen 工具服务——消费层 + 引擎，computer-use 链路）

> 创建日期: 2026-08-09 23:00
> 场景: 用户拍板"a 做好了这个工具完全可以开子agent让子agent粗糙的使用，具体使用方法可以参考原项目的test验证过程"（2026-08-09）——移植参考源 screen 工具服务（消费层 openhand_service/tools/ 剩余 + 引擎 mcp_service/mcp_tools/screen-mcp/ 核心），vision 层复用已移植的 src/ocr/。

## 业务场景

agent 需要操作电脑屏幕（感知 + 输入）：screen 工具服务 = **消费层（MCP 面）+ 自研引擎（screen-mcp）** 两层。消费层暴露 13 个 screen_* 工具（MCP stdio/http server），经 ScreenMcpBridge spawn 引擎并映射 desktop_*→screen_* 调用；引擎做截图（koffi GDI）、感知（Paddle + win OCR 双通道，复用 src/ocr/）、输入（鼠标/键盘/窗口）。**computer-use 未注册拍板延续**——服务独立存在，供子 agent 经 MCP 连接"粗糙使用"（用户拍板 2026-08-09）。

## 功能范围

### 什么要做

**消费层 `src/screen-tools/`**（MCP 面，与 openhands-tools 平级）：

- `screen-bridge.ts` — ScreenMcpBridge（desktop_*→screen_* 映射 + spawn 引擎子进程 + 错误映射 ERR_SCREEN_MCP_*）
- `dispatch.ts` — dispatchScreenTool（12 工具分发：act/back/scroll_page/click/type/hotkey/perceive 系列/layout/clear_obstacles/window_title）
- `digest.ts` — digestPerceive（透传引擎结果）+ trackProgress 指纹（content_changed/no_progress 确定性信号）
- `throttle.ts` — 鼠标节流 throttledMouse（≥120ms 人类节奏）+ sleep
- `layout.ts` — Python 确定性原语封装（getActiveHwnd/cmdWindowTitle/cmdLayoutWindows/cmdClearObstacles，ctypes）
- `types.ts` — EXPOSED_TOOL_NAMES（11 白名单）+ PerceiveResult/CmdResult/WindowTitleResult/ToolCall/toWindows
- `mcp-client.ts` — **复用** 06 已移植的 `src/tools/builtins/mcp/mcp-client.ts`（补 MCP_PROTOCOL_VERSION/McpServerConfig/MCPToolInfo/CallToolResult 导出，re-export）
- `server.ts` — startScreenToolServer（MCP stdio server，initialize/tools/list/tools/call，5s 预算）
- `index.ts` — 门面（startScreenToolService / startScreenToolServiceHttp，白名单过滤）+ re-export
- `entry.ts` — MCP stdio 进程入口
- `http-entry-screen.ts` — http 长驻入口（`--port` 默认 8123）
- `win32-place.py` — ctypes 布局原语（ShowWindow/SetWindowPos，纯标准库）
- `screen-tools.test.ts` — 移植（mock call/exec/流，不依赖真实引擎）

**引擎 `src/screen-mcp/`**（自研 screen-mcp，vision 层复用 src/ocr/）：

- `bin/screen-mcp.js` — CLI 入口（help/mcp/self-test/perf/ffi-smoke）
- `src/index.ts` — 子命令分发
- `src/mcp-server.ts` — 核心：14 工具注册 + 感知链路（双通道并行 → IoU 合并 → 自动放大 → 行级 diff → ROI）
- `src/types.ts` — SCREEN_TOOLS 14 工具 schema + PerceiveResult（blank_region/low_conf）+ UiElement
- `src/self-test.ts` — runSelfTest（模型就绪/引擎加载/批量推理/性能/确定性原语/工具面）
- `src/cache.ts` — ScreenshotCache（指纹缓存 16 条 + 行基线 + contentRect）
- `src/digest.ts` — 引擎侧 digestPerceive + trackProgress（与消费层同逻辑副本）
- `src/win32/ffi.ts` — koffi 直调 user32/gdi32（窗口枚举/截图/输入）
- `src/win32/capture-session.ts` — GdiCaptureSession（DC/位图会话复用 + Win11 24H2 黑屏修复）
- `src/win32/ffi.smoke.ts` — 真实 koffi 冒烟

**额外资产**：

- `built-in-cli/window-facts/` — window-facts CLI（ctypes 窗口事实源：list/active/self-test）+ README + 测试
- 依赖：npm `koffi`（新增，Win32 FFI）；onnxruntime-node 1.20.1（已有）；tsx（已有）

### 什么不做（Out of Scope，本次明确不做）

- **tool-service.ts / mcp-config.ts**（进程管控 + 壳 mcp_config 转发）——壳消费链路，my_tiny_agent 无 OpenHands 壳消费方；子 agent 经 http/stdio 直连 MCP server（用户拍板"粗糙使用"）
- **注册到主 agent 工具面**（computer-use 未注册拍板延续）——服务独立存在
- **参考源 vision 层重复移植**（src/ocr/ 已覆盖：paddle/detect/recognize/bmp/upscale/gb2312/merge/win-ocr）——引擎 import 复用
- **nuphus 集成**（已死）——不移植
- **双份 digest 逻辑合流**——保留双副本（消费层透传 vs 引擎内部），同步登记工具面（types.ts 注释明示）
- **非 Windows 平台适配**——win32/ 层仅 Windows（ffi.ts 明确报错），移植环境 = Windows

## 约束

- **依赖方向**：src/screen-tools/ 依赖 src/screen-mcp/？——**否**：消费层 spawn 引擎子进程（进程边界，非 import）；引擎 vision 复用 src/ocr/（import 方向 src/screen-mcp/ → src/ocr/，**允许无需登记**——module-boundaries 只登记禁止方向：`screen-tools → screen-mcp` 红线）；消费层不 import 引擎代码（仅 spawn + JSON-RPC）
- **koffi**：新增 npm 依赖（Win32 FFI 必需），版本 ^2.16.3（实装，Win32 FFI）；原生模块，node 版本兼容移植时验证
- **env 命名**：vision 层接 OCR_*（OCR_MODELS_DIR/OCR_VENV_PY/OCR_PROJECT_ROOT/OCR_MODEL_VERSION，复用 src/ocr/ 既有）；新增 `SCREEN_MCP_BIN`（引擎脚本路径，优先）+ `SCREEN_MCP_ROOT`（引擎根）；Python venv 探测接 `.mypi/ocr-venv`（复用 07 部署，不新建）
- **no-user-path**：引擎路径 env 主导 + 项目内相对探测；http-mcp.ts 参考源的盘符绝对路径 fallback（参考源 = MYPI_REF）**必须去除**（改为 env/项目相对）；win32-place/window-facts 纯标准库无路径硬编码
- **错误码**：沿用参考源 `ERR_SCREEN_MCP_*` 前缀（TS 侧）；win-ocr.py 已移植（ERR_OCR_* 不动）
- **测试**：screen-tools.test.ts 全 mock（不依赖真实引擎/屏幕/Python）+ 引擎 self-test（真实引擎冒烟）+ smoke:screen-tools（真实 spawn 全链路）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 模块放置 | `src/screen-tools/`（消费层）+ `src/screen-mcp/`（引擎）平级 | 目录即信息：消费层（MCP 面）与引擎（外设）分离；与 openhands-tools（cu_*/e2e_* 大脑通道）平级不混入 | §功能范围 |
| 移植范围 | 消费层全量 + 引擎核心（mcp-server/win32/cache/digest/self-test/bin），vision 复用 src/ocr/ | 用户拍板"移植 screen 工具服务"；vision 层 07 已移植（双通道同源），不重复 | §功能范围 |
| 注册策略 | **不注册**主 agent 工具面；服务独立存在，供子 agent 经 MCP 连接 | computer-use 未注册拍板延续；用户拍板"开子agent让子agent粗糙的使用" | §Out of Scope |
| tool-service/mcp-config | **不移植** | my_tiny_agent 无 OpenHands 壳消费链路；子 agent 直连 MCP server | §Out of Scope |
| koffi | 新增 npm 依赖（^2.16.3） | Win32 FFI（截图/输入/窗口）必需；参考源引擎同款 | §约束 |
| Python | 复用 `.mypi/ocr-venv`（winrt 已装）；window-facts/win32-place 纯 ctypes 标准库 | 不新建 venv（07 已部署 winrt 3.2.1 9 包）；ctypes 无第三方 | §约束 |
| env | vision 接 OCR_*；新增 SCREEN_MCP_BIN/SCREEN_MCP_ROOT | env 命名统一（参考源 SCREEN_MCP_* 漂移纠正为已统一 OCR_*）；引擎路径 env 主导防硬编码 | §约束 |
| 消费层与引擎边界 | 进程边界（spawn + JSON-RPC），非 import | 引擎是独立可 spawn 进程（stdio MCP）；消费层不 import 引擎代码 | §约束 |

## 测试接缝（Seam）

- **主接缝 1** = `src/screen-tools/screen-tools.test.ts`（全 mock）：dispatch/server 层 mock call + mock exec（window-facts/win32-place 假 JSON）+ Readable/Writable 虚拟流；ScreenMcpBridge 层 clientFactory 注入 fake client 验映射；指纹/节流/超时纯逻辑
- **主接缝 2** = 引擎 `self-test`（`node src/screen-mcp/bin/screen-mcp.js self-test`）：模型就绪/引擎加载/批量推理/性能 ≤1s/确定性原语/工具面 14/win-ocr 可用——真实引擎冒烟
- **主接缝 3** = `smoke:screen-tools`（移植 `tests/smoke-screen-tools.mts`）：真实 spawn entry.ts → McpClient initialize → tools/list 断言 13 个 screen_* → 真实 window_title 调用——全链路
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 模块放置 | 并入 openhands-tools / **独立 src/screen-tools + src/screen-mcp** | **独立两模块** | cu_*/e2e_* 是大脑通道，screen_* 是外设操作，语义不同；引擎独立可 spawn；平行边界清晰 |
| 2 | vision 复用 | 复制参考源 vision / **复用 src/ocr/** | **复用 src/ocr/** | 07 已移植同源双通道（env 已统一 OCR_*）；重复移植 = 双份维护 + 命名漂移 |
| 3 | 引擎形态 | 独立 npm 包（参考源 @mypi/screen-mcp）/ **源码目录 src/screen-mcp/** | **源码目录** | 项目顶层单包；引擎 import src/ocr（跨包变跨目录 import 更简单）；koffi 进顶层依赖 |
| 4 | tool-service | 移植 / **不移植** | **不移植** | 壳消费链路缺失；子 agent 粗糙使用 = 直连 MCP（http/stdio），不需要 pid 文件进程管控 |
| 5 | mcp-config | 移植 / **不移植** | **不移植** | 壳 mcp_config 转发给 OpenHands 壳用；my_tiny_agent 无此链路 |
| 6 | 验证深度 | 仅 mock 单测 / **mock + self-test + smoke 三接缝** | **三接缝** | 用户拍板"参考原项目的test验证过程"= 参考源验证路径（screen-tools.test.ts + smoke） |
| 7 | Python venv | 新建 / **复用 .mypi/ocr-venv** | **复用** | winrt 3.2.1 已装（07）；window-facts/win32-place 是 ctypes 标准库不吃 venv |

## 接口定义

```typescript
// src/screen-tools/types.ts（消费层 types 单一事实源）
export const EXPOSED_TOOL_NAMES: string[];  // 13 个 screen_* 白名单（小脑可见面）
export interface PerceiveResult {
  ok: boolean;
  window_focus: string;              // "fullscreen" / "window:<hwnd>" / "region:x,y,WxH"
  no_progress: boolean;              // 连续 3 次感知指纹相同 = 放弃信号
  consecutive_same: number;
  content_changed: boolean;          // 相对上次感知内容是否变化
  elements_count: number;
  ocr_count: number;
  blank_region: boolean;             // 感知区域空白/无内容（渲染失败空白检测）
  win_ocr_lines?: number;            // Windows OCR 叠加行数（双通道感知）
  errHits: string[];                 // 报错命中（前 5）
  texts: string[];                   // 关键文本（前 15）
  targets: Array<{ text: string; x: number; y: number; w: number; h: number }>;
  low_conf?: Array<{ text: string; x: number; y: number; w: number; h: number; conf: number }>;  // S10 低置信块
  error?: string;                    // ok:false 时附带
}
export interface CmdResult { ok: boolean; value?: string; error?: string; }
export interface WindowTitleResult { ok: boolean; hwnd?: number; title?: string; error?: string; }
export type ToolCall = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

// src/screen-tools/screen-bridge.ts — 引擎桥
export class ScreenMcpBridge {
  constructor(opts?: { bin?: string; env?: Record<string, string>; clientFactory?: unknown });
  listTools(): Promise<MCPToolInfo[]>;
  call(tool: string, args: Record<string, unknown>): Promise<unknown>;
  close(): void;
}
export function resolveScreenMcpBin(): string | null;  // SCREEN_MCP_BIN env > 项目内探测

// src/screen-tools/dispatch.ts — 工具分发
export function dispatchScreenTool(ctx: DispatchContext, tool: string, args: Record<string, unknown>): Promise<unknown>;

// src/screen-tools/server.ts — MCP stdio server
export function startScreenToolServer(opts: { tools: MCPToolInfo[]; call: (tool: string, args: unknown) => Promise<unknown>; input?: Readable; output?: Writable }): ScreenToolServer;

// src/screen-tools/index.ts — 门面
export async function startScreenToolService(opts?): Promise<{ server: ScreenToolServer; bridge: ScreenMcpBridge }>;
export async function startScreenToolServiceHttp(opts?): Promise<unknown>;  // streamable-http（--port 8123）

// 环境变量：SCREEN_MCP_BIN（引擎脚本路径）/ SCREEN_MCP_ROOT（引擎根）；vision 层 OCR_MODELS_DIR/OCR_VENV_PY/OCR_PROJECT_ROOT/OCR_MODEL_VERSION
```

```bash
# 引擎 CLI（src/screen-mcp/）
node src/screen-mcp/bin/screen-mcp.js mcp          # stdio MCP server
node src/screen-mcp/bin/screen-mcp.js self-test    # 闭环验证（模型/推理/性能/工具面）
node src/screen-mcp/bin/screen-mcp.js ffi-smoke    # 真实 koffi 冒烟
node src/screen-mcp/bin/screen-mcp.js ffi-smoke    # 真实 koffi 冒烟
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] screen-tools.test.ts 全绿（mock：工具面 11 白名单 / dispatch 映射 / server 协议 / 桥映射 / 指纹/节流/超时）
- [ ] 引擎 self-test 全绿（真实引擎：模型就绪/批量推理/性能 ≤1s/工具面 14）——模型就绪后
- [ ] smoke:screen-tools 全绿（真实 spawn：initialize → tools/list 11 → 真实 window_title）
- [ ] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/screen-tools/ src/screen-mcp/` 无命中（http-mcp.ts 参考源的盘符 fallback 已去除）
- [ ] module-boundaries 登记：`screen-tools → screen-mcp` 禁止红线（进程边界）；src/screen-mcp/ → src/ocr/ 允许（默认不拦，无需登记）
- [ ] 注册未接入（无 ToolRegistry 注册）

## 待办/开放问题

- koffi 安装（^2.16.3 实装）——node 版本兼容验证（原生模块，node ABI）
- 引擎临时目录 `{cwd}/.mypi/temp`（参考源已有，my_tiny_agent 需建）
- 子 agent"粗糙使用"的具体接法（http 直连 vs stdio spawn）——移植完成后实测，见 plan 验证步骤
- 工具面 11 vs 14 一致性（白名单过滤）——smoke 断言校验

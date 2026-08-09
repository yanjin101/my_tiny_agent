# screen-tools 设计（screen 工具服务——消费层 + 自研引擎，computer-use 链路）

> 创建日期: 2026-08-09 23:00
> 场景: 用户拍板"a 做好了这个工具完全可以开子agent让子agent粗糙的使用，具体使用方法可以参考原项目的test验证过程"（2026-08-09）——移植参考源 screen 工具服务（消费层 + 引擎），vision 层复用已移植 src/ocr/，服务独立供子 agent 经 MCP 连接使用。
> 关联 spec: `project_develop_docs/specs/modules/screen-tools.md`

## 目标终态

`src/screen-tools/`（消费层，MCP 面）+ `src/screen-mcp/`（自研引擎，vision 复用 src/ocr/）两层。消费层暴露 11 个 screen_* 工具（MCP stdio/http server），ScreenMcpBridge spawn 引擎（进程边界，JSON-RPC over stdio）；引擎做截图（koffi GDI）/感知（双通道）/输入（鼠标/键盘/窗口）。服务独立存在（不注册主 agent 工具面），供子 agent 经 MCP 连接使用。

## 架构

```
┌──────────────────────────────────────────────────────────────────┐
│ 子 agent（消费方，粗糙使用）                                       │
│  MCP client → http(8123) / stdio spawn                           │
└──────────────────────────────┬───────────────────────────────────┘
                               │ MCP（initialize/tools/list/tools/call）
┌──────────────────────────────▼───────────────────────────────────┐
│ src/screen-tools/（消费层，MCP 面）                                │
│  index.ts 门面（startScreenToolService/Http，白名单过滤 11）        │
│  ├── server.ts        MCP stdio server（5s 预算）                  │
│  ├── http-entry.ts    http 长驻入口（--port 8123）                 │
│  ├── dispatch.ts      12 工具分发（act/click/type/perceive...）     │
│  ├── digest.ts        透传引擎结果 + trackProgress 指纹             │
│  ├── throttle.ts      鼠标节流（≥120ms）                            │
│  └── layout.ts        Python 确定性原语（window-facts/win32-place）│
│       │                （ctypes 纯标准库，spawn python）            │
└──────────────────────┬───────────────────────────────────────────┘
                       │ ScreenMcpBridge.call(desktop_*→screen_*)
                       │ spawn `node screen-mcp.js mcp`（JSON-RPC stdio）
┌──────────────────────▼───────────────────────────────────────────┐
│ src/screen-mcp/（自研引擎，独立进程）                               │
│  bin/screen-mcp.js CLI（mcp/self-test/ffi-smoke/ocr-smoke）        │
│  mcp-server.ts  14 工具 + 感知链路（并行→合并→放大→diff→ROI）        │
│  ├── win32/ffi.ts        koffi 直调 user32/gdi32（截图/输入/窗口）  │
│  ├── win32/capture-session.ts  GDI 会话复用 + 24H2 黑屏修复         │
│  ├── cache.ts            指纹缓存 16 条 + 行基线 + contentRect      │
│  ├── digest.ts           引擎侧 digestPerceive + trackProgress      │
│  └── vision/ ──import──▶ src/ocr/（07 已移植，双通道复用）           │
└───────────────────────────────────────────────────────────────────┘
```

```mermaid
graph TD
    SUB[子 agent 粗糙使用] -->|MCP http 8123 / stdio spawn| S[src/screen-tools 消费层]
    S -->|desktop_*→screen_* 映射| B[ScreenMcpBridge]
    B -->|spawn node screen-mcp.js mcp JSON-RPC stdio| E[src/screen-mcp 引擎]
    E -->|koffi GDI| W32[win32 ffi + capture-session]
    E -->|import 复用| OCR[src/ocr 双通道感知]
    OCR -->|onnxruntime-node| M[模型 .mypi/models]
    OCR -->|spawn win-ocr.py| V[venv .mypi/ocr-venv winrt]
    S -->|execSync python| PY[window-facts.py + win32-place.py ctypes]
    W32 -->|截图/输入| OS[user32/gdi32]
```

## 类型定义（先于实现）

```typescript
// src/screen-tools/types.ts — 消费层类型单一事实源
export const EXPOSED_TOOL_NAMES: string[];  // 11 个 screen_* 白名单
export interface PerceiveResult {
  ok: boolean;
  window_focus: string;              // "fullscreen" / "window:<hwnd>" / "region:x,y,WxH"
  no_progress: boolean;              // 连续 3 次感知指纹相同 = 放弃信号
  consecutive_same: number;
  content_changed: boolean;          // 相对上次感知内容是否变化
  elements_count: number;
  ocr_count: number;
  blank_region: boolean;             // 感知区域空白/无内容
  win_ocr_lines?: number;            // Windows OCR 叠加行数
  errHits: string[];                 // 报错命中（前 5）
  texts: string[];                   // 关键文本（前 15）
  targets: Array<{ text: string; x: number; y: number; w: number; h: number }>;
  low_conf?: Array<{ text: string; x: number; y: number; w: number; h: number; conf: number }>;
  error?: string;
}
export interface CmdResult { ok: boolean; value?: string; error?: string; }
export interface WindowTitleResult { ok: boolean; hwnd?: number; title?: string; error?: string; }
export interface ToolCall { name: string; arguments: Record<string, unknown>; }

// src/screen-mcp/src/types.ts — 引擎类型单一事实源
export const SCREEN_TOOLS: ScreenToolSchema[];  // 14 工具（11 暴露 + 3 内部原语）
export interface PerceiveResult { /* 同消费层 + blank_region/low_conf */ }
export interface UiElement { text: string; x: number; y: number; w: number; h: number; kind: string; source: "win" | "paddle"; conf?: number; }
```

## 边界与依赖

- **消费层 → 引擎**：进程边界（spawn + JSON-RPC），消费层**不 import** 引擎代码
- **引擎 → src/ocr/**：import 复用（module-boundaries 登记 `screen-mcp → ocr` 允许）
- **消费层 → Python**：execSync spawn（window-facts.py / win32-place.py，纯 ctypes 标准库）
- **引擎 → koffi**：Win32 FFI（新增顶层依赖 ^2.16.3）
- **env**：vision 层 OCR_*（复用）；新增 `SCREEN_MCP_BIN`（引擎脚本路径）/ `SCREEN_MCP_ROOT`（引擎根）；Python venv 探测接 `.mypi/ocr-venv`

## 关键机制（移植保留）

1. **工具面唯一事实源** = 引擎（MCP tools/list 运行时），消费层按白名单过滤（11 个）——不维护消费层工具副本
2. **ScreenMcpBridge**：spawn `process.execPath [bin, "mcp"]`，desktop_*→screen_* 映射（工具名/参数/返回值适配），screen_* 细节不外露
3. **感知链路**：Paddle + win OCR 并行（S9）→ IoU 合并择优（S10）→ 自动放大 → 行级 diff 增量 OCR → ROI content
4. **确定性信号**：trackProgress 指纹（content_changed/no_progress/region 归一化/Map 上限）+ 鼠标节流 + 超时
5. **错误映射**：ERR_SCREEN_MCP_*（best-effort，失败 {ok:false} 不抛）
6. **http-mcp**：日志目录 env 注入（参考源的盘符绝对路径 fallback 去除）

## 验证策略（三接缝）

| 接缝 | 方式 | 依赖 |
|------|------|------|
| 单元测试 | screen-tools.test.ts（mock call/exec/流 + clientFactory fake） | 无 |
| 引擎 self-test | `node src/screen-mcp/bin/screen-mcp.js self-test` | 真实引擎 + 模型 |
| 全链路 smoke | smoke-screen-tools.mts（真实 spawn → tools/list 11 → 真实 window_title） | 真实引擎 + window-facts |

## 与既有模块关系

| 模块 | 关系 |
|------|------|
| src/ocr/（07） | 引擎 vision 层复用源（import） |
| src/openhands-tools/（06） | 平级（cu_*/e2e_* 大脑通道 vs screen_* 外设操作），互不 import |
| src/openhands-client/ | 不依赖（无壳消费链路，tool-service/mcp-config 不移植） |
| built-in-cli/check/ | 新模块登记 module-boundaries 红线 |

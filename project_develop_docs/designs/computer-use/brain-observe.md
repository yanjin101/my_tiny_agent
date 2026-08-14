# Design: brain-observe — 大脑只读观察工具（眼睛）

> 创建日期: 2026-08-15 04:35
> 场景: spec `project_develop_docs/specs/computer-use/brain-observe.md` 的终态设计——大脑"盲操作后靠结果反推"（输入法没切英文/路径不先确认/切了不确认又切回）根因 = 无同步观察通道。本设计定义终态：**brain-link 加只读观察通道（cu_observe + cu_input_method），大脑直接查 screen-tools 感知类工具 + 输入法状态，边看边做**。
> 关联 spec: `project_develop_docs/specs/computer-use/brain-observe.md`

## 目标终态

大脑（被管会话）工具面 = brain-link（cu_act 行动 + cu_observe 观察 + cu_input_method 输入法 + cu_status/cu_get_events/cu_trace/cu_schema 既有）——**大脑边看边做**：决策前 cu_input_method 查输入法、cu_observe 看屏幕/窗口，决策后 cu_act 让小脑执行。观察同步直接返回（不经 cu_act→hook 注入异步链路），与 cu_act 小脑执行**同源 screen-tools 引擎**。

## 架构

```mermaid
flowchart LR
    B[大脑会话<br/>kimi acp] -->|cu_observe 只读感知<br/>同步直接返回| L[brain-link 8125]
    B -->|cu_input_method 查输入法<br/>毫秒级零 OCR| L
    B -->|cu_act 行动（小脑执行）| L
    L -->|cu_observe 只调感知类<br/>（perceive/region/title/list/size）| T[screen-tools 8123]
    L -->|cu_act 调操作类<br/>（click/type/hotkey/act…）| T
    L -->|cu_input_method：Win32 检测<br/>GetWindowThreadProcessId + GetKeyboardLayout| W[user32.dll<br/>koffi]
    T -->|本地 OCR + Win32 FFI（确定性，无 LLM）| E[引擎 SCREEN_TOOLS]
```

**关键分工**：
- **cu_observe**（眼睛）→ 只调 screen-tools **感知类**（读）——大脑直接看（同步返回，不经 hook 注入）
- **cu_act**（手）→ 只调 screen-tools **操作类 + 感知类**（小脑执行）——大脑决策，小脑下手
- **cu_input_method**（输入法）→ **经 screen-tools 8123 调 screen_input_method**（brain-link 不 import screen-mcp，复用既有 http 链路；screen-mcp ffi 内 Win32 检测，毫秒级零 OCR）——大脑自己看，不绕小脑

## 数据流（大脑边看边做，时序）

```mermaid
sequenceDiagram
    participant B as 大脑（kimi acp 会话）
    participant L as brain-link 8125
    participant T as screen-tools 8123
    participant W as user32.dll

    B->>L: cu_input_method（输入前查状态）
    L->>T: tools/call screen_input_method（经 screen-tools 链路，不 import screen-mcp）
    T->>W: GetWindowThreadProcessId(GetForegroundWindow) + GetKeyboardLayout
    W-->>T: LCID（en/zh）
    T-->>L: { input_method: "zh", hwnd, window_title }
    L-->>B: 归一化返回（同步）
    B->>L: cu_observe {tool: "screen_perceive"}（决策前看屏幕）
    L->>T: tools/call screen_perceive（只读感知）
    T-->>L: 感知摘要（本地 OCR，确定性）
    L-->>B: 感知结果（同步返回，不经 hook 注入）
    B->>L: cu_act {tool: "screen_type", args}（决策后小脑执行）
    L->>T: tools/call screen_type（操作）
    T-->>L: 执行结果 → hook 注入大脑
```

**关键**：cu_input_method / cu_observe 是**同步请求-响应**（大脑这一轮内直接拿结果决策）——对比 cu_act 的"下发→等 hook 注入唤醒"异步。大脑眼睛 = 同步，手 = 异步事件驱动。

## 类型定义（先类型后实现——types.ts 落点）

### screen-tools/types.ts（OBSERVE_TOOL_NAMES 落点）

```typescript
/** 大脑只读观察白名单（cu_observe 用——感知类 6 个，操作类不在内；与 EXPOSED_TOOL_NAMES 同文件） */
export const OBSERVE_TOOL_NAMES = [
  "screen_perceive",
  "screen_perceive_region",
  "screen_window_title",
  "screen_windows_list",
  "screen_screen_size",
  "screen_input_method",
] as const;

/** 输入法检测结果（screen_input_method 返回） */
export interface InputMethodResult {
  ok: boolean;
  input_method: "en" | "zh" | null; // null = 无前台窗口/无法判定
  hwnd?: number;
  window_title?: string;
  error?: string;
}
```

### screen-mcp/src/win32/ffi.ts（输入法检测原语）

```typescript
// koffi 新增（user32.dll）：
//   getWindowThreadProcessId: user32.func("uint32 __stdcall GetWindowThreadProcessId(HWND hWnd, _Out_ uint32_t *processId)")
//   getKeyboardLayout: user32.func("uintptr __stdcall GetKeyboardLayout(uint32 threadId)")

/** 前台线程键盘布局 LCID → 输入法判定（en/zh——0x0409=美式英语，0x0804/0x0404=简体中文；LCID 低 16 位） */
export function getForegroundInputMethod(): { input_method: "en" | "zh"; hwnd: number } | null {
  // ① GetForegroundWindow() → hwnd
  // ② GetWindowThreadProcessId(hwnd) → threadId
  // ③ GetKeyboardLayout(threadId) → LCID（低 16 位）
  // ④ LCID 0x0409 → en；0x0804/0x0404/0x1004 → zh；其他 → 按子语言 ID 判定
  // 无前台窗口（hwnd=0）→ null
}
```

### brain-link.ts（cu_observe + cu_input_method 工具）

```typescript
// cu_observe：tool ∈ OBSERVE_TOOL_NAMES（白名单），复用 callScreenToolHttp 调 screen-tools
//   （只读感知——同步返回，不经 cu_act→hook 注入）；操作类 → 拒绝（ERR_OPENHANDS_TOOLS_OBSERVE）
// cu_input_method：调 ffi.getForegroundInputMethod()（毫秒级零 OCR）+ getWindowTitle(hwnd)
```

## 边界与依赖

- **依赖方向**：brain-link → screen-tools（http JSON-RPC，复用 callScreenToolHttp）；brain-link → screen-mcp ffi？（**边界：brain-link 不 import src/screen-mcp/**——输入法检测放 screen-tools 层（screen-tools 经 ScreenMcpBridge 已有 ffi 访问），brain-link 经 tools/call 调 `screen_input_method`？**——待定：见下方实施边界）
- **只读保证**：cu_observe 白名单仅感知类（OBSERVE_TOOL_NAMES）——操作类拒绝（工具面约束）
- **缓存**：无（观察实时查，不缓存——状态随时变）
- **零新依赖**：koffi 已装；screen-tools 引擎已有 ffi 访问

## 实施边界（plan 落地范围）

| 文件 | 改动 |
|------|------|
| `src/screen-mcp/src/win32/ffi.ts` | 新增 getForegroundInputMethod（GetWindowThreadProcessId + GetKeyboardLayout + LCID 判定） |
| `src/screen-mcp/src/types.ts` + `mcp-server.ts` | 新增 `screen_input_method` 工具（输入法检测——毫秒级零 OCR，确定性） |
| `src/screen-tools/types.ts` | EXPOSED_TOOL_NAMES + `screen_input_method`（13→14）；OBSERVE_TOOL_NAMES 导出（感知类白名单 6 个含 screen_input_method） |
| `src/screen-tools/` 分发（dispatch/server） | screen_input_method 路由 |
| `src/openhands-tools/brain-link.ts` | cu_observe（只读通道：OBSERVE_TOOL_NAMES 白名单 + 复用 callScreenToolHttp）+ cu_input_method（**调 screen-tools screen_input_method**——brain-link 不 import screen-mcp，经既有 http 链路）；工具面 5→7 |
| `src/openhands-tools/brain-link.test.ts` | cu_observe 感知类断言 + 操作类拒绝断言 + cu_input_method mock 断言 |
| `src/openhands-tools/README.md` + `agent.md` | 工具面更新（cu_observe/cu_input_method） |

> **输入法检测链路**：brain-link cu_input_method → screen-tools 8123 tools/call screen_input_method → screen-mcp ffi.getForegroundInputMethod——复用既有 http 链路，brain-link 不 import screen-mcp（module-boundaries 红线）。
> 不改：EXPOSED_TOOL_NAMES 既有 13 个（+screen_input_method 是新增）、cu_act（行动通道不变）、e2e-mcp/brain-save、引擎感知逻辑。

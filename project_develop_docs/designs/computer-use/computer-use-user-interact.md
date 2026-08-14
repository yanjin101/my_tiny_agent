# computer_use_user_interact 设计

> 创建日期: 2026-08-13 01:00
> 场景: e2e 验证实证后定稿 computer_use 类 goal 的完整用户交互链路——搭屏（goal 前置）→ 执行 → stop（一体停止），封装为 `computer_use_user_interact` 层，与通用"大脑控制小脑"机制解耦；补小脑搭屏能力（hwnd 通道 + 归一化坐标），stop 语义程序保障。
> 关联 spec: `project_develop_docs/specs/computer-use/computer-use-user-interact.md`
> 演进标注（2026-08-15，plan 53 Step 15）：本文描述 plan 37 时代形态（cu_run 小脑执行 workflow）——**小脑已改确定性执行**（brain-link 直调 screen-tools，cu_run/7 个生命周期工具已删）：搭屏 = 大脑拆原子 screen_* 步骤逐个 cu_act 下发（plan 53 Step 15）；stop 收尾无需要停的小脑。本文保留历史设计供追溯，机制细节以 spec `computer-use-user-interact.md` + `cerebellum-hook-event-driven.md` 为准。

## 目标终态

- 用户给 computer_use 类 goal（屏幕操作型），系统自主完成**搭屏 → 执行 → 复盘**闭环，用户零操作
- **搭屏 = goal 必要前置**：大脑第一义务 = cu_run 小脑执行搭屏 workflow（枚举窗口 → 匹配 hwnd → 归一化三列平铺 → perceive 确认 → 回报"三分屏就位"）
- **stop 语义程序保障**：主 agent 一次 `e2e_intervene stop_goal` = 大脑+小脑一体停止（官方 goal stop + 级联中断从属小脑 + 确认全 paused）
- **goal 注入封装**：`computer_use_user_interact`（独立文件）承载 computer_use 类 goal 的注入模板（搭屏前置 + computer_use 执行纪律），引用而非内联通用闭环协议
- **小脑工具面 13 个**：+`screen_windows_list`（hwnd 事实源）+`screen_screen_size`（归一化基准）；布局保护移除窗口移动类 reject

## 架构

```mermaid
graph TD
    subgraph "主 agent（观测者）"
        MA[主 agent：只挂 e2e MCP]
    end

    subgraph "e2e-mcp（:8126，主 agent 观测工具面）"
        E2E[e2e_* 5 工具]
        CU[computer_use_user_interact 封装层<br/>goal 注入模板 + 搭屏 workflow]
        STOP[stop_goal 级联：事件流找小脑 id → interrupt]
    end

    subgraph "agent-server（agent-server :8000）"
        GOAL[官方 goal 循环<br/>judge_goal + errHits]
        CONV[会话管理<br/>sessionNew/interrupt/events]
    end

    subgraph "大脑（被管会话 1）"
        BRAIN[大脑：cu_* 闭环<br/>start/observe/conclude/review/iterate]
    end

    subgraph "brain-link（:8125，大脑工具面）"
        BL[cu_run/cu_get_events/cu_abort...]
    end

    subgraph "小脑（被管会话 2）"
        CB[小脑：screen_* 屏幕操作<br/>肌肉记忆 = 单工具复盘]
    end

    subgraph "screen-tools（:8123，小脑工具面）"
        ST[screen_* 13 个<br/>含 windows_list/screen_size/layout_windows]
    end

    MA -->|e2e_spawn/observe/intervene/result| E2E
    E2E -->|注入 computer_use_user_interact| CU
    E2E -->|goal/状态/事件| CONV
    E2E -->|stop 级联读小脑 id| CONV
    CONV -->|建大脑会话 + goal| BRAIN
    BRAIN -->|cu_run 注入 workflow| BL
    BL -->|建小脑会话| CONV
    BL -->|cu_get_events 观察| CONV
    BRAIN -->|errHits 验收| GOAL
    CONV -->|建小脑会话| CB
    CB -->|screen_* 调用| ST
    ST -->|窗口枚举/尺寸/布局| CONV
```

## 类型定义（先于实现）

### computer-use-user-interact.ts（新文件，src/openhands-tools/）

```ts
/** computer_use 类 goal 注入模板（搭屏前置 + computer_use 执行纪律 + 闭环协议引用） */
export const COMPUTER_USE_USER_INTERACT_TEMPLATE: string;

/** 生成 computer_use 类 goal 完整指令（占位符替换：goal/验收标准/三分屏归一化） */
export function buildComputerUseGoalInstruction(
  goal: string,
  acceptance: string,
  norm?: { left: number; mid: number; right: number },
): string;

/** 搭屏 workflow 内容生成（大脑 cu_run 注入小脑：枚举 → 匹配 hwnd → 三列平铺 → 确认） */
export function buildThreeScreenWorkflow(
  norm?: { left: number; mid: number; right: number },
): string;

/** 三分屏归一化默认（原项目 640/640/1280 = 2560 屏宽 → 1/4 1/4 1/2；env OH_THREE_SCREEN_NORM 覆盖） */
export const THREE_SCREEN_NORM_DEFAULT = { left: 0.25, mid: 0.25, right: 0.5 };
```

### e2e-mcp.ts stop 级联（e2e_intervene 扩展）

```ts
/** stop_goal 级联结果：大脑 + 小脑全部 paused/finished 才返回 ok（状态核对，不代执行） */
export interface StopGoalCascadeResult {
  action: "stop_goal";
  brain: { session_id: string; execution_status: string };
  cerebellum: { session_id: string | null; execution_status: string | null };
  ok: boolean; // 全部 paused/finished
}
// 时序：goal stop + 注入停止收尾指令 → 大脑自主停小脑（cu_abort/cleanup）→ 自收尾
// → e2e-mcp 核对agent-server状态（大脑 + 小脑）——命令链自上而下，不越级 interrupt 小脑
```

### cu_abort 状态放宽（control plane 改进——大脑能停 running 小脑）

```ts
// openhands-client commands.abort：允许 running → 中断（现状要求 stuck/waiting）
// 大脑收到停止收尾指令后，对 running 小脑调 cu_abort 应能中断
// 状态机：RUNNING → PAUSED（interrupt 语义）| STUCK/WAITING → IDLE（原 abort 语义）
```

### screen-mcp layoutWindows 归一化

```ts
/** layout_windows 参数（归一化宽度占比，0-1；不传用 env OH_THREE_SCREEN_NORM 或默认 1/4 1/4 1/2） */
export interface LayoutWindowsArgs {
  left_hwnd: number;
  mid_hwnd?: number;
  right_hwnd: number;
  norm_left?: number;
  norm_mid?: number;
}
// 计算：w1 = round(norm_left × screenWidth); w2 = round(norm_mid × screenWidth); w3 = screenWidth - w1 - w2
// SetWindowPos 三列连续排布：left [0, w1] / mid [w1, w1+w2] / right [w1+w2, screenWidth]
```

### approval-gate LAYOUT_GUARD_PATTERNS 调整

```ts
/** 布局保护：移除窗口移动类（screen_window_move/layout_windows/SetWindowPos），保留观测面板保护 */
export const LAYOUT_GUARD_PATTERNS: Array<[string, string, string]> = [
  // screen_window_move / screen_layout_windows / SetWindowPos 已移除（小脑可执行，决策归 workflow——spec 决策 5）
  [String.raw`\bbrain-dashboard\b`, "观测面板操作（干扰观测）", "layout-observe"],
];
```

### EXPOSED_TOOL_NAMES（小脑工具面 13 个）

```ts
export const EXPOSED_TOOL_NAMES: readonly string[] = [
  // 原有 11 个 + 新增 2 个（hwnd 事实源 + 归一化基准）
  "screen_perceive", "screen_act", "screen_back", "screen_perceive_region",
  "screen_window_title", "screen_layout_windows", "screen_clear_obstacles",
  "screen_click", "screen_scroll_page", "screen_hotkey", "screen_type",
  "screen_windows_list",  // 新增：hwnd 事实源（小脑枚举窗口匹配标题）
  "screen_screen_size",   // 新增：归一化→绝对计算基准
];
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| computer_use_user_interact：goal 注入封装（搭屏前置 + computer_use 纪律） | 不内联通用闭环协议实现（引用 GOAL_INSTRUCTION_TEMPLATE） |
| e2e-mcp：观测工具面 + stop 级联 | 不做裁判（官方 judge_goal + errHits） |
| screen-mcp layoutWindows：归一化 → 绝对像素布局 | 不做布局决策（决策归大脑 workflow） |
| approval-gate：门控裁决 | 不做状态化门控（搭屏期/任务期分别裁决——spec 决策 5 否掉） |
| 小脑：执行（含移窗动作） | 不做多工具整体分析（肌肉记忆 = 单工具复盘） |

依赖方向：e2e-mcp → computer_use_user_interact（注入模板）；e2e-mcp → agent-server CONV（stop 级联读事件）；screen-tools → screen-mcp 引擎（工具面 schema 唯一事实源）。

## 关键流程

### 搭屏 + 执行闭环（goal 前置）

```mermaid
sequenceDiagram
    participant MA as 主 agent
    participant E2E as e2e-mcp
    participant CU as computer_use_user_interact
    participant CONV as agent-server（会话）
    participant BRAIN as 大脑
    participant CB as 小脑
    participant ST as screen-tools

    MA->>E2E: e2e_spawn {goal, acceptance}
    E2E->>CU: 生成注入指令（搭屏前置 + computer_use 纪律 + 闭环引用）
    E2E->>CONV: 建大脑会话 + goal 启动
    BRAIN->>CONV: 读 env.md + 前置知识（第一义务 = 三分屏）
    BRAIN->>CONV: cu_run 注入搭屏 workflow（归一化坐标硬编码）
    CONV->>CB: 建小脑会话
    CB->>ST: screen_windows_list（枚举 → 匹配 USER/DASH/VSCODE hwnd）
    CB->>ST: screen_layout_windows（归一化 × screen_size → 三列平铺）
    CB->>ST: screen_perceive（确认三块窗口可见）
    CB-->>BRAIN: 回报「三分屏就位」
    BRAIN->>CONV: 进入任务闭环（cu_run 任务 workflow → 观察 → 复盘 → 迭代）
    BRAIN-->>E2E: 结论（errHits 非空）
    E2E-->>MA: e2e_result 转达
```

### stop 级联（大脑+小脑一体停止，命令链自上而下）

```mermaid
sequenceDiagram
    participant MA as 主 agent
    participant E2E as e2e-mcp
    participant CONV as agent-server（会话）
    participant BRAIN as 大脑
    participant CB as 小脑

    MA->>E2E: e2e_intervene {action: "stop_goal"}
    E2E->>CONV: 官方 goal stop + 注入「停止收尾」指令（大脑进入收尾协议）
    BRAIN->>CONV: cu_abort/cu_cleanup 停小脑（running 可停，control plane 改进）
    CONV->>CB: 小脑 → paused
    BRAIN->>CONV: 确认小脑 paused → 自己收尾（复盘 + finish）
    E2E->>CONV: 核对大脑 + 小脑 execution_status 全 paused/finished（程序保障）
    E2E-->>MA: {brain: paused, cerebellum: paused, ok: true}
```

**职责分层**：主 agent 只对大脑（stop_goal + 确认状态）；大脑协调小脑（cu_abort/cu_cleanup 停小脑 + 确认 + 自收尾）；e2e-mcp 程序保障 = 状态核对（不等残留），不代执行。

## 设计原则

- **确定性工程优先**：布局 = screen_layout_windows 确定性原语（win32-place），归一化坐标计算确定性（norm × screen_size）；stop 级联程序保障（读事件找小脑 id → interrupt → 核对 paused）
- **能力/决策分离**：小脑有移窗能力（工具开放）但布局决策归大脑 workflow（归一化坐标硬编码）——小脑执行不决策
- **封装解耦**：computer_use_user_interact 独立文件承载 computer_use 语义，通用闭环协议（大脑控制小脑）独立保留——引用而非复制
- **最小改动**：工具面 +2（windows_list/screen_size）、layout 参数扩展（向后兼容默认）、门控移除 3 条、stop 级联扩展——不重构既有闭环机制

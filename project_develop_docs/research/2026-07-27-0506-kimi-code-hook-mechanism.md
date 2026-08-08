# 调研：kimi-code 的 Hook / 注入机制
> 场景: 调研 kimi-code 的 Hook/注入机制

> 时间：2026-07-26
> 来源：`~/agent/kimi-code/packages/agent-core/src/`

## 架构总览

kimi-code 存在**两套独立的钩子系统**：

1. **DynamicInjector 注入系统** — 设计模式是"向 LLM 上下文中注入 system-reminder 消息"，在 Agent 主循环的特定时间点自动写入引导文本，改变/约束模型行为（plan mode、permission mode、goal mode）。是一种**单向、内置、无外部扩展**的通知机制。
2. **HookEngine 外部钩子系统** — 设计模式是"事件触发→执行外部 shell 命令→返回 allow/block 决策"，是一种**可外部扩展的权限/生命周期钩子**系统。用户通过配置注册 HookDef，在 PreToolUse、UserPromptSubmit 等事件点触发。

两者互不替代：Injector 向 LLM 注入提示，HookEngine 让外部进程拦截/响应事件。

---

## 核心机制一：DynamicInjector 注入系统

### DynamicInjector 基类

- 位置：`agent/injection/injector.ts`
- 代码量：39 行，极简抽象类

**职责：**
- 为子类提供统一的"向 Agent 上下文注入 system-reminder"的框架
- 管理 `injectedAt` 索引，追踪注入消息在历史中的位置
- 提供生命周期回调，在 context compaction/clear/message-removal 时修正 injectedAt

**关键方法：**

| 方法 | 可见性 | 作用 |
|------|--------|------|
| `inject()` | public async | 核心入口：调用 `getInjection()` → 若非空 → 追加到 context.history 末尾，记录 injectedAt |
| `getInjection()` | protected abstract | 子类实现：返回要注入的字符串，返回 undefined 则跳过本轮 |
| `onContextClear()` | public | 重置 injectedAt |
| `onContextCompacted()` | public | 重置 injectedAt（压缩后所有索引失效） |
| `onContextMessageRemoved(index)` | public | 维持 injectedAt 正确性（删除某条消息后前移索引） |

**生命周期：**
```
Agent 初始化 → InjectionManager 构造 → 创建所有 injector 实例
  │
  ├─ 每步 (beforeStep)    → injector.inject()    ← 每个子类按需注入
  ├─ 每轮开头 (turn start) → injector.injectGoal() ← 仅 GoalInjector
  ├─ compaction 后         → injector.injectAfterCompaction() ← 重注入
  ├─ context 被压缩        → onContextCompacted() ← 重置所有 injectedAt
  ├─ context 被清理        → onContextClear()
  └─ context 消息被删除    → onContextMessageRemoved(index)
```

**设计亮点：**
- `injectedAt` 追踪机制：知道上次注入在哪条消息。如果上下文没变就不重复注入，避免膨胀。
- `injectionVariant` 标签：每个注入消息携带 `{kind:'injection', variant:'xxx'}`，后续可通过 history 中的 origin 去重/查找。

### InjectionManager

- 位置：`agent/injection/manager.ts`
- 代码量：103 行

**管理的 Injector（注册顺序 = 注入顺序）：**

| Injector | 注册位置 |
|----------|----------|
| PluginSessionStartInjector | 始终注册 |
| TodoListReminderInjector | 始终注册 |
| PlanModeInjector | 始终注册 |
| PermissionModeInjector | 始终注册 |
| GoalInjector | 仅 `agent.type === 'main'` 时注册，在 injectGoal() 中单独触发 |

**inject() 的调用时机（`agent/turn/index.ts` + `agent/compaction/full.ts`）：**

| 调用位置 | 时机 | 作用 |
|----------|------|------|
| `turn/index.ts:678` | `runStepLoop()` 开头（LLM 调用前） | 注入 Goal 提醒 |
| `turn/index.ts:715` | `beforeStep` hook 中（每步前） | 注入所有 Per-step injectors |
| `compaction/full.ts:327` | full compaction 完成后 | 调用 `injectAfterCompaction()`，先 injectGoal 再注入 background task 状态，再走普通 inject |

**设计亮点——Goal 的注入节奏特殊：**
```
// 代码中的注释清晰地说明了设计意图（manager.ts:14-21）：
// Goal 注入是"continuation boundary"驱动的（每轮开头、每次 continuation、compaction 后），
// 而非每步都注入。这保持了缓存友好性（append-only，不修改前缀），
// 避免 O(n²) 的上下文膨胀。
```

### 各 Injector 实现

#### 1. PlanModeInjector

- 文件：`plan-mode.ts`（181 行）
- 触发时机：**每步前**（`beforeStep`），但自身有节流逻辑
- 注入变体：`plan_mode`

**工作流程：**
1. 检查 `this.agent.planMode.isActive`
2. 如果非激活 → 如果之前是激活状态，注入"plan mode 已退出"提醒
3. 如果刚激活 → 检查是否有已存在的 plan file 内容，决定用 `reentry` 还是 `full` 模板
4. 如果已在激活状态 → 调 `getVariant()` 决定当前变体：
   - `full`：首次注入，或经历了 user turn，或超过 5 个 assistant 轮次，或 `injectedAt` 为 null
   - `sparse`：2-5 个 assistant 轮次之间（轻量提醒）
   - `null`：距离上次注入 < 2 个 assistant 轮次，跳过

**关键节流参数：**
```
PLAN_MODE_DEDUP_MIN_TURNS = 2     // 最少间隔 2 个 assistant 轮次
PLAN_MODE_FULL_REFRESH_TURNS = 5  // 每 5 轮一次完整提醒
```

**模板消息（4 种）：**
- `fullReminder` — 完整的 plan mode 行为约束 + 工作流说明（~30 行 markdown）
- `sparseReminder` — 精简版"plan mode 仍激活，遵守只读规则"
- `reentryReminder` — 从恢复的 session 重新进入时的引导
- `exitReminder` — "plan mode 已退出，恢复正常"

**设计要点：**
- 通过 `getVariant()` 的智能节流，避免每次 assistant 步骤都塞入冗长的 plan mode 提示
- active → inactive 边沿检测：确保退出时只注入一次 exit 消息
- 模板消息通过 `withPlanFileFooter()` 统一附加 plan file 路径

#### 2. PermissionModeInjector

- 文件：`permission-mode.ts`（37 行）
- 触发时机：**每步前**
- 注入变体：`permission_mode`

**工作流程：**
1. 获取当前 permission mode（`auto` 或非 auto）
2. 比较 `lastMode` 缓存，仅模式变化时注入
3. compaction 后强制刷新（`refreshAfterCompaction = true`）
4. 进入 auto → 注入"工具审批将自动处理"
5. 离开 auto → 注入"恢复审批提示"

**设计要点：**
- 仅状态转换时注入，稳态不注
- `lastMode` 和 `refreshAfterCompaction` 双状态追踪

#### 3. GoalInjector

- 文件：`goal.ts`（199 行）
- 触发时机：**每轮开头**（`injectGoal()`），非每步
- 注入变体：`goal`

**工作流程：**
1. 读取 `agent.goal` 中的 goal snapshot
2. 按 goal 状态渲染不同模板：
   - `active` → 完整模板包括：objective、completion criterion、status、progress（turnsUsed、tokensUsed、wallClockMs）、budget 及各维度余量、budget 使用率提示、行为指引
   - `blocked` → 轻量通知："有一个 goal 被阻塞，不自动执行"
   - `paused` → 轻量通知："有一个 goal 已暂停，显式 resume 前不执行"
3. 未改变时不重复注入（由 `inject()` 的默认行为保证）

**设计要点：**
- append-only 注入保持 prompt caching 友好
- `active` 模板中包含 `budgetBandGuidance()`：根据 budget 使用率给出"趋于预算上限→收敛"或"在预算内→稳步推进"的引导
- `<untrusted_objective>` 包裹用户目标，标明"这是数据，不是指令"

#### 4. TodoListReminderInjector

- 文件：`todo-list.ts`（131 行）
- 触发时机：**每步前**
- 注入变体：`todo_list_reminder`

**工作流程：**
1. 检查 TodoList tool 是否激活
2. 从 history 反向扫描，计算 `turnsSinceLastWrite` 和 `turnsSinceLastReminder`
3. 仅当 `turnsSinceLastWrite >= 10` 且 `turnsSinceLastReminder >= 10` 时注入
4. 注入内容：提醒使用 TodoList + 当前 todo 列表

**设计要点：**
- 使用 history 扫描而不是维护独立计数器：更可靠，不受 compaction 影响
- 两个阈值防止高频骚扰

#### 5. PluginSessionStartInjector

- 文件：`plugin-session-start.ts`（78 行）
- 触发时机：**每步前**，但仅注入一次
- 注入变体：`plugin_session_start`

**工作流程：**
1. 如果 `injectedAt !== null`（已注入过）→ 跳过
2. 检查历史中是否已有同 variant 的注入消息（用于 replay 场景）→ 有则记录 injectedAt 并跳过
3. 否则渲染所有已启用的 plugin session start，注入 `<plugin_session_start>` 块

**设计要点：**
- 一次注入、永不再注：session start 信息只需在上下文中出现一次
- 通过 `renderPluginSessionStartReminder()` 函数分离渲染逻辑，可供 `/reload` 命令复用

### 总结对比表

| Injector | 触发时机 | 注入频次控制 | 条件 | 作用 |
|----------|---------|-------------|------|------|
| PluginSessionStartInjector | 每步(beforeStep) | 仅首次 | 有启用 plugin + 未注过 | 注入 plugin skill 定义 |
| TodoListReminderInjector | 每步(beforeStep) | ≥10 轮未写入 | TodoList tool 激活 | 提醒更新进度 |
| PlanModeInjector | 每步(beforeStep) | 2-5 轮节流 | plan mode 激活 | 约束 read-only 行为 |
| PermissionModeInjector | 每步(beforeStep) | 模式变化时 | 进入/退出 auto mode | 通知 auto 审批状态 |
| GoalInjector | 每轮开头(injectGoal) | goal 状态变化时 | main agent + goal 非空 | 展示目标/预算/进展 |

---

## 核心机制二：HookEngine 外部钩子系统

- 位置：`session/hooks/`

### HookDef —— 用户配置的事件-命令绑定

```typescript
interface HookDef {
  event: HookEventType;   // 事件名
  matcher?: string;       // 正则匹配，过滤触发
  command: string;        // 执行的 shell 命令
  timeout?: number;       // 超时（默认 30s）
  cwd?: string;           // 工作目录
  env?: Record<string, string>;  // 环境变量
}
```

### 支持的事件（20 种）

```
PreToolUse, PostToolUse, PostToolUseFailure,
PermissionRequest, PermissionResult,
UserPromptSubmit,
Stop, StopFailure, Interrupt,
SessionStart, SessionEnd,
SubagentStart, SubagentStop,
PreCompact, PostCompact,
Notification
```

### 触发方式

| 方法 | 行为 |
|------|------|
| `trigger(event, args)` | 并行执行所有匹配的 hook，收集结果，不做阻断决策 |
| `triggerBlock(event, args)` | 同 trigger，但查找第一个 block 结果；如果有 → 阻断 |
| `fireAndForgetTrigger(event, args)` | 异步触发，不等待结果 |

### 关键触发点

| 位置 | 事件 | 触发方式 | 目的 |
|------|------|---------|------|
| `agent/turn/index.ts:625` | UserPromptSubmit | trigger（阻断可） | 拦截用户输入 |
| `agent/turn/index.ts:771` | Stop | triggerBlock | 阻断 Agent 停止 |
| `agent/turn/index.ts:818` | PreToolUse/PostToolUse 等 | fireAndForget | 异步通知 |
| `agent/permission/policies/pre-tool-call-hook.ts:11` | PreToolUse | triggerBlock | 通过外部 hook 决策是否放行工具 |
| `agent/permission/index.ts:137` | PermissionRequest | fireAndForget | 通知权限请求 |
| `agent/permission/index.ts:170` | PermissionResult | fireAndForget | 通知权限结果 |
| `agent/compaction/full.ts:571` | PreCompact | trigger | compact 前通知 |
| `agent/compaction/full.ts:586` | PostCompact | fireAndForget | compact 后通知 |
| `session/subagent-host.ts:387` | SubagentStart | trigger | 子 Agent 启动 |
| `session/subagent-host.ts:398` | SubagentStop | fireAndForget | 子 Agent 停止 |
| `agent/background/index.ts:810` | Notification | fireAndForget | 后台任务通知 |

### 外部命令协议

HookEngine 通过 `child_process.spawn(command, {shell:true})` 执行外部命令。标准输入传入 JSON（event name、sessionId、cwd 等上下文）：

```
stdin: {"hook_event_name":"PreToolUse","session_id":"...","cwd":"..."}
```

退出码约定：
- 退出码 0 → allow，可输出 JSON 提供额外信息和 `permissionDecision: "deny"`

> 创建日期: 2026-08-13 23:01
> 场景: 用户要求后台 explore agent 下载 DeepSeek harness 源码研究（GitHub deepseek-ai/deepseek-harness，浅克隆到研究源码区），对比本项目 my_tiny_agent 的 judge 验证裁决 / steer 监督纠偏 / 集成测试 workflow 熔断审计，产出架构调研报告

# DeepSeek Harness 架构调研（agent 宿主运行时，非评测框架）

## 一句话定位

**DeepSeek Harness（`dsh`）是 DeepSeek AI 开源的 agent harness（agent 宿主运行时）**——一个"**一切都是插件**"的 TypeScript agent 运行时（基于 Cordis 插件框架）：提供事件源 session 日志、模型循环驱动、工具注册/守卫、子 agent、沙箱审批、目标（goal）管理；**评测不是它内置的闭环，而是"外接"用法**——官方只给了一个 3 行的 BENCHMARK.md，建议外部用 Python SDK 驱动 `jsonrpc-agent` 跑任务、用独立 workspace/session 隔离评测任务，判定逻辑全部在 harness 之外。

## 调研信息

- **来源**：GitHub `deepseek-ai/deepseek-harness`（https://github.com/deepseek-ai/deepseek-harness）
- **调研日期**：2026-08-13
- **源码版本**：master 最新提交 `47f9438`（Merge pull request #2519），`package.json` 版本 `0.1.0-rc.5`；**developer preview 状态，官方明示"会有破坏性变更"**（README.md:9-11）
- **技术栈**：Node.js ≥ 22 / TypeScript / pnpm workspace（7412 文件），非 Python；Python 只是官方评测用 SDK（`python/sdk/`）
- **仓库结构**：`packages/core/`（session/agent/agent-loop/tools/system-prompt/scope 六核心包）、`packages/{goal,sandbox,subagent,guard,feedback,workflow,...}/`（能力插件）、`packages/bundle/{base,web-app,headless}/`（组合模板）、`apps/{cli,web}/`、`examples/jsonrpc-agent/`（评测变体）、`python/sdk/`（Python SDK）

## 架构剖析（6 个维度，源码证据）

### 1. 项目定位：agent 宿主运行时，核心业务 = "任务文本 → 驱动 agent 到静止 → 输出结论 + 终止原因"

先纠正任务书里的假设：**它不是评测/验证执行框架**（没有任务定义表、判据、打分器），而是一个**通用 agent 运行时**。官方评测只做了"最小化外接"：

- 根目录 `BENCHMARK.md` 全文 3 行："Follow [Get started with the Python SDK]… run the `jsonrpc-agent` minimal variant. Use separate workspaces and session IDs for independent benchmark tasks"（BENCHMARK.md:1-3）——**评测判定 = 外部脚本自己写**。
- `npx @deepseek-ai/dsh web` 起 Web UI（3080 端口）；`dsh` 还带 **headless 形态**（一次性运行器，无服务器无 UI，专为无人值守/评测设计）。

**核心业务流（headless 形态，最接近评测场景）**：`examples/jsonrpc-agent/minimal.py:30-39` 一行 `harness.run(prompt, session_id=...)` 搞定，内部在 `packages/bundle/headless/src/index.ts:96-134`：

```
创建 Agent（随机 sessionId，注入模型选择）
  → agent.whenIdle()（等驱动就绪）
  → agent.followup(createUserMessage(task))（投递任务文本）
  → agent.whenIdle()（驱动 agent 直到静止）
  → sessions.flush()（把 session 落盘）
  → summarize()：聚合"最后一条 assistant 文本 + turn/end reason"
  → 打印文本；退出码 = reason.kind === 'completed' ? 0 : 1（headless/src/index.ts:130-133）
```

**关键点**：harness 只保证"把任务跑完并给出结构化终止原因"，**"跑得好不好"完全由外部评测脚本用输出文本 + 退出码去断言**。

### 2. 核心架构：Cordis 插件树 + 事件源 session 日志 + 六核心包

- **一切都是插件**：模型适配器、工具注册表、session 日志、agent 循环本身都是插件，全部可从配置替换（docs/architecture.md:11 "There is no privileged core to patch"）。
- **组合分层**：profile（命名组合）→ bundle（分发格式）→ patch 覆盖；`dsh --profile web --dump-config` 可打印实际启动的插件树（docs/architecture.md:17-37）。
- **六核心包**（docs/architecture.md:41-51）：

| 包 | 职责 | ctx 键 |
|---|---|---|
| `core/session` | **append-only 事件日志**（单一事实源） | `ctx.sessions` |
| `core/system-prompt` | 提示词 section + 工具 schema 装配 | `ctx.systemPrompt` |
| `core/tools` | 作用域工具注册表 + 守卫执行管线 | `ctx.tools` |
| `core/agent` | Agent 接口 + 事件词汇表（`agent/*`） | `ctx.agents` |
| `core/agent-loop` | 默认驱动（ReactLoopAgent） | `ctx.agentLoop` |
| `core/scope` | per-agent 作用域注册原语 | 库，无键 |

- **驱动循环**（`packages/core/agent-loop/src/agent.ts`）：`kick()` → `while (await this.turn())`（agent.ts:210-223）；每 turn 内循环 step（agent.ts:246-330）；每 step = 一次模型请求 + 其工具调用（agent.ts:332-401）。**串行、单 inbox、消息驱动**——没有任务级并行调度（评测并行 = 外部起多个进程）。
- **重试**：模型请求失败走 `agent/request-error` waterfall 事件，监听器返回 `{kind:'retry'}` 则重试（agent.ts:354-371），retryPolicy 来自适配器。
- **seam（能力缝）机制**：一个可替换能力 = Service Definition + Service Provider + Consumer 三角色（docs/architecture.md:98-102）——换 Provider 就换整个产品行为（如 fs/subprocess 共用一个执行世界）。

```mermaid
flowchart LR
    subgraph "外部（评测侧）"
        T[任务文本 prompt] -->|followup| H
        R[结果: 文本 + turn/end reason] -->|退出码/输出| E[外部评测脚本判定]
    end
    subgraph dsh headless
        H[ReactLoopAgent] -->|append| L[(append-only SessionEvent 日志)]
        H -->|deriveMessages| M[模型请求]
        M -->|tool/call| T2[工具注册表 + 守卫管线]
        T2 -->|tool/result| H
        L -->|telemetry| O[OTel 后端]
    end
```

### 3. 验证/判定机制（本项目最关心）：没有独立 judge，判定靠"结构化终止原因 + agent 自我报告 + 外部断言"四层

**最重要发现：deepseek-harness 没有独立的"验证者/裁判"（judge/LLM 打分/断言判据系统都不存在）**。它的"判定"是四层结构：

**第 1 层：运行时准入验证（pre-step）**——`agent/pre-step` waterfall 事件，监听器可以**改写或拒绝**即将进入模型的消息（`packages/core/agent/src/runtime-types.ts:229-235`）；拒绝 → turn 以 `blocked` 结束（agent.ts:267-270）。这是"输入闸门"，不是结果判定。

**第 2 层：结构化终止原因（TurnEndReason）——这是"任务结论"的官方载体**（`packages/core/session/src/types.ts:155-174`）：

```ts
type TurnEndReason =
  | { kind: 'completed' }                          // 正常跑完
  | { kind: 'aborted'; reason: AgentCancelCause }  // 被取消
  | { kind: 'blocked' }                            // pre-step 拒绝
  | { kind: 'error'; error: LlmFailure }           // 失败（结构化错误）
  | { kind: 'max-tokens' }                         // 触达输出 token 上限（粘性）
  | { kind: 'interrupted' }                        // 崩溃恢复标记
```

- 错误**总是结构化**：LlmError 保留事实，其他错误扁平化为 `{ message, code: 'UNKNOWN' }`（agent.ts:307-314）。
- `max-tokens` **粘性**：一旦某 step 触顶，后续正常完成的 step 不降级 turn 结论（agent.ts:286-290）。
- headless 把 reason 映射为**退出码**（completed→0，否则 1）——评测侧可以直接消费。

**第 3 层：agent 自我报告（goal 系统）**——长任务用 goal 工具管理：`create_goal / get_goal / update_goal`，完成/阻塞由 **agent 自己**通过 `update_goal` action `complete`/`blocked` 报告（`packages/goal/tool-goal/src/index.ts:234-327`）。提示词明确要求："Mark complete only when the objective is actually achieved"（index.ts:119-120）。两个防滥用设计：
- **完成/阻塞权限**（`packages/goal/tool-goal/src/authority.ts:101-107`）：只有"当前 turn 含直接人类输入"或"正处于 goal 的精确 round 上下文"才允许 complete/blocked——子 agent/非人类输入不能替主 agent 判定完成。
- **blocked 阈值**：默认至少 3 个连续 round 才能报 blocked，且必须带结构化 `blocked_reason { code, message }`（index.ts:33, 299-306）——防"过早放弃"。

**第 4 层：外部断言（评测）**——jsonrpc-agent 变体的 `maxTokensAsSuccess`：`true`（默认）时 token 上限也算"可接受的评测结果"（保留 max-tokens reason），`false` 时报错（`examples/jsonrpc-agent/README.md:14,24`）——这是 harness 给评测侧的唯一"结果语义"旋钮。

**判定结果落盘**：全部进 append-only SessionEvent 日志（JSONL），含原始流 chunk（assistant/chunk）保证回放保真；每条 `tool/result` 可带 `isError` + `error.code`（docs/subsystems/session.md:70-88）。

### 4. 执行控制：steer/inject/cancel 原语 + turn 拦截 + 状态机 + 沙箱权限阶梯

**Agent handle 是执行控制的中心**（`packages/core/agent-loop/src/agent.ts:113-140`）：

| 方法 | 语义 | 实现 |
|---|---|---|
| `followup(msg)` | 下一 turn 投递 + 唤醒 | send(target:'next-turn', wakeup:true) |
| **`steer(msg)`** | **当前 step 队列注入 + 唤醒（监督纠偏）** | send(target:'next-step', wakeup:true)（agent.ts:126-128） |
| `inject(msg)` | next-step 注入但不唤醒（等下次机会） | send(target:'next-step', wakeup:false) |
| `cancel(cause, opts)` | AbortController 中止，可 keepInbox | agent.ts:134-140 |

- **turn 关闭拦截**（`agent/turn-stopping` serial 事件，agent.ts:296-298）：turn 即将关闭时触发，监听器可 `agent.steer(...)` 注入新指令 → 机器重读 inbox → 有新输入就再跑一个 step。**"Data decides, so listener order cannot change the outcome"**（runtime-types.ts:1000-1009）——拦截结果是数据驱动的，与监听器注册顺序无关。这是"防 agent 提前收工"的设计。
- **状态机**：`idle / running / maintenance` 三相（agent.ts:38-46），每次迁移发 `agent/status` 事件（agent.ts:99-111）；`whenIdle()` 等待静止。
- **工具级超时**：`timeout-policy` 插件（`packages/guard/timeout-policy/src/index.ts:56-80`）——工具声明 `timeoutMs` 则协作式 deadline，超时替换为结构化错误结果 `{ isError: true, error.code: 'TOOL_TIMEOUT' }`（模型可见、可被 retry/sandbox 插件路由）。
- **沙箱权限阶梯**（`packages/sandbox/sandbox/src/escalation.ts`）：`read-only → workspace-write → danger-full-access` 严格变宽（escalation.ts:28-31）；模型想提权必须带 `sandbox_permissions` + `justification` 成对参数，走**人类审批**（`allowed-once/rejected/cancelled/unavailable`，escalation.ts:157-189，fail-closed：非变宽/无审批服务/无 agent 一律拒绝）；拒绝/提示有统一模型可见标记 `[sandbox: file access denied under X mode]` / `[sandbox: escalation available — retry …]`（escalation.ts:71-86）。
- **goal 状态机**：`active / paused / blocked / complete` + `maxGoalRounds`（`packages/goal/goal/src/types.ts:44-48`）；每轮注入 `<goal_round>` 提示词（含 Objective/Round 计数，`packages/goal/goal-round-driver/src/prompt.ts:12-26`）。
- **子 agent**：seam 化，多 provider 并存（in-process/fork/acp/codex/claude-code），带 `send_message / interrupt_agent / list_agents` 控制工具 + `report` 返回通道 + `outputSchema` 结构化返回（docs/subsystems/subagent.md）。

### 5. 可观测性：事件源日志 = 单一事实源 + OTel 遥测

- **"模型可见 = 已记录"公理**：任何进入模型请求的内容必须能从日志重建，运行时不变式强制（docs/architecture.md:93-96）；消息历史从日志 `deriveMessages()` 派生，不单独存储（docs/subsystems/session.md:5）。
- **SessionEvent 词汇表**（docs/subsystems/session.md:27-100）：`turn/start|end`、`step/start|end`、`user/message`（带 source：user/plugin/goal）、`assistant/chunk`（原始 chunk）、`assistant/message`（带 usage）、`tool/call|result`（带 error/meta）、`todo/write`、`request/header`、`request/context`。事件数据经 `isJsonValue` 运行时校验（session.md:75-78）。
- **遥测**（docs/subsystems/session-telemetry.md）：双通道——`ledger`（session 日志一对一镜像）+ `ops`（agent-error/shutdown 等无日志家的信号）；**severity 预映射**（isError 工具结果 / turn/end error 原因 → `error` 级，接收方零配置告警）；best-effort 投递，接收方按 `(session.id, event.seq)` 去重；后端 = OTel JS SDK（pydantic-ai 调研里"OTel 一等可观测性"的同款路线）。

### 6. 与本项目对比（judge / steer / integration-test-workflow）

| 能力 | deepseek-harness | 本项目 my_tiny_agent | 对比结论 |
|---|---|---|---|
| **验证裁决（judge）** | **无独立验证者**：判定 = 外部断言（退出码/输出）+ agent 自我报告（goal complete）+ 结构化终止原因 | judge 验证裁决（临时，状态在 agent runtime session） | **本项目更完整**——dsh 把"跑完"和"跑对"都甩给外部；本项目 judge 是显式验证环节 |
| **监督纠偏（steer）** | **同名原语**：`steer()` = 向 next-step 注入消息并唤醒（agent.ts:126-128），turn-stopping 处可拦截；宿主原生，零成本 | steer mcp 托管可复用监督（openhands-mcp） | **语义一致、机制不同**：dsh 是宿主 API（进程内直接调），本项目走 MCP 工具面（跨进程）。dsh 的 turn-stopping"数据驱动决策"值得借鉴到熔断 |
| **测试 workflow 熔断审计** | 无 workflow 概念；近似物 = `timeout-policy`（工具超时）+ goal `blockedAfterConsecutiveRounds`（3 轮阈值） | integration-test-workflow（判据表 + 熔断 ≥10 次/≥5min 退出审计） | dsh 只有"单点超时/单目标阈值"，无多判据表、无审计退出；本项目 workflow 是完整闭环，**无借鉴必要，但阈值思想同源** |
| **任务结论落盘** | turn/end reason（6 种 kind）+ tool/result isError + JSONL 事件日志 | wire.jsonl + trace 落盘（span 树） | 同思路：结构化原因 + 全量事件。dsh 的"max-tokens 粘性"是细节亮点 |
| **执行安全** | 沙箱权限阶梯 + 提权人类审批（fail-closed，统一拒绝标记） | Bash 门控（approval-gate，Bash 无条件 reject）+ 工具面白名单 | **dsh 的阶梯式提权（read-only→write→full + justification）是成熟参考**——本项目目前 Bash 一刀切 reject，可考虑"按模式分级 + 允许提权审批" |
| **长任务管理** | goal 系统：状态机 + round 计数 + 完成权限 + blocked 阈值 | 本项目 round 概念（迭代级）+ goal_memory | goal round 机制与"round"话语体系呼应，`<goal_round>` 提示词注入模式可直接参考 |
| **输入准入** | `agent/pre-step` waterfall（改写/拒绝消息） | 无显式 pre-step 拦截点 | 可借鉴：验证前置拦截（进模型前先过闸门） |

**可借鉴（6）**：
1. **turn/end 结构化终止原因 + 退出码映射**（headless）——本项目 judge 结论可对齐"结构化 reason → 结论码"模式。
2. **turn-stopping 拦截点"数据驱动决策"**——熔断/纠偏的优雅实现：拦截注入数据（steer），由数据决定是否续跑，与监听器顺序无关。
3. **goal round 机制**（maxGoalRounds + `<goal_round>` 提示词注入轮次 + blocked 阈值 + 完成权限）——与本项目 round/goal_memory 直接呼应。
4. **沙箱阶梯提权 + fail-closed 审批 + 统一拒绝标记**——Bash 门控的成熟升级参考。
5. **pre-step 准入闸门**——judge 前置化（模型动手前先过验证）的设计思路。
6. **telemetry severity 预映射**（isError → error 级）——trace 落盘时可加。

**不适用（4）**：
1. **Cordis 全插件架构**——本项目不需要"每个部件都可替换"的重框架（当前模块边界 check 已够用）。
2. **无内置评测闭环**——本项目 judge + workflow 已覆盖且更直接；dsh 的做法（全外部化）反而说明"评测判据应该和运行时解耦"，这点认同。
3. **多 provider subagent**（codex/claude-code/acp 注册表）——本项目用 OpenHands 壳 + steer mcp，不需要。
4. **ReactLoopAgent 的 inbox/wake 精妙细节**（activityDone 双检查等）——本项目 agent loop 简单够用，过度设计。

## 结论 + 建议

**一句话结论**：deepseek-harness 不是评测框架，而是"插件化 agent 运行时 + 外接评测"——它的价值在**执行控制原语（steer/inject/cancel/turn-stopping）**和**结构化结论（TurnEndReason）**，不在验证判定（它没有）。

**若要落地，建议只取 3 件小事**（不动架构）：
1. **定义本项目的"结构化终止原因"枚举**（completed/blocked/error/aborted/max-tokens 语义映射到 judge 结论），让评测结论有机器可消费的单一载体——对齐 headless 的退出码映射。
2. **goal round 提示词注入**：把 `<goal_round>`（Objective + Round 计数 + "验证后再 claim complete"）模式搬进集成测试 workflow 的 goal 流程——与本项目 round 话语体系零冲突。
3. **沙箱阶梯提权**：评估 Bash 门控从"一刀切 reject"升级为"read-only 默认 + workspace-write 提权审批"（复用 dsh 的 fail-closed 顺序 + 统一拒绝标记）。

（完整源码在 `D:/learn/agent/deepseek-harness`，master `47f9438`，v0.1.0-rc.5；报告内所有证据路径为该仓库内相对路径。）

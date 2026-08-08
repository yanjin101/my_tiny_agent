# Agent 记录粒度研究：事件级 vs turn（run）级 vs 迭代级

> 创建日期: 2026-08-01 19:46
> 场景: mypi 记忆架构评审中，需澄清 wire 记录粒度（事件级/turn 级/run 级）的关系——kimi code wire 写入粒度实证 + 与 mypi 术语的映射，为 session 数据库设计提供粒度决策依据

> 来源: kimi code 源码（D:/learn/agent/kimi-code：packages/agent-core/src/agent/records/types.ts、packages/agent-core/src/agent/records/index.ts、packages/agent-core/src/agent/records/persistence.ts、packages/agent-core/src/loop/run-turn.ts、packages/agent-core/src/loop/turn-step.ts）+ mypi 源码（src/agent.ts、src/session.ts）
> 调研日期: 2026-08-01
> 核心发现: **三个粒度是三层嵌套关系：交互级（turn/run）> 迭代级（step/round）> 事件级（记录）。kimi code 的 wire 是事件级写入（比 turn 更细），mypi 现状也是事件级——粒度正确，无需改变；但"注入"与"记录"是两回事：记录用最细的事件级，注入用粗粒度的概况/窗口**
> 与 mypi 的相关性: mypi 记忆架构中，wire/events 表按事件级记录（支撑精确重放与窗口重建）；engram 按 run 级注入（恢复快照）；state 按 turn 级写入（工作记忆）——三层粒度各司其职，缺一不可

---

## 1. 结论速览

**三个粒度是三层嵌套关系，不是并列选项：**

```
session（会话，跨多次交互）
  └─ 交互级：一次用户输入 → agent 完整响应
       │         kimi 叫 turn，mypi 叫 run()——同一层
       └─ 迭代级：一次 LLM 调用 + 工具执行循环
             │         kimi 叫 step，mypi 叫 round——同一层
             └─ 事件级：wire 记录粒度（每个状态转移一条）
```

**关键结论**：
1. **kimi code 的 wire 是事件级**——一个 turn 会写 5~10 条记录，一个 step 会写多条（prompt/消息/请求/用量各一条），不是 turn 级、不是 run 级聚合
2. **mypi 现状 wire 也是事件级**（`SessionManager.log()` 每条 `WireRecord` 一次 append）——与 kimi 对齐，粒度正确
3. **"记录粒度"与"注入粒度"是两件事**：记录永远用最细的事件级（保证重放完整性）；注入用粗粒度（engram 概况 run 级注入、窗口 15 轮、state turn 级）——mypi 记忆架构正是这个分工

---

## 2. 术语映射（kimi code vs mypi）

两个项目对同一层级用了不同术语，混用是歧义的根源：

| 统一层级 | kimi code 术语 | mypi 术语 | 证据 |
|---------|---------------|----------|------|
| **交互级**（一次用户输入 → 完整响应） | `turn` | `run()` | kimi: `loop/run-turn.ts`（"turn result"）；mypi: `agent.ts:58` `run(userInput, history?)` |
| **迭代级**（一次 LLM 调用循环） | `step`（loop step） | `round` | kimi: `loop/turn-step.ts`（"One-step execution"）；mypi: `agent.ts:73` `for round in 0..maxRounds` |
| **事件级**（wire 记录） | `AgentRecord`（30+ 类型） | `WireRecord`（7 类型） | kimi: `agent/records/types.ts`；mypi: `session.ts:24` |

⚠️ **mypi 内部有个术语瑕疵**：`agent.ts` 的循环变量是 `round`，但 emit 的事件名是 `turn_start`/`turn_end`——即 mypi 把"迭代级"叫成 turn。这与 kimi 的 turn（交互级）冲突。**本报告及记忆架构文档统一采用**：`run()` = 交互级、`round` = 迭代级、`record` = 事件级；mypi 内部事件名 `turn_start` 暂不改（改名为 `round_start` 属低优先级清理项）。

---

## 3. 三层模型详解

### 3.1 交互级（turn / run）

- **语义**：用户发一条消息，agent 处理到给出最终回答（或超限/中断）的完整过程
- **kimi code**：`run-turn.ts` 一次调用 = 一个 turn，内部可执行多个 step，`end_turn` 停止
- **mypi**：`agent.run()` 一次调用 = 一个交互，内部 for round 循环直到无 tool call
- **记忆架构角色**：engram **run 级注入**（`agent.run()` 开始时一次，恢复快照）

### 3.2 迭代级（step / round）

- **语义**：agent 循环中的一步——调 LLM → 解析 → 执行工具 → 结果回填
- **kimi code**：`turn-step.ts` 的 `executeLoopStep()`；一次 turn 可有多个 step（每调一次工具就多一步）
- **mypi**：`agent.ts:73` 的 for 循环体，`maxRounds`（15）是迭代上限
- **记忆架构角色**：**state turn 边界写入**的"turn"指哪层？——mypi 文档写"turn 边界持久化"，按 mypi 现状事件名，指 **round（迭代级）边界**，即每次 LLM 调用结束写一次 state。此表述与 kimi 的 turn（交互级）语义不一致，**建议 mypi 记忆文档统一为"round 边界"或明确注明"mypi 的 turn=round"**（见第 6 节遗留）

### 3.3 事件级（record）

- **语义**：不可再分的最小状态转移——一条消息、一次工具调用、一次 LLM 请求、一次用量
- **kimi code**：`AgentRecord` 类型表（`records/types.ts`）：`context.append_message`（每消息一条）、`llm.request`（每出站请求一条，含 retry）、`turn.prompt`、`usage.record` 等
- **mypi**：`WireRecord` 7 类型（`session.ts:24`）：`user_message` / `assistant_thinking` / `tool_call` / `tool_result` / `assistant_message` / `error` / `metadata`
- **记忆架构角色**：wire / events 表按事件级记录——**支撑重放重建、窗口还原、召回检索的唯一数据源**

---

## 4. kimi code 事件级写入实证

### 4.1 写入入口（一条事件 → 一次 append）

`packages/agent-core/src/agent/records/index.ts:216`：

```ts
logRecord(record: AgentRecord): void {
  ...
  this.persistence?.append(stamped);   // 一条事件记录 → 一次 append
}
```

### 4.2 记录粒度（比 step 更细）

`packages/agent-core/src/agent/records/types.ts:22` 头部注释：

> "Agent records are the ordered event log used to rebuild agent state on resume."

| 记录类型 | 含义 | 触发频率 |
|---------|------|---------|
| `turn.prompt` / `turn.steer` | 每轮 prompt 输入 | 每 step 1 条 |
| `context.append_message` | **每加一条消息** | 每消息 1 条 |
| `context.append_loop_event` | 每个 loop 事件 | 每事件 1 条 |
| `llm.request` | **每次出站模型请求**（含 retry/compaction round） | 每请求 1 条 |
| `usage.record` | 每次用量 | 每请求 1 条 |

一个 step ≈ 2~4 条（prompt + 消息 + 请求 + 用量）；一个 turn（多 step）≈ 5~10 条；一次交互的完整记录是事件级序列。

### 4.3 落盘（异步批量，不改变粒度）

`persistence.ts:99-103`：`append()` 入内存 pending 队列 → `scheduleFlush()` 异步批量写盘。**粒度是逻辑事件级，落盘是物理批量**——两者不冲突。

---

## 5. mypi 现状对照

| 维度 | kimi code | mypi 现状 | 结论 |
|------|-----------|----------|------|
| 交互级 | `turn`（run-turn.ts） | `run()`（agent.ts:58） | 对应，术语不同 |
| 迭代级 | `step`（turn-step.ts） | `round`（agent.ts:73，事件名 turn_start） | 对应，mypi 事件名有歧义 |
| 记录类型 | AgentRecord 30+ 类型 | WireRecord 7 类型 | mypi 更简，够用 |
| 记录粒度 | 事件级（每状态转移一条） | **事件级**（每事件 append 一次） | ✅ 一致 |
| 生命周期 | session 级（一个 agent 一个 wire） | session 级（`.mypi/session_<uuid>/wire.jsonl`） | ✅ 一致 |
| 恢复 | 全量回放 wire | `loadMessages()` 全量回放（现状） | 新架构改为窗口 + engram 注入 |

---

## 6. 对 mypi 记忆架构的影响（粒度分工）

mypi 记忆架构（`designs/memory/architecture.md`）三层粒度各司其职：

| 机制 | 粒度 | 理由 |
|------|------|------|
| **wire / events 表记录** | 事件级（最细） | 精确重放重建、窗口还原、召回检索的单一数据源（kimi 同款事件级） |
| **窗口 `getWindow`** | 迭代级×15（最近 maxRounds 轮） | 恢复时给模型"最近一次完整工作会话"，完整消息序列还原 |
| **engram 注入** | 交互级（run 级快照） | 恢复时一次注入"我做过的重要的事"，有界概况，不随事件增长 |
| **state 持久化** | 迭代级边界（mypi 现状"turn 边界"） | 每次 LLM 调用结束 checkpoint 一次，工作记忆 |

**遗留（写入实现 plan 前统一）**：
1. mypi `agent.ts` 的 `turn_start/turn_end` 事件名实际指迭代级（round）——记忆文档中"state turn 边界持久化"的"turn"需明确 = mypi 的 round（迭代级），避免与 kimi 的 turn（交互级）混淆；低优先级可改名 `round_start/round_end`
2. mypi 的 WireRecord 缺 `context_compaction` 事件（审计报告 S3）——事件级记录要完整覆盖状态转移，压缩动作本身也应记录（已列入 memory 相关待办）

---

## 7. 结论

1. **粒度层级**：交互级（turn/run）⊃ 迭代级（step/round）⊃ 事件级（record）——三层嵌套，不是并列
2. **记录粒度选最细**：kimi 与 mypi 现状都是事件级，正确——事件级是重放/还原/检索的通用底层，任何粗粒度需求（窗口、概况）都能从事件级派生
3. **注入粒度选粗**：记忆注入（engram run 级、窗口 15 轮）与记录粒度解耦——记录管"完整"，注入管"够用"，这是记忆架构上下文可控的核心
4. **术语统一**：mypi 的 run=交互级、round=迭代级、record=事件级；`turn` 一词与 kimi 冲突，文档中需按此约定使用

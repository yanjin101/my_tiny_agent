# Design: computer-use 角色级固定会话（会话复用实现）

> 创建日期: 2026-08-08 22:40
> 场景: `specs/computer-use/session-reuse.md` 的 HOW——StateStore 区分会话 id 与任务状态，实现大脑/小脑角色级固定会话复用 + 会话堆积修复。坑 50 的矛盾（stale running 阻塞新 run）通过"只重置任务状态、保留会话 id"解决，不再删整个 state 文件。

## 0. 一句话（trivial）

**执行者是带记忆的有状态 agent，会话要复用（初次创建，之后 resume）**。当前每轮新建的根因是两个"删 state"动作（`cu_run` 删 engine.state + e2e 前清残留）丢掉了会话 id。修法：**StateStore 加 `resetTaskState()`——只清任务状态（execution_status/workflow/stage/checkpoint/escalation），保留 session_id**。复用会话 id 后，agent-server不新增会话目录（堆积根治），kimi 历史累积（执行者带记忆）。

## 1. 根因分析（为什么每轮新建）

### 1.1 小脑链路（cu_run 每轮新建）

```
cu_run 调用时（brain-control.ts:270）：
  rmSync(engine.state)          ← 删掉整个 state（含 session_id！）
  rmSync(engine.facts.jsonl)
  targets.delete("cerebellum")  ← 重建 client/transport
  createTarget()                ← 新 StateStore：无文件 → initialSnapshot()（session_id=null）
  → c2.run()                    ← run() 里 session_id===null → sessionNew()（新建！）
```

**断点**：`rmSync(engine.state)` 删掉了 `session_id`——下一轮 `run()` 看不到既有会话 → 无条件新建。

### 1.2 大脑链路（e2e_spawn 每轮新建）

```
e2e 前手动清理（坑 50 残留清理）：
  rm -rf .run/e2e-mcp-brain      ← 删掉整个 state dir（含 session_id）
→ goalStart()：existingSession = s.session_id === null → sessionNew()（新建！）
```

**断点**：e2e 前的 `rm -rf` 删掉了 `session_id`。

### 1.3 坑 50 为什么之前要删 state

坑 50（postmortem 2026-08-06）：StateStore 构造时读旧 `engine.state`，若上次是 `running`（e2e 中断残留），client 认为会话在跑 → 新 run 报"要求 idle 当前 running"。

**之前的修法**（删整个 state）**修对了坑 50 的一半**（任务状态重置），**但误杀了会话 id**（无法复用）。

## 2. 核心方案：resetTaskState()（保留 id，重置任务状态）

### 2.1 StateStore 新增方法

```ts
/** 重置任务状态（保留会话 id）：execution_status→IDLE，workflow/stage/checkpoint/escalation→null。
 *  坑 50 修复 v4：不删整个 state（丢 session_id = 每轮新建 = 执行者失忆），只清任务字段——复用会话 id 同时不阻塞新任务。 */
resetTaskState(): StateSnapshot {
  return this.update({
    execution_status: Status.IDLE,
    workflow_ref: null,
    stage: null,
    checkpoint: null,
    escalation: null,
  });
}
```

`session_id` **不在重置范围**——它是会话身份（持久），任务状态才是每轮可重置的。

### 2.2 改造点

| 位置 | 现状 | 改为 |
|------|------|------|
| `brain-control.ts` `cu_run` | `rmSync(engine.state)` + `rmSync(engine.facts.jsonl)` + 重建 target | 只 `resetTaskState()`（不删文件、不重建 client）——保留 cerebellum target 及其 session_id |
| `commands.ts` `run()` | 无条件 `sessionNew` | 有 `session_id` 时走 `sessionResume`（复用），无则 `sessionNew` |
| `commands.ts` `goalStart()` | 已有复用逻辑（existingSession 判断） | 保留——只需上游不删 state 即可生效 |
| e2e 前清理（坑 50 残留） | `rm -rf .run/e2e-mcp-brain` | 改为调 `resetTaskState()`（service 内或 e2e-mcp 内），保留 session_id |
| `cu_run` 的 facts 清理 | `rmSync(engine.facts.jsonl)` | 保留（facts 是任务审计，每轮清合理）；但 state 不清 session_id |

### 2.3 关键语义：session_id 与任务状态的分离

| 字段 | 归属 | 生命周期 |
|------|------|---------|
| `session_id` | 会话身份（角色级固定） | **持久**——跨轮保留，初次创建后不变 |
| `execution_status` | 任务状态 | **每轮重置**——新任务从 IDLE 开始 |
| `workflow_ref/stage/checkpoint/escalation` | 任务状态 | **每轮重置** |

## 3. 复用后的行为（执行者带记忆）

### 3.1 第二次 cu_run（同角色）

```
cu_run → resetTaskState()（execution_status→IDLE，session_id 保留）
  → c.run()：session_id !== null → sessionResume（复用，不新建）
  → agent-server：对既有会话 run（续跑语义）
  → kimi：同会话历史累积（第二次能看到第一次的 workflow/结果）——执行者带记忆
```

### 3.2 第二次 e2e_spawn（同角色）

```
e2e_spawn → goalStart()：existingSession = 保留的 session_id ≠ null
  → 不 sessionNew，直接 sessionGoalStart（复用）
  → kimi：同会话历史累积
```

### 3.3 跨轮任务边界（约束，非本 spec 范围）

复用 = 历史累积。任务边界靠 workflow/指令语义（如 cu_run 注入的 workflow 明确"这是新任务"）+ goal_memory 外化状态。**"忽略旧任务"是 e2e 测试注入的控制变量，不是架构默认**（spec §Out of Scope）。

## 4. 会话堆积修复

- **不再新增**：复用后agent-server `conversations/` 目录数量稳定（每角色一个）
- **历史 50 个**：一次性归档（`~/agent/openhands-sdk/workspace/conversations/` 下旧目录移到 `archive/`），后续不再堆积
- **不删 kimi session**：agent-server bashe_state.json 自动持久化 acp_session_id，恢复时 load_session（agent-server 原生机制，零改动）

## 5. 风险与缓解

| 风险 | 缓解 |
|------|------|
| 复用后旧任务上下文污染新任务 | spec 明确这是架构特性（执行者带记忆）；任务边界靠 workflow 指令 + goal_memory；e2e 测试用"忽略旧任务"注入模拟无记忆态（测试体系） |
| resetTaskState 后agent-server 侧会话实际状态非 IDLE（如 PAUSED/STUCK） | run/goalStart 前需确认agent-server状态——agent-server才是权威（坑 50 教训）：复用前先 status() 读agent-server状态，非 IDLE 用 cleanup/reset 对齐 |
| 已有 50 个会话的 kimi session 残留（磁盘占用） | 归档目录即可（agent-server重读 catalog 忽略 archive/）；kimi session 磁盘由 kimi 管理，不手动删 |
| e2e 前"清残留"习惯改 resetTaskState 后，client 复用旧 transport | 复用前提是 client/transport 存活；service 重启场景（服务停了再起）状态从磁盘恢复，session_id 仍在（state 文件不删） |

## 6. 验收（可机检）

1. 连续两次 `cu_run` → agent-server `conversations/` 目录数量不增（复用同一小脑会话 id）
2. 连续两次 `e2e_spawn` → 复用同一大脑会话 id
3. 复用后新任务不被旧 running 状态阻塞（坑 50 不复发）
4. 全量测试 + check 通过

## 7. 关联文档

- spec：`specs/computer-use/session-reuse.md`
- 架构决策：`specs/computer-use/architecture.md`（D8/D9）
- 坑 50：`audits/postmortem-2026-08-06-d8-brain-acp-implementation.md`
- 调研：子 agent 调研纪要（agent-server ACPAgent load_session 语义：复用 = 历史完整累积；无"复用 id + 清空历史"原语；fork 共享 kimi 会话）

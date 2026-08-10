# Design: openhands-client 定位修正（适配层薄 + 会话复用 + 工具状态文件化）

> 创建日期: 2026-08-08 03:30
> 场景: 02 移植后定位校准（用户拍板 2026-08-08）——OpenHandsClient 不是业务引擎，是**纯适配层**（复用 OpenHands SDK 状态机，为不同消费方提供统一命令面）；小脑 = **会话复用**（角色级固定会话：session_id 持久身份跨 run 复用，任务状态每轮重置，用户 2026-08-08 22:30 拍板）；工具状态 = **工具自身持久化文件**（Agent 级分区，模式 = 大脑 goal_memory/pitfalls）。
> 关联 spec: `project_develop_docs/specs/modules/openhands-client.md`
> 替代: `project_develop_docs/designs/openhands-client.md`（02 版核心骨架，本版为定位修正）
> 依据: `research/2026-08-08-0310-openhands-command-extension.md`（OpenHands 架构）+ `research/2026-08-03-0154-openhands-agent-sdk.md`（SDK 状态机/EventLog）+ kimi `service-design.md`（Scope 原语方法论）

## 目标终态

```
┌────────────────────────────────────────────────────────────────────┐
│ 消费方（大脑 / 主 agent / cu_* / e2e_*）——业务层厚，判定权在此      │
│   ToolStateTracker（no_progress→STUCK / 审批 / escalate 解析）      │
│   E2eClient（per-goal 观测）+ BrainClient（per-target 控制）        │
└──────────────────────────────┬─────────────────────────────────────┘
                               │ 命令（run/resume/...）+ 事件（engine.*/signal.*）
┌──────────────────────────────▼─────────────────────────────────────┐
│ openhands-client（适配层薄：状态机 + 命令封装 + 事件透传）            │
│   会话状态机（8 态，复用 OpenHands SDK 语义）→ engine.state + facts  │
│   命令封装（对 OpenHands SDK 状态机的操作面）→ run/resume/pause/...  │
│   事件透传（tool_call/request_permission 原样 emit，零判定）         │
└──────────────────────────────┬─────────────────────────────────────┘
                               │ Transport（可插拔：InMemory / OpenHands RPC）
┌──────────────────────────────▼─────────────────────────────────────┐
│ agent_runtime（小脑 = kimi acp 等）——被管 agent                     │
│   · 小脑会话 = 复用式（角色级固定）：session_id 持久跨 run 复用         │
│   · 工具使用状态 ≠ session：持久化在工具自身文件（Agent 级分区）      │
└────────────────────────────────────────────────────────────────────┘
```

## 设计决策（终态声明）

| 决策 | 内容 | 落点 |
|------|------|------|
| **定位** | openhands-client = 纯适配层（薄）——复用 OpenHands SDK 状态机，为消费方提供统一命令面；状态端点是用户的可观测性端点 | §边界 |
| **判定权** | no_progress→STUCK / 审批 / escalate 解析全部在消费方 | §工具状态 |
| **小脑语义** | 会话复用（角色级固定会话）：session_id 持久身份跨 run 复用（历史累积 + prefix cache 命中）；任务状态每轮重置 | §会话管理 |
| **工具状态归属** | 工具使用状态在**工具自身持久化文件**（Agent 级分区），不在 session | §工具状态 |
| **client 调用方式** | transport App 级复用 + client call 级（Multi-Scope 拆分） | §Scope 归属表 |
| **工具错误源** | `tool_call_terminal` 显式 `errorSource` 标注（transport/tool） | §工具状态文件化 |

## 会话管理策略（终态：角色级固定会话复用）

**会话生命周期 = 复用式**——小脑 = 角色级固定会话（用户 2026-08-08 拍板，specs/computer-use/session-reuse.md）：session_id 持久身份跨 run 复用，任务状态每轮重置。实测依据：重 spawn 每新会话首轮付 34k token 前缀重建（usage.inputOther），复用会话首轮 inputOther 34k→128、inputCacheRead 69k+ 命中；且省 kimi 冷启动 ~18s。

| 维度 | 终态 |
|------|------|
| run | **优先复用既有会话**（resetTaskState 保留 session_id → sessionPrompt 同一 kimi 会话，历史累积 = 大脑带记忆 + prefix cache 命中）；无会话才 sessionNew |
| resume | 恢复被暂停会话（既有语义） |
| session_id | 持久身份（跨 run 保留，供复用；cleanup/abort 才清） |
| 状态身份 | 会话级（跨 run 复用，kimi wire 累积） |

**OpenHandsClient 命令面调整**：
- `run`：state 有 session_id → 复用（sessionPrompt 既有会话）；无 → sessionNew；复用失败（会话失效）→ fallback sessionNew
- `session_id` 快照字段 = 持久会话引用（resetTaskState 保留，cleanup/abort 清）
- `resetTaskState`：任务状态归 IDLE + **保留 session_id**（复用前提）
- 状态同步（D-T-4 落地镜像）：`engine.state_update(finished)` → client 状态机 RUNNING→FINISHED（cli 场景无常驻 client 不镜像——run 复用靠 serve 场景；cli 场景会话复用需后续会话状态查询）

## 工具状态文件化（Agent 级分区，模式 = goal_memory）

**小脑工具使用状态**（screen_* 调用成败、no_progress 累计、errHits、踩坑记录）**不随 session 存亡**，持久化在工具自身文件——**模式 = 大脑 goal_memory**：

```
{root}/.mypi/tools/<tool-name>/          ← 工具状态分区（Agent 级，keyed by 工具名）
├── state.json           工具运行状态（no_progress 计数 / 最近调用 / errHits）
├── pitfalls.md          踩坑记录（跨 session 存活，类比大脑 pitfalls.md）
└── audits/              复盘/审计（类比大脑 goal_memory/audits/）
```

**对比大脑 goal_memory（参考模式）**：

| 大脑 goal_memory | 小脑工具状态 |
|-----------------|-------------|
| `<goal主题>/workflow.md + pitfalls.md + audits/` | `<tool-name>/state.json + pitfalls.md + audits/` |
| Agent 级（keyed by 大脑任务身份） | Agent 级（keyed by 工具名） |
| 无状态大脑：只读本分区，凭闭环踩坑沉淀 | 无状态小脑：工具调用写本分区，跨 session 存活 |
| 坑库 archive 沉淀（不参与运行时） | 同（pitfalls 累积，archive 归档） |

**判定链**（回应"判定权在消费方"）：
```
小脑工具调用（screen_perceive 等）
  → 消费方 ToolStateTracker 订阅事件流（适配层透传）
  → 判定：no_progress 计数 / errHits 提取 / 审批决策 / escalate 解析
  → 结果写工具状态文件（{root}/.mypi/tools/<tool>/…）
  → 不写 session（工具状态 = Agent 级记忆，不随会话身份/任务轮次存亡）
```

**错误源区分（调用层 vs 返回内容）**：消费方判定工具状态时，必须区分两层错误——否则"工具调用失败"与"工具返回错误内容"混为一谈，踩坑记录/重试策略都会错：

| 错误层 | 载体 | 判定含义 | 消费方处置 |
|--------|------|---------|-----------|
| **调用层**（transport 执行失败） | transport 方法 **throw**（`[ERR_OPENHANDS_CLIENT_TRANSPORT]...`，如 sessionNew 无响应 / 连接断 / 超时） | 工具根本没执行成功 | 重试 / 放弃 / 记录 transport 故障（不算工具踩坑） |
| **返回内容层**（工具执行返回但内容含错） | `tool_call_terminal` 事件（status + raw_output） | 工具执行了，结果标记错误 | 写踩坑 pitfalls.md / errHits 提取 / no_progress 判定 |

**`tool_call_terminal` 显式错误源标注**（对齐 agent 核心 ToolOutput 的 `isError` + `errorMessage` 语义，src/tools/types/output.ts）：

```typescript
// types.ts TransportEvent
tool_call_terminal: {
  kind: "tool_call_terminal";
  tool_call_id: string;
  tool_name: string;
  status: string;               // "success" | "error" | ...
  raw_output?: string;
  no_progress?: boolean;
  /** 错误源标注：transport（调用层失败）/ tool（返回内容含错）/ 缺省 = 正常 */
  errorSource?: "transport" | "tool";
  errorMessage?: string;        // transport 层错误的 message（调用层失败时）
}
```

**区分规则**：
- transport 方法 throw → **调用层**（不进事件流，走命令 catch）
- `tool_call_terminal` 到达 + `errorSource: "transport"` → 调用层失败（transport 内部把异常转成 terminal 事件时标注）
- `tool_call_terminal` 到达 + `errorSource: "tool"` 或 status=error + raw_output 含错 → 返回内容错误（写踩坑/errHits）
- 消费方 ToolStateTracker 按 errorSource 分流：transport → 重试/放弃；tool → 踩坑记录 + no_progress 判定

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| 适配层：状态机 + 命令封装 + 事件透传 | 不做 no_progress/审批/escalate 判定（上移消费方） |
| 消费方：判定 + 工具状态文件管理 | 不感知 Transport 细节（经适配层事件流） |
| 工具状态文件：Agent 级分区持久化 | 不写 session（工具状态是 Agent 级记忆，不随会话存亡）；不做运行时判定 |
| e2e/brain client：per-goal/per-target 实例 | 不做 App 级单例（反模式）；不做 session 级复用 |

## Scope 归属表（service-design 原语）

| 组件 | 拥有状态 | 状态身份 | Scope | lifetime |
|------|---------|---------|-------|----------|
| OpenHandsClient（适配层） | engine.state + facts.jsonl（状态机快照 + **持久 session_id**） | 会话身份（session_id 持久跨 run；任务状态每轮重置） | **Session**（会话生命周期） | 跨 run 复用（角色级固定，cleanup/abort 才清） |
| 工具状态文件 | no_progress/errHits/踩坑 | 工具名 | **Agent**（keyed by 工具名） | 跨 session 存活（工具生命周期） |
| ToolStateTracker（消费方） | 判定中间状态 | 一次 run | **Session**（随消费方实例） | 一次 run |
| E2eClient / BrainClient | 观测/控制上下文 | goalId / target 名 | **Session**（keyed by goalId/target） | 一次 goal/target（spawn→result/cleanup） |
| 工具注册表（App） | Resolver 工厂（无状态） | 无 | **App**（全局 catalog） | 进程 |

**反模式对照（本次消除）**：
- ❌ App 级 `Map<goalId, client>` / 模块级 `let brainClient`（e2e-mcp:131）→ ✅ App 工厂 + Session 实例
- ❌ 任务状态跨 run 残留（旧 run 的 running 阻塞新 run，坑 50）→ ✅ 任务状态每轮重置（resetTaskState），会话身份（session_id）持久跨 run 复用
- ❌ 工具状态写 session（随会话销毁丢失）→ ✅ 工具自身持久化文件（Agent 级）

## 关键流程

### 小脑一次 run（会话复用，任务状态每轮重置）

```mermaid
sequenceDiagram
    participant C as 消费方（大脑）
    participant A as openhands-client（适配层）
    participant R as agent_runtime（小脑）
    participant T as 工具状态文件（{root}/.mypi/tools/<tool>/）

    C->>A: run()（复用会话——state 有 session_id 则 sessionPrompt）
    A->>R: sessionPrompt（既有会话，历史累积 + prefix cache 命中）
    R-->>A: tool_call 事件（透传）
    A-->>C: engine.* / signal.*（原样 emit，零判定）
    C->>C: ToolStateTracker 判定（no_progress/errHits/审批）
    C->>T: 写工具状态（Agent 级分区，跨 session 存活）
    R-->>A: agent_message / terminal
    A-->>C: 事件流继续透传
    C->>A: resetTaskState（任务状态归 IDLE，session_id 保留）
    Note over A,R: 会话身份不销毁——下次 run 继续复用
    Note over C,T: 工具状态已持久化到文件，不随任务轮次销毁
```

**复用失败兜底**：sessionPrompt 抛错（会话失效）→ fallback sessionNew（新建会话）；孤儿清理同旧逻辑。

## 设计原则

- **适配层薄**：只做状态机复用 + 命令封装 + 事件透传，零业务判定（OpenHands 定位）
- **业务层厚**：判定权在消费方（ToolStateTracker / E2eClient / BrainClient）
- **状态域隔离**：会话状态（Session，跨 run 复用的会话身份）≠ 工具状态（Agent 级文件）——不混写
- **Scope 原语**：App 工厂 / Session 实例 / Agent 分区，无 App 级隐式持有
- **模式复用**：工具状态文件 = 大脑 goal_memory 的既有模式（workflow/pitfalls/audits）

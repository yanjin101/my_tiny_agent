# Agent 核心接口移植设计（scope 原语解耦重构）

> 创建日期: 2026-08-08 01:55
> 场景: 把旧 mypi agent 核心接口（参考源 = MYPI_REF）整体复制到新项目 src/，按 Scope 原语（App/Workspace/Session/Agent）解耦改造，作为新项目 agent 运行的起点
> 关联 spec: `project_develop_docs/specs/agent-core-port.md`

## 目标终态

新项目 `src/` 是一个**可运行的最小 agent 核心**：Agent React Loop + 类型安全工具系统 + 会话持久化（wire.jsonl）+ 分层记忆（engram/agent 目录）+ observe-only hooks + 纯展示 TUI + 子 agent 运行时。所有状态归属按 Scope 原语判定，无"App 级隐式持有"反模式；工具不再自探测运行时上下文，状态句柄由装配层注入。

存储位置 = 项目内 `{projectRoot}/.mypi/agents/`（用户拍板）；resume = 启动自动恢复 + /resume 手动切换，workspace 匹配键 = 项目根。

## 架构

```
┌────────────────────────────────────────────────────────────┐
│ Layer 5 (装配/入口)  src/index.ts main()                     │
│   loadConfig → memory 恢复 → createTools(注入) → Agent       │
│   → AppTUI → loadHooks + createHookBridge → slash 分发       │
└────────────────────────────┬───────────────────────────────┘
                             │ 依赖方向（module-boundaries 红线）
                             ▼
┌────────────────────────────────────────────────────────────┐
│ Layer 4 (Agent 本体)                                        │
│   agent.ts (React Loop) → llm.ts / parser.ts / compaction/  │
│        │                                                    │
│        └── execute() → tools/registry.ts (ToolRegistry)     │
└────────────────────────────┬───────────────────────────────┘
                             ▼
┌────────────────────────────────────────────────────────────┐
│ Layer 3 (工具系统)  tools/                                   │
│   types/ (Tool<A,O>/ToolDyn/ToolCallContext/ToolOutput)     │
│   builtins/ (12 工具，state/memory 工具经工厂注入句柄)        │
│   helpers/ (bash-env/git-context/ignore)                    │
└────────────────────────────┬───────────────────────────────┘
                             ▼
┌────────────────────────────────────────────────────────────┐
│ Layer 2 (状态存储)  session.ts + memory/ + hooks/            │
│   SessionManager (Session: wire.jsonl + state)              │
│   AgentStore (App registry: {root}/.mypi/agents/)           │
│   EngramStore (Agent: engram.md)                            │
│   hooks/ (observe-only 订阅，仅装配层 import)                │
└────────────────────────────────────────────────────────────┘
```

```mermaid
graph TD
    Index[src/index.ts main] --> Config[config.ts]
    Index --> AgentStore[memory/AgentStore<br/>App registry]
    Index --> Session[SessionManager<br/>Session scope]
    Index --> Engram[EngramStore<br/>Agent scope]
    Index --> AgentC[Agent React Loop]
    Index --> TUI[AppTUI<br/>纯展示层]
    Index --> Hooks[hooks/ loadHooks+bridge<br/>observe-only]
    AgentC --> LLM[llm.ts]
    AgentC --> Reg[ToolRegistry]
    Reg --> SU[createStateUpdateTool<br/>注入 Session 句柄]
    Reg --> MA[createMemoryAppendTool<br/>注入 Engram+agentId]
    Reg --> Files[filesystem tools]
    Session --> Wire[(wire.jsonl<br/>含 state_update)]
    Engram --> EngramFile[(engram.md)]
    AgentStore --> AgentsDir[({root}/.mypi/agents/)]
```

## Scope 归属表（原语判定：Scope = identity + lifetime of owned state）

| 模块 | 拥有状态 | 状态身份 | Scope | lifetime |
|------|---------|---------|-------|----------|
| `AgentStore` | agents 目录注册表（meta.json） | 无（全局唯一，keyed by agentId 条目） | **App**（全局 registry） | 进程（agentsDir 由项目根派生，项目即进程边界） |
| `SessionManager` | wire.jsonl + state 元数据 | sessionId（wire 落 agent 目录） | **Session**（一次会话记录） | 会话（init→log 持续；wire 保留供重放） |
| `AgentState`（工作记忆） | wire 中 `state_update` 记录 | sessionId（派生，非独立存储） | **Session** | 会话（wire 重放恢复） |
| `EngramStore` | engram.md 记忆痕 | agentId | **Agent**（跨会话记忆） | agent 生命周期（目录即 agent） |
| `Agent`（实例） | 无持久状态（React Loop 内 run 级） | —（每 run 临时） | —（无 owned state，事件经 subscribe 外接） | run 一次 |
| `ToolRegistry` | 已注册工具表 | 无（全局唯一） | **App**（装配层创建一次） | 进程 |
| `state_update` 工具 | 无（操作注入的 Session 句柄） | — | 依赖注入（Session） | 工具实例随 registry |
| `memory_append` 工具 | 无（操作注入的 Engram+agentId） | — | 依赖注入（Agent） | 工具实例随 registry |
| `hooks/`（registry/bridge） | hook 订阅表 | 无 | **App**（装配层接线） | 进程 |
| `subagent-runtime` | 无（临时 Agent 实例，用完即弃） | — | —（per-invocation） | 调用一次 |
| `AppTUI` | 渲染状态 | 无（进程内单例） | **App** | 进程（`tui → *` 红线，零业务依赖） |

**反模式对照（本次修复）**：

- 原 `state-update.ts` / `memory-append.ts` 工具内部 `new AgentStore()` + `findResumeTarget(cwd)` 自探测当前 agent = **App 级隐式持有 + 运行时自探测**（状态归属被埋在工具实现里）→ 改为**工厂注入（getter 活引用）**：装配层构造 `createStateUpdateTool(() => session)` / `createMemoryAppendTool(engramStore, () => currentAgentId)`，工具每次 execute 求值当前句柄，符合"Multi-Scope 拆分 = App registry + per-instance"；getter 形式保证容器热切换（/resume /fork /new）后仍写当前容器。
- 原 `state-update.ts:49` 用 `process.cwd()` 而非注入 cwd = bug 隐患 → 注入的 SessionManager 自带目录，不再自行定位。

## 类型定义（先于实现）

关键类型继承原项目（参考源），改造点标注：

```typescript
// tools/types/tool.ts（不变）
interface Tool<A, O> {
  name: string;
  description: string;
  parameters: ToolSchema;
  capabilities?: ToolCapabilities;
  execute(args: A, ctx: ToolCallContext): Promise<ToolOutput<O>>;
}

// tools/types/context.ts（不变：cwd/abortSignal/traceId/source）
interface ToolCallContext {
  cwd?: string;
  abortSignal?: AbortSignal;
  traceId?: string;
  source?: string;
}

// tools/builtins/data/state-update.ts（改造：工厂注入）
interface StateUpdateArgs {
  currentTask?: string;
  progress?: string[];
  tempData?: Record<string, unknown>;
  clear?: boolean;
}
export function createStateUpdateTool(getSession: () => SessionManager): Tool<StateUpdateArgs, string>;

// tools/builtins/data/memory-append.ts（改造：工厂注入，getter 活引用）
interface MemoryAppendArgs { content: string; }
export function createMemoryAppendTool(
  engramStore: IEngramStore,
  getAgentId: () => string,
): Tool<MemoryAppendArgs, string>;

// memory/agent-store.ts（改造：项目内存储）
export function defaultAgentsDir(): string; // join(getProjectRoot() ?? process.cwd(), ".mypi", "agents")

// session.ts（不变，Session scope）
export class SessionManager {
  constructor(baseDir: string, options: { dir?: string } = {});
  init(title?: string): Promise<void>;
  log(record: WireRecord): Promise<void>;
  readWire(): Promise<WireRecord[]>;
  loadMessages(): Promise<Array<{ role: string; content: string; reasoning_content?: string }>>;
  getState(): Promise<AgentState | null>;
  getWindow(maxRounds: number): Promise<Message[]>;
}

// index.ts 装配（改造：createTools 接收注入）
function createTools(deps: {
  session: SessionManager;
  engramStore: IEngramStore;
  agentId: string;
}): ToolRegistry;
```

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| agent.ts：React Loop（LLM→解析→工具→压缩） | 不 import hooks（经 subscribe 外接）；不感知 session（事件由装配层写 wire） |
| session.ts：会话持久化（wire.jsonl + state） | 不做记忆语义（engram 在 memory/）；无 sqlite |
| memory/：agent 目录注册表 + engram | 不感知 agent loop；不写 wire（wire 归 session） |
| hooks/：observe-only 事件订阅 | 不阻断/不注入（硬约束）；仅装配层 import |
| tui/：纯展示 | 零业务 import（`tui → *` 红线） |
| tools/builtins/data：state/memory 工具 | 不自探测 agent/session（工厂注入） |
| 外设（computer-use 等） | 本次不移植；`computer-use.ts` 复制但不注册 |

## 关键流程

### resume 会话（启动自动恢复 + 手动切换）

```mermaid
sequenceDiagram
    participant User as 用户
    participant Main as main() (index.ts)
    participant Store as AgentStore
    participant Session as SessionManager
    participant Engram as EngramStore
    participant AgentC as Agent

    User->>Main: npm run dev（cwd 任意子目录）
    Main->>Main: root = getProjectRoot() ?? cwd
    Main->>Store: findResumeTarget(root)
    alt 有匹配 agent（updatedAt 最新 / isPrimary 兜底）
        Store-->>Main: agentEntry（已恢复）
        Main->>Session: new SessionManager(root, {dir: agentsDir/agentId}) + init
        Main->>Session: getWindow(maxRounds) / getState()（wire 重放）
        Main->>Engram: buildMemoryBlock(agentId)
        Main->>AgentC: systemPrompt += engram + state 注入
        Main->>User: "已自动恢复 agent X（上次活跃）"
    else 无匹配
        Main->>Store: createAgent({workspacePath: root})
        Main->>User: "已创建新 agent X"
    end
    User->>Main: /resume
    Main->>Main: switchContainer(agentId)：重建 Session + updateSystemPrompt + 重建 bridge/compat
```

### 工具状态注入（解耦核心）

```mermaid
sequenceDiagram
    participant Main as main()
    participant Session as SessionManager
    participant Engram as EngramStore
    participant Reg as ToolRegistry
    participant Tool as state/memory 工具
    participant AgentC as Agent

    Main->>Session: new SessionManager(...)（wire 落 agent 目录）
    Main->>Engram: new EngramStore(agentsDir)
    Main->>Reg: register(createStateUpdateTool(() => session))
    Main->>Reg: register(createMemoryAppendTool(engram, () => currentAgentId))
    Main->>AgentC: new Agent(config, tools)
    AgentC->>Reg: execute("state_update", args)
    Reg->>Tool: execute(args, ctx)（闭包持有 session/engram 句柄）
    Tool->>Session: log(state_update) / getState()
    Tool->>Engram: append(agentId, content)
```

## 设计原则

- **Scope 原语唯一依据**：每个持状态模块先判定归属（App/Workspace/Session/Agent），反模式（App 级 Map 存 per-session 状态、工具自探测运行时）一律修复为注入。
- **依赖方向 = 需要知道的方向**：基础层不得依赖上层——tools 不再 import session 定位逻辑（改为注入）；hooks 只被装配层 import；tui 零业务依赖。
- **单一事实源**：AgentState 不独立存储（无 sqlite），由 wire.jsonl 的 `state_update` 记录重放派生；会话完整记录在 wire。
- **最小侵入**：先忠实复制原实现，再只改解耦点（state/memory 工具、存储位置、workspace 匹配键、硬编码路径），不改已验证的 agent loop / parser / compaction 逻辑。
- **项目自包含**：存储（.mypi/agents）、hooks（.agents/skills/mypi-hooks）、profiles（src/profiles/）全部项目内，不依赖用户主目录。

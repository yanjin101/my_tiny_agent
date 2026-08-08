# mypi Agent 记忆架构（agent 主键 + engram/session/workspace 分层）

> 创建日期: 2026-08-01 02:40
> 场景: 记忆架构从"wire/session 平铺"演进为 agent 主键模型——agent 绑定 workspace/session，engram 与 session 分工，fork agent 继承

## 架构价值（设计动机）

- **上下文增长缓慢**：记忆分层（engram 概况注入 + 窗口有限 + 全量走召回）让注入上下文随 agent 年龄**亚线性增长**——对比"全量 wire 重放"的线性增长（kimi code 模式）。**注意区分**：恢复走 wire 重放是**程序内部重建状态（不占 LLM 上下文）**；注入给 LLM 的仍是有界概况（engram + 窗口 + 状态）——重放是程序行为，注入才是上下文成本
- **长任务工作更稳定**：状态（state）与最近窗口保证跨启动的任务连续性，agent 不被上下文膨胀拖垮
- **无量化指标的说明**：目前无基准测试，但"记忆分层控制上下文"是主流 agent harness（kimi code / claude code / grok 等）的核心思想共识——架构方向与业界一致；效果度量见 Roadmap「engram 效果度量」

## 记忆分层（认知科学对应，核心思想）

记忆分三层，天然符合人的记忆规律——**事件流（情景记忆）→ 结构化知识（语义记忆）→ 凝合概况（自传体记忆）**：

| 层 | 认知科学对应 | 存储 | 角色 | 消费方 |
|----|-------------|------|------|--------|
| **流水线记忆** | 情景记忆（episodic）——按时间线的经历流 | `wire.jsonl` | **事实源 + 状态恢复**：全量、append-only、逐事件；恢复 = 重放重建（对齐 kimi code "记录永远完整，状态永远可重建"） | 恢复（getState/getWindow 重放实现）、UI reducer、凝合 |
| **结构化记忆** | 语义记忆（semantic）——去情境化的结构化知识 | `session.db`（sqlite） | **记忆增强层**：搜索索引（FTS5）、结构化聚合；**不参与状态恢复**（增强查询，非必需路径） | 用户侧历史搜索、聚合查询 |
| **概况记忆** | 自传体记忆（autobiographical）——凝合的人生概括 | `engram.md` | **有界概况注入**：LLM 生成的"我做过的重要的事"，全量注入 | agent 上下文（run 级） |

**核心原则**：
- **wire 是唯一事实源**：恢复状态靠 wire 重放，不依赖 sqlite——db 损坏/缺失不影响 agent 启动（回退 wire 重放）
- **sqlite 是增强层**：可随时从 wire 重建（replay），"可丢弃"的结构化视图——对应语义记忆由情景记忆抽象而来
- **三层正交**：wire = 细节查询（无界但按需，人查）、sqlite = 结构化检索（搜索/聚合）、engram = 概况注入（有界，agent 看）

## 核心模型（本体论）

| 概念 | 本体 | 内容 | 访问时机 |
|------|------|------|---------|
| **agent** | 生命（身份） | 持久身份实体，**主键** | 跨启动存在 |
| **workspace** | 环境 | 工作目录 + skill/hook/cli 等可动态加载资产 | 按需加载（agent 决策时） |
| **session** | 工作记忆（流水线 + 结构化） | **全量历史（wire）** + 状态 + 最近消息滑动窗口——恢复靠 **wire 重放**，sqlite 只做增强查询 | resume（按 agentId，wire 重放重建） |
| **engram** | 经历记录（概况） | **全量历史的概况**——阶段性的重要记忆（凝合后的记忆痕） | **天然全量注入** |

**绑定关系**：每个 agent 绑定一个 workspace 与一个 session——agent 是主键，workspace/session 是它的绑定维度（身份唯一标识 = workspaceId + sessionId + agentId 三元组）。**注意：不是严格一一对应**——fork 允许同一 workspace 衍生多个 agent（见 fork 节）；恢复时默认选择该 workspace 的**主 agent**（首个创建，`meta.isPrimary`），其余 fork 变体通过 CLI 显式选择。

## 命名（生物学术语）

| 术语 | 代码名 | 语义 |
|------|--------|------|
| engram（记忆痕） | `engram` | **全量历史的概况**——阶段性重要记忆（凝合后）+ 最小状态感，全量注入（有界） |
| session（工作记忆） | `session`（数据库模块） | **全量历史数据** + 状态 + 滑动窗口，按 agentId 提供 |
| workspace（环境） | `workspacePath`（meta 字段） | 环境资产（skill/hook/cli），动态加载 |
| agent（生命） | `agents/{agentId}/` | 主键，目录即 agent |

> ⚠️ **engram 语义（务必记清）**：engram 是**全量历史的概况**——不是逐事件流水账，而是阶段性重要记忆的凝合（一次经历 → 一条记忆痕）。天然全量注入 = agent 看到的是"我做过的重要的事"，不是每条消息。逐事件的全量数据在 session（数据库），供状态/窗口/召回使用。
>
> **engram 有界，wire 无界**：engram 增长率 = 经历数（一次经历一条痕），不是消息数；配合遗忘机制（Roadmap）淘汰，总量有界——**注入 engram 不会撑爆上下文**。无界的是 session 全量历史（wire/events，逐事件流水账）——它**不走注入**，供用户侧历史搜索（Roadmap）按需查。两者正交：engram = 概况注入（有界），session = 细节查询（无界但按需，人查）。

## 术语约定（粒度层级，中英语义对照）

> 粒度三层模型来自研究《2026-08-01-1946-agent-record-granularity.md》（kimi code wire 实证）：三层嵌套，不是并列。中英文一起写，防止理解偏差。

| 术语 | 中文语义 | 代码名 | 层级关系 |
|------|---------|--------|---------|
| **交互级** | 一次问答：用户发一条消息，agent 处理到给出最终回答（或超限/中断）的完整过程 | `run()`（mypi）／`turn`（kimi code） | 一次 run 含多个 round |
| **迭代级** | 一轮循环：agent 循环中一次"调 LLM → 解析 → 执行工具 → 结果回填" | `round`（mypi）／`step`（kimi code） | 一次 round 含多个 record |
| **事件级** | 一条事件记录：不可再分的最小状态转移（一条消息/一次工具调用/一次用量） | `record`（WireRecord） | wire 的写入粒度 |
| **会话级** | 一次对话：从创建到结束的完整 session，跨多次交互持续累积 | `session` | 一个 session 含多次 run |

⚠️ **`turn` 一词避用**：kimi code 的 turn = 交互级（= mypi 的 run）；而 mypi 现状事件名 `turn_start/turn_end` 实际指迭代级（= round）——**同一个词两层含义，极易混淆**。本设计统一：**run = 交互级、round = 迭代级、record = 事件级**；"turn"仅出现在描述 mypi 现状代码时（事件名/span 名），语义 = round（迭代级）。代码事件名改名 `round_start/round_end` 为低优先级清理项（见研究报告第 6 节遗留）。

**各机制的粒度分工**（记忆架构上下文可控的核心）：

| 机制 | 粒度 | 为什么 |
|------|------|--------|
| wire 记录 | 事件级（最细） | 精确重放重建、窗口还原、召回检索的单一数据源 |
| 窗口 `getWindow` | 迭代级 × 15（最近 maxRounds 轮） | 恢复时给"最近一次完整工作会话"的完整消息序列 |
| engram 注入 | 交互级（run 级快照） | 恢复时一次注入"我做过的重要的事"，有界概况 |
| state 持久化 | 迭代级边界（round 边界） | 每次 LLM 调用结束 checkpoint 一次，工作记忆 |

> **记录粒度 ≠ 注入粒度**：记录永远用最细的事件级（保证重放完整），注入用粗粒度（概况/窗口/状态）——两条线解耦，这是记忆分层让上下文增长缓慢的根源。

## 存储模型

```
~/.mypi/agents/{agentId}/
├── meta.json        ← { workspacePath, parentAgentId?, inheritedEngramSource? }
├── engram.md        ← engram 记忆痕（独立存储实体，MVP 为手动写入条目）
├── wire.jsonl       ← 流水线记忆（全量事件日志，事实源，恢复靠重放）
└── session.db       ← 结构化记忆增强层（sqlite：搜索索引/聚合；不参与状态恢复）
```

- **agent 是主键**：一个 agent 一个目录，workspace 是 meta 字段，wire/session.db 是记忆存储
- **wire 是事实源**：全量事件日志（append-only）；恢复（getState/getWindow）从 wire 重放重建——sqlite 缺失时回退 wire 重放（降级链：wire → 空启动）
- **sqlite 是增强层**：结构化记忆（FTS 搜索/聚合），可从 wire 重建（replay）——"可丢弃"的派生视图
- **workspace 绑定**：`meta.workspacePath` = 物理目录；恢复 = 扫描 agents/ 匹配 `workspacePath === cwd`
- **恢复规则（fork 后多 agent）**：同一 workspace 可能匹配多个 agent（主 + fork 变体）——默认恢复**最近活跃的 agent**（`meta.updatedAt` 最新，符合 fork 意图：fork 后继续以子 agent 工作）；无活跃记录时兜底**主 agent**（`meta.isPrimary`，首个创建）；fork 变体也可通过 CLI 显式选择（`memory list` / `memory switch`）
- **记忆 4 层架构**：app / workspace / session / agent（对齐 kimi code 分层）——**user 是特殊的 workspace**（app 层 = 全局环境，所有 agent 可读）；当前只实现 workspace/session/agent 三层，app 层（含用户级记忆）暂不实现、仅概念保留（Roadmap）
- **engram 独立存储**：engram 是独立实体（文件），dream 只是它的**生成器、不是宿主**——fork 继承引用的是 engram 文件本身，父 session 更新不影响子代已继承的内容
- **fork 快照语义**：`inheritedEngramSource` 标记父 agentId；fork 时**复制父 engram 当前内容为快照**进入子代 engram（子代完全独立、前提冻结），不做活引用——活引用会随父演化导致子代输入漂移

## 语义细节

### engram（记忆痕 = 全量历史的概况）

- **全量历史的概况**：阶段性的重要记忆（凝合后的记忆痕），不是逐事件流水账
- **天然全量注入**：恢复时 agent 看到全部 engram = "我做过的重要的事"
- **注入位置**：engram 注入 **system prompt**（与系统指令同层，用户决策）——engram 是 agent 自身经历的记忆，属于 agent 身份的一部分；不适用 eve 的"记忆=不可信用户数据"立场（那针对外部用户记忆）
- **注入粒度**：**run 级**（交互级）——`agent.run()` 开始时注入一次（恢复快照：概况 + 最小状态感）；round 级刷新（迭代级）并入 Roadmap「engram 状态语义」。对照 kimi code：其 wire 是 session 级持续追加 + 恢复全量回放（线性增长，靠长上下文窗口硬扛）；mypi 注入 run 级有界概况，避免全量线性回放
- **有界增长**：一条经历 → 一条痕（增长率 = 经历数，非消息数），配合遗忘机制淘汰（Roadmap），总量有界——注入不设容量上限也安全
- **最小状态感**：engram 保留"agent 正在做什么、处于什么状态"的痕（凝合产物、对模型可见）——与 session state（工作记忆，round 级——迭代级读写）粒度不同，语义细节后续讨论
- 由 **dream 凝合机制**从 session 数据库的全量历史生成（Roadmap 第 1 项）

### session（流水线记忆 + 结构化增强）

- **职责**：工作记忆——全量历史（wire，事实源）+ 状态 + 最近消息滑动窗口；恢复靠 **wire 全量重放**重建，sqlite 增强（搜索/聚合）见 Roadmap「记忆增强」
- **接口（按 agentId）**：
  - `getState(agentId)` → 进行中状态（**wire 重放**：找到最后一条状态记录重建）
  - `getWindow(agentId)` → 最近消息滑动窗口（**wire 重放**：重建最近 maxRounds 轮）
  - `getHistory(agentId)` → 全量历史（wire 直读）
- 最近消息窗口：**滑动窗口 = 最近 `maxRounds`（15）条用户消息及其完整消息链**——轮边界 = **`user_message` 记录**（对齐 kimi `turn.prompt`：一条用户输入开启一个交互，后随模型响应与工具调用链，直到下一条 user_message）；覆盖"最近一次完整工作会话"，与 agent 循环轮次上限一致
- **窗口重建完整度**：`getWindow(agentId)` 从 wire 重放还原**最近 maxRounds 轮的完整消息序列**（user/assistant/reasoning/tool_call/tool_result 全量还原，保证模型看到完整工具调用链）——MVP 支持单 tool_call 还原，并行 tool_calls 还原见 Roadmap「并行工具轮次还原」；此细节写入实现 plan
- **恢复降级链**：wire 重放失败（文件缺失/损坏）→ 空启动（数据可用性优先，与 kimi"恢复失败不阻塞"一致）

### state（任务/意图状态，属于 session 工作记忆）

- **归属**：state 属于 session（工作记忆）——由 session 模块管理，**round 边界写入**（迭代级：每次 LLM 调用结束 checkpoint 一次，见术语约定节）；**持久化在 wire（状态记录）**，恢复时重放重建——对齐 kimi"状态记录进事件日志"（config.update/permission.set_mode 等都是 wire 记录）
- **MVP 写入机制（决策 A）**：新增 `state_update` 工具，LLM 自报任务状态（agent 知道自己在做什么）——engram 最小状态感的雏形；**state 持久化在 wire（状态记录，`type: "state_update"`）**，恢复时重放重建（对齐 kimi"状态记录进事件日志"：config.update/permission.set_mode 等都是 wire 记录）
- **对照 eve `defineState`**（eve 短期记忆唯一原语，0159 报告 §3）：`defineState<T>(name, initial)` → `SessionStateMap`（name → 序列化值，durable session snapshot 的 state 字段），会话级、"lives and dies with the session"、**模型不可见**、禁止当长期记忆。mypi 的 state 等价物 = wire 状态记录（事件流承载 snapshot，比 eve 的独立 snapshot 文件更简单）
- **内容**：当前任务、进行步骤、未完成操作、临时数据——"正在做什么"的机器可读表示
- **与 engram 状态感的区别**：state 是 session 的工作记忆（round 级——迭代级、可读写、模型不可见）；engram 保留**最小状态感**（agent 至少知道自己"正在做什么、处于什么状态"），是凝合产物、粒度更粗、**对模型可见**——engram 状态的语义细节后续讨论
- **参考 eve `defineState` 模式**（eve 语义：会话级工作记忆、模型不可见、workflow step 边界原子 checkpoint）：

```ts
// eve（packages/eve/src/public/definitions/state.ts:43）
export function defineState<T>(name: string, initial: () => T): StateHandle<T>
// StateHandle<T>: get(): T; update(fn: (current: T) => T): void
```

- eve 语义：会话级工作记忆（budget/glossary/checklist），**模型不可见**（纯代码 API），在 workflow **step 边界**原子 checkpoint
- mypi 映射：`AgentState`（typed get/update），在 **round 边界**（迭代级，每次 LLM 调用结束）持久化到 **wire（状态记录）**，恢复重放重建

```ts
interface AgentState {
  currentTask?: string;      // 当前任务描述
  progress?: string[];       // 进行步骤/待办
  tempData?: Record<string, unknown>;  // 临时数据
  updatedAt: number;
}
```

### fork agent（唯一可 fork 的层）

- **入口**：built-in CLI 命令（`memory fork`）——在 `~/.mypi/agents/` 新增一个 agent 目录（新 agentId + 复制父 engram 快照 + 独立可写）
- **继承只读 + 独立可写**：子 agent 读父 engram（继承经历），写自己的 engram（独立演化）
- 继承实现：`meta.parentAgentId` + `meta.inheritedEngramSource`（父 engram 快照来源标记）
- 注入上下文 = 父 engram 快照（只读前缀）+ 自己 engram
- **agent 管理命令**：`memory list`（列举）/ `memory switch`（切换）——fork 变体与主 agent 并存于同一 workspace，恢复默认主 agent（见存储模型恢复规则）

## 事件总线与查询面（wire.jsonl vs session.db）

| 存储 | 角色 | 消费方 |
|------|------|--------|
| `wire.jsonl`（`src/session.ts`） | **流水线记忆（事实源）**：逐事件流式追加，全量 append-only | 恢复重放（getState/getWindow）、`SessionManager.log()`、UI/trace/hook 实时消费 |
| `session.db`（sqlite） | **结构化记忆增强层**：搜索索引（FTS5）+ 结构化聚合；**不参与状态恢复** | 用户侧历史搜索（`memory search`）、聚合查询 |

- **wire 为主（source of truth）**：agent 循环每轮写 wire（流水线记忆）。**恢复（getState/getWindow）走 wire 重放**——与 kimi code 同哲学："记录永远完整（低抽象层），状态永远可重建（重放），AI 只看到高抽象层"。wire 写入内容少（逐事件一行，append-only）、不易出错；wire 本身就是降级后的记忆（sqlite 损坏时回退 wire 重放）
- **sqlite 为增强层**：结构化记忆（FTS 搜索/聚合）——可从 wire 重建（replay），wire 不可从 sqlite 重建；sqlite 缺失不影响 agent 启动
- **迁移路径**：现有 `~/.mypi/session_<uuid>/` 数据保留可读（历史回放），新会话走 `~/.mypi/agents/{agentId}/`

## 存储可插拔（隐私安全，借鉴 eve）

- **理念**（eve）：存储"刻意在框架外"——PG/KV/向量库都行，框架不绑定存储实现；记忆是应用能力，不是运行时固有（见 eve 记忆研究报告「4. 长期记忆 = 动态指令注入 + 普通工具」）
- **mypi 映射**：定义 `MemoryStorage` 接口（`SessionStore` + `EngramStore`），**默认实现 = 本地文件**（wire + engram，`~/.mypi/agents/{id}/`，数据不出本机）；sqlite 结构化增强层（搜索/聚合）按需从 wire 重建（Roadmap「记忆增强」），非恢复必需路径；可替换为外部存储（自托管/云端，按用户选择）
- **隐私安全**：mypi 是开源项目——存储可插拔意味着**用户掌控数据去向**：默认本地优先（隐私不出机器），可选自托管（控制权在用户），框架不强推任何存储方案
- **接口边界**：存储访问收敛到 `src/memory/` storage 层，不散落在 agent 循环——换存储只改 storage 层、不改运行时（对应 eve 的"换存储不换核心代码"）

## 控制与可观测性（复用现有实现）

| 控制项 | 现状 | 集成方式 |
|--------|------|---------|
| **注入 token 预算** | ✅ 已实现：`agent.ts` `maxContextTokens`（compaction.maxContextSize）+ `emitContextUsage()`（`estimateMessagesTokens` 估算全部 messages）+ compaction 阈值 + TUI ctx 显示 | engram/窗口/state 按"注入 messages"约定进入上下文后，**自然被现有 token 估算与 context_usage 覆盖**——注入器无需新预算机制，只需保证注入内容在 messages 数组内 |
| **恢复失败降级** | ✅ 已实现（wire 路径）：`session.ts readWire()` 文件缺失 → 返回 `[]` → `loadMessages()` 空消息 → 空启动 | 恢复 = wire 全量重放，失败 → 空启动（sqlite 不参与恢复，无第二降级路径） |
| **写入失败降级** | ✅ 已实现（单写）：只写 wire，无第二存储 | MVP 砍双写后无 db 写入路径（sqlite 增强层按需从 wire 重建，见 Roadmap「记忆增强」） |
| **效果度量** | ⚠️ 基建已实现（trace hook：run/tool span 落盘 `.mypi/traces/`）；engram 度量点未实现 | engram 注入 token 占比/命中条目数 → span attr → `.mypi/traces/`（见 Roadmap） |

## 可观测性（trace）定位

- **trace 不只是性能数据，还含思维链**：trace hook 记录 run/tool span（耗时/token）+ 思维链（thinking 内容）——供 **hook 分析异常消费**（如 overseer 检测漂移时结合思维链判断，不只靠工具调用计数）
- **trace 是观察记录**（对齐 kimi"状态记录 vs 观察记录"分离）：不参与状态恢复（恢复靠 wire 重放）；独立可观测，给人/审计/hook 分析
- **trace 与 wire 双写**：同一事件流两条路径——wire（内容，agent 恢复事实源）+ trace（性能 + 思维链，可观测消费）；traceId = sessionId 关联两者

## MVP 范围

1. **恢复 = wire 全量重放**（对齐 kimi "调同一个写方法" + 全量重放哲学）：重放 wire 重建三样注入物——
   - **滑动窗口**：最近 maxRounds 轮（`user_message` 起始）完整消息链
   - **摘要**：wire 中已有的 compaction 摘要（如历史压缩过）
   - **初衷**：engram 概况 + state（最小状态感）——agent 当初为什么存在、在做什么
2. **恢复入口**：启动扫描 agents/ 匹配当前 workspace → 恢复 agent（wire 重放 + engram 注入）；**不依赖 sqlite**
3. **删除 sqlite（session-db）**：删除 `src/memory/session-db.ts` 及测试——恢复完全走 wire 重放，无第二存储；sqlite 记忆增强（FTS 搜索/聚合）的设计保留在 Roadmap「记忆增强」——类似做梦机制，定时/按需从 wire 凝合结构化索引，不做实时双写
4. **engram 初版**：空 engram + `memoryAppendTool` 手动写入重要条目（继承"写入才是承诺"原则——只有显式写入的记忆才算记住，见 grok 研究）；dream 凝合落地后替换为自动概况
5. **fork agent**：built-in CLI `memory fork`——`~/.mypi/agents/` 新增 agent 目录（新 agentId + 复制父 engram 快照 + 独立可写，`parentAgentId` + `inheritedEngramSource` 标记）

## Roadmap（后续机制）

- [ ] **dream 凝合**：定时把 session 全量历史凝合成 engram 记忆痕条目（概况级）——engram 语义的正式实现
- [ ] **遗忘机制**：记忆痕淘汰/过期策略（dream 凝合后的痕按重要性/时间淘汰）
- [ ] **记忆增强（结构化索引，类似做梦机制）**：从 wire 定时凝合结构化索引（sqlite FTS5/聚合）——**不做实时双写**（MVP 砍双写）；供用户侧历史搜索（`memory search`）——**不做 agent 记忆召回**（模型运行时按需召回历史：kimi 无先例 + 需自研触发/检索/信任 + 无失败场景证据；理由与设计见 `designs/memory/history-search.md`）
- [ ] **App 层（特殊 workspace）**：全局环境（所有 agent 可读），暂不绑定用户偏好
- [ ] **用户配置读取**：agent 在允许下读取 `user/.agents/` 配置文件（当前 mypi 场景）
- [ ] **并行工具轮次还原**：session 窗口重建支持一个 assistant 消息多个 tool_calls
- [ ] **engram 效果度量**：注入 token 占比/命中条目数 → span attr → `.mypi/traces/`（复用 Span/Tracer 基建，为记忆架构效果提供唯一证据）
- [ ] **engram 状态语义**：engram 最小状态感的正式定义（agent 知道自己在做什么/处于什么状态，与 session state 的分工细化）+ 注入粒度演进（run 级快照 → round 级刷新——迭代级，每次 LLM 调用后刷新状态感）
- [ ] **agent 迁移**：`meta.workspacePath` 为绝对路径，跨机器备份/迁移会失配——需迁移工具（重写 meta 或相对路径化）

## 与现有文档的关系

- `designs/memory/architecture.md`：本文件（新架构定稿，agent 主键 + engram/session 分工）
- `designs/memory/short-term.md`：会话内记忆设计（Runtime Context/Compaction/Session Persistence）——本架构的 session 工作记忆承接其 Runtime Context/Compaction 部分
- `designs/memory/README.md`：记忆架构文档入口（导航）
- 已归档删除：`memory.md`（旧哈希隔离设计）、`memory-architecture.md`（旧三层术语，内容已承接）、`memory-injection.md`（过时的注入设计）——历史内容被本文档覆盖

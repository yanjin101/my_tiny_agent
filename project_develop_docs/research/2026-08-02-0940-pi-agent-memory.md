# pi agent 记忆机制研究报告

> 创建日期: 2026-08-02 09:40
> 场景: mypi 记忆重构（砍 sqlite、恢复走 wire 重放）的第三个参考样本——kimi code（wire-only + 重放重建）与 eve（记忆在框架外）之外的样本，验证"极简 wire"方向的正确性并提取可借鉴设计

> 来源: pi agent 源码分析（D:/learn/pi_agent）——packages/agent/src/harness/session/（session.ts / jsonl-storage.ts / jsonl-repo.ts / memory-storage.ts）、packages/agent/src/harness/types.ts（SessionTreeEntry）、packages/agent/src/harness/agent-htinduaarness.ts、packages/coding-agent/src/core/compaction/compaction.ts、packages/coding-agent/src/main.ts（会话选择流程）
> 调研日期: 2026-08-02

## 一句话总结

**纯 JSONL 事件追加 + 会话树（branch/fork）+ LLM 压缩（compaction），无数据库、无独立长期记忆模块**——每个会话一个 `.jsonl` 文件（每行一个带 `id/parentId` 的条目），每次 turn 从会话树全量重建上下文，compaction 只追加标记不删行。**没有 sqlite，没有任何结构化查询层**（全仓 grep `sqlite|database` 无相关实现）。

## 分层：各种"记忆"怎么存

### 1. 会话历史（短期，唯一核心机制）

- **存储**：`packages/agent/src/harness/session/`，`Session` 类 + 树形条目（`SessionTreeEntry`，带 `parentId` 形成树、`leaf` 条目指向当前活跃分支）
- **数据结构**：`harness/types.ts:334-420` 定义 11 种条目类型：`message` / `thinking_level_change` / `model_change` / `active_tools_change` / `compaction` / `branch_summary` / `custom` / `custom_message` / `label` / `session_info` / `leaf`
- **文件格式**：`jsonl-storage.ts` —— 头行 `{"type":"session","version":3,...}` + 每行一个条目（append-only，**从不重写/删除**）
- **运行时**：打开时整文件加载进内存（`entries[]` + `byId: Map` + `labelsById: Map` + `currentLeafId`）
- **当前分支定位**：`getPathToRoot(leafId)` 沿 `parentId` 链回溯到根
- **文件布局**：按 cwd 分目录 + 时间戳排序命名（`--<cwd编码>/<timestamp>_<sessionId>.jsonl`），默认根 `~/.pi/agent/sessions`

### 2. 跨会话恢复（resume）

- `--continue` → `continueRecent()` 找最近会话；`--session <id>` 打开指定会话；`--fork` 从现有会话复制条目生成新会话
- **resume = 打开文件全量加载 + 树重建**（详见"关键机制"节首节），无增量/摘要恢复路径——恢复成本就是读文件 + 路径回溯

### 3. 长期记忆

**没有独立长期记忆系统。** 会话文件本身跨进程持久 = 事实上的"长期记忆"载体（resume 旧会话即恢复上下文）；扩展可通过 `custom` 条目把自身状态持久化进会话文件（**不进 LLM 上下文**）。

## 关键机制

### 打开文件全量加载 + 树重建（恢复与上下文定位的基础）

**pi 的恢复不是"重放重建状态机"（对比 kimi），而是"打开文件全量加载 + 指针定位路径"**：

```
resume/continue/fork → JsonlSessionStorage 打开会话文件
  → ① 全量加载：整个 JSONL 一次读进内存
       entries[]（按行序）+ byId: Map<id, entry> + labelsById: Map + currentLeafId
  → ② 树重建：getPathToRoot(leafId) 沿 parentId 链回溯到根（jsonl-storage.ts:275-288）
       = 当前分支的完整时间线（一条路径，不是整棵树）
  → ③ 上下文组装：buildContext() 沿这条路径转 AgentMessage[]
```

- **全量加载**：打开时一次性 `entries[] + byId Map`（`jsonl-storage.ts:165-168`）——内存里已有**全部条目**，不做逐条重放（kimi 是 replay 逐条分发到 8 个子系统重建状态机）
- **树重建 = 路径回溯**：`parentId` 链是树结构，但**当前上下文只要一条路径**（leaf → 根）；多分支时切分支 = 改 `currentLeafId`
- **回退/反悔**：移动 `currentLeafId` 回旧条目 = 回到压缩前/分叉前状态（compaction 不物理删行才能支持）
- **恢复成本**：O(n) 读文件（一次）+ O(路径长度) 回溯；无状态机重放逻辑

**与 kimi 的本质差异（两种恢复范式）**：

| | pi agent | kimi code |
|---|---------|-----------|
| 恢复方式 | **全量加载 + 指针定位**：数据全进内存，树重建是选一条路径 | **逐条重放重建状态机**：wire 低抽象层 → 重放分发 → 重建 ContextMemory 等内存状态 |
| 内存态 | entries[] 全量常驻 + byId Map | 只有重建出的"当前状态"（_history 等） |
| 恢复成本 | O(n) 读 + O(路径) 回溯，无重放逻辑 | O(n) 逐条重放 + 8 子系统状态重建 |
| 分支 | 会话内 parentId 树 + leaf 切换（原生多分支） | 线性 wire + 会话级 `forked` 标记（清 goal） |

**对 mypi 的意义**：mypi 恢复走 wire 全量重放（kimi 式）。pi 证明**更简的路径可行**——wire 文件量级 KB~MB 时，可直接全量读入内存 + 按需重建窗口（读文件 + 内存扫描，不需要"逐条重放分发到子系统"的复杂状态机）。mypi 的 `getWindow` 实现可借鉴：读 wire 全量 → 内存里定位最近 N 轮，而非逐条重放重建。

### 上下文组装（每轮全量重建）

每次 turn 调 `session.buildContext()`：`message` 条目直接推入；若存在 `compaction` 条目：先插入压缩摘要消息，再只保留 `firstKeptEntryId` **之后**的条目——旧条目仍躺在文件里，只是不进上下文。**会话存储是唯一事实源，内存消息数组每轮重建**（`prepareNextTurn` 模式），这比 mypi 现在的"运行时维护消息数组"更纯粹的"重放式"。

### 全量 vs 窗口

**全量加载当前分支，无滑动窗口**。控制上下文体积的唯一手段是 compaction。token 估算：优先取最后一次 assistant 消息的真实 usage，之后用 `chars/4` 启发式。

### Compaction（核心机制）

- **触发**：`contextTokens > contextWindow - reserveTokens`（默认 reserve 16384、keepRecent 20000）
- **切割点**：从最新往回累计 keepRecentTokens，找有效切割点（**永不切 toolResult**）；允许切在 turn 中间（split turn）→ 对 turn 前缀单独生成摘要
- **摘要**：LLM 生成结构化 markdown（`## Goal / ## Progress / ## Key Decisions / ## Next Steps / ## Critical Context`）；**增量式**——传 previousSummary 用 UPDATE prompt 合并
- **写入**：`appendCompaction` 把 CompactionEntry 追加到 JSONL，**物理不删任何旧条目**；重建上下文时按 `firstKeptEntryId` 跳过。好处：可"反悔"（移动 leaf 回旧条目即回到压缩前状态）

### 状态持久化

无独立状态存储——一切状态都走会话条目流（message / custom / custom_message / label / session_info），工作进度体现在对话+工具调用序列里；进程内状态（模型、thinking level、激活工具）也各是条目，重建时取最后值。

## 与 mypi 两种方案的对比

| 维度 | pi agent | mypi wire-only 重放 | mypi wire + sqlite 双写 |
|---|---|---|---|
| 唯一事实源 | JSONL（append-only） | wire.jsonl | 两份（需一致性保障） |
| 恢复方式 | 打开文件全量加载 + 树重建 | 重放重建 | sqlite 查 + wire 补 |
| 查询面 | 无（O(n) 线性扫描 + 内存 Map） | 无 | sqlite 索引 |
| 结构化能力 | 靠条目结构本身（parentId 树、leaf、label Map、类型过滤） | 需自实现 | sqlite 提供 |

**结论：pi agent 是"wire-only"的极致版**——与 kimi code 一样**无 sqlite**（两者都是纯事件日志方案，kimi = wire + blobs，pi = 单 JSONL），但比 kimi 更彻底：无 blobs/ 第二存储（大内容直接进条目或 custom）、无复杂重放状态机（打开即整文件加载内存 + Map 查询）、把"结构化"（分支/回溯/label/扩展状态）做进 JSONL 条目格式本身。会话文件量级（KB~MB）下这是正确取舍。

## 对 mypi 记忆重构的借鉴（三个样本共识验证）

| # | pi agent 设计 | mypi 借鉴 |
|---|--------------|----------|
| 1 | **append-only + compaction 标记，不物理删行**（firstKeptEntryId） | 旧事件永远保留，压缩 = 追加标记；重建时跳过。mypi wire 已是 append-only，getWindow 的"窗口 = 摘要 + 最近轮"正是同一模式 |
| 2 | **打开文件全量加载 + 指针定位**（entries[] + byId Map + leaf 路径回溯，无重放状态机） | mypi `getWindow` 可借鉴：读 wire 全量进内存 + 按需定位最近 N 轮，而非 kimi 式"逐条重放分发到子系统"的复杂状态机 |
| 3 | **每轮从存储重建上下文**（prepareNextTurn）而非维护内存数组 | 存储唯一事实源，消除双份状态漂移——mypi 恢复走 wire 重放即此思想 |
| 4 | compaction 细节：真实 usage 优先 + chars/4 兜底、不切 toolResult、split-turn 前缀摘要、previousSummary 增量合并、结构化摘要格式 | mypi `src/compaction/` 可直接对照补全 |
| 5 | **摘要即长期记忆**：resume 旧会话时压缩摘要就是跨会话上下文 | mypi 的"窗口 + 摘要 + 初衷"恢复注入物与此同构 |
| 6 | `custom` 条目（持久化不进上下文）vs `custom_message`（进上下文）两分法 | hook/skill 状态持久化可借鉴 |
| 7 | 按 cwd 分目录 + 时间戳前缀命名 = 免索引会话列表 | mypi agent 目录按 agentId 分，同理 |

## 三个样本的共识

| 样本 | 记忆方案 | 对 mypi 的意义 |
|------|---------|---------------|
| kimi code | wire-only + 重放重建状态机 | 恢复 = 重放重建，状态记录进 wire |
| pi agent | JSONL-only + 每轮重建 + compaction 标记 | 砍 sqlite 完全可行；compaction 标记 + 摘要即记忆 |
| eve | 记忆在框架外（工具 + 动态注入）；defineState 短期状态 | 记忆是应用能力；state 进 session snapshot |

**三者一致指向：mypi 砍 sqlite、恢复走 wire 全量重放（滑动窗口 + 摘要 + 初衷）是正确的架构方向。** pi agent 额外提供了"compaction 不删行 + 摘要当记忆"的实现范式，可直接映射到 mypi 的 getWindow 设计。

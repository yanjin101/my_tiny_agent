# 用户侧历史搜索设计（FTS5）

> 创建日期: 2026-08-01 20:52
> 场景: 记忆架构 Roadmap"记忆召回（FTS）"定位调整——kimi code 源码研究（2026-08-01-2048）证明业界实践是"用户/UI 侧搜索而非 LLM 按需召回"，本设计落地为用户侧历史搜索（sqlite FTS5）

## 定位（给谁用）

**用户侧历史搜索——给用户/未来 UI 查历史。**

- ✅ 用户输入关键词 → 检索当前 agent 的 session 历史（events 表）→ 返回命中事件列表
- ❌ 不做**agent 记忆召回**（agent 运行时按需召回自身历史——"做着做着想起来"）——kimi code 无此机制，且需自研触发/检索/信任三条链路，无失败场景证据支撑
- ❌ 不做语义/向量搜索（无 embedding）——literal 匹配（FTS5 bm25），"零误报"优先

## 术语澄清（务必区分）

| 术语 | 定义 | 场景 | 本项目状态 |
|------|------|------|-----------|
| **agent 记忆召回** | agent **运行时按需召回自身记忆**的宽泛概念（对话中"做着做着想起来"），本质是按需检索注入（按查询检索 + 注入上下文） | agent 记忆（跨会话连续性） | ❌ **本设计不做**（核心概念，见"决策推理"节） |
| **RAG**（检索增强生成） | agent 记忆召回的**一种技术（子集）**——针对**外部知识库**的按需检索注入，可理解为前者的"缓存加速" | 知识库问答（法律/医疗/企业文档） | 无关——mypi 无外部知识库，不讨论 |
| **用户侧历史搜索** | **人**发起查询，检索 agent 历史，结果给人看（不进 LLM 上下文） | 人查历史 | ✅ **本设计做** |

> **核心区别一句话**：agent 记忆召回（宽泛概念，本质是按需检索注入）= **模型发起 + 结果进上下文**；用户侧历史搜索 = **人发起 + 结果给人看**。两个链路不同、结果去向不同，不要混用。RAG 只是 agent 记忆召回的一个子集（针对外部知识库），不是并列概念。

## 注入谱系与界限（原理确认）

"LLM 注入"不是做/不做的二值，而是按 **来源 × 时机 × 粒度** 的谱系。mypi 一直在做注入：

| 注入类型 | 来源 | 时机 | 粒度 | mypi 状态 |
|---------|------|------|------|----------|
| 全量回放 | 全部历史 | 恢复时 | 逐事件 | ❌ 已弃（旧 loadMessages） |
| 窗口 | 最近 N 轮 | 每次 run | 最近 15 轮 | ✅ 已做 |
| 概况（engram） | 凝合记忆痕 | run 级 | 有界概况 | ✅ 已做 |
| 状态（state） | 工作记忆 | 恢复时 | currentTask/progress | ✅ 已做 |
| **agent 记忆召回** | 运行中按查询检索 | 模型触发 | 检索片段 | ❌ **本设计不做** |

**本设计的边界**：不做的是**agent 记忆召回**（= 按需检索注入，见术语澄清节），LLM 侧维持**结构化注入**（engram/state/窗口，固定来源 + 固定时机）。用户侧搜索与 LLM 注入是**两条正交能力**：

```
用户侧搜索（本设计）：人发起 → FTS5 查历史 → 人看结果 → 不进 LLM 上下文
LLM 侧注入（保持现状）：engram/state 固定注入 + 窗口滑动——不加按需检索
```

若未来出现明确失败场景（固定注入不够，需要"做着做着想起来"），agent 记忆召回是**独立新机制**（自研触发/检索/信任边界），不在本设计范围。

## 决策推理（防走偏，写给后续 coding agent）

> 本节解释"为什么界限这样划"。**这是新概念，不在模型训练的常识里**——后续 agent 读到"不做 agent 记忆召回"时，务必先读本节再动手，避免两类走偏：①把"LLM 注入"理解成全量召回而误删 engram/state/窗口；②因为"没做 agent 记忆召回"而擅自补一个检索注入机制。

### 术语陷阱：注入不是二值

**"LLM 注入"不是一个可做可不做的开关**，而是按 **来源 × 时机 × 粒度** 的谱系。mypi 的 engram（概况注入）、state（状态注入）、窗口（滑动注入）**全都是注入**——它们已经存在且工作正常。**永远不要说"本项目不做 LLM 注入"**（这是错的——注入一直在做）；准确说法是"**不做 agent 记忆召回**"。

| 注入类型 | 粒度 | 时机 | 状态 |
|---------|------|------|------|
| engram 概况 | 有界凝合 | run 级（恢复时） | ✅ 已实现 |
| state 状态 | currentTask/progress | 恢复时 | ✅ 已实现 |
| 窗口 | 最近 15 轮 | 每次 run | ✅ 已实现 |
| agent 记忆召回 | 检索片段 | 模型运行中触发 | ❌ 不做（本节解释） |

### 为什么不做"agent 记忆召回"（即按需检索注入）

> 注意：**RAG 是 agent 记忆召回的一种技术（子集），不是并列概念**。agent 记忆召回是宽泛概念（模型按需召回自身记忆，本质是按需检索注入）；RAG 是其中针对**外部知识库**的实现（本项目无关）。下面 RAG 演进史解释"为什么传统 RAG 从流行到不必要"——**同理也适用于整个 agent 记忆召回**（检索的必要性随模型窗口/推理能力演进而消失）。

#### RAG 演进史：为什么曾流行、现在不用（与模型能力的关系）

**RAG 的起源**：检索增强生成（2019-2020）解决**短上下文模型**装不下海量知识的问题——GPT-3 时代窗口仅 4k-8k token，企业知识库（法律/医疗/文档）远超窗口，只能"碎片化 → 索引 → 按查询检索 top-K → 拼进 prompt"。

**mypi"之前"为什么考虑过 RAG**：2026-07-24 调研 grok build（研究 `2026-07-24-1444-memory-system.md`）时，grok 用 Hybrid Search（FTS5 + sqlite-vec 向量），当时建议 mypi"先做 FTS5"——受 grok 影响 + 对模型窗口假设偏小（以为历史装不进窗口）。

**现在为什么不做**（三层）：

1. **模型能力演进（核心）**：
   - **上下文窗口暴涨**：4k/8k → 100k/1M token（kimi k3 百万窗口、deepseek 长上下文）。窗口能装下"工作集"（15 轮 + engram + state + 工具描述）→ **检索的必要性消失**。kimi code 即靠百万窗口硬扛，从不检索（研究 `2026-08-01-2048`）。
   - **推理能力变强**：早期模型"基于给定信息回答"易跑偏（检索拼进 prompt 也未必用对）；现代 reasoning 模型指令遵循强——**放什么用什么，不需要"检索"这个中间步骤**。窗口即记忆。
2. **问题本质不同：agent 记忆 ≠ 知识库**：
   - 知识库 QA：用户查"某条规定"→ 检索 → 回答——查询意图明确，RAG 完美匹配
   - agent 记忆：需要的是"我上次做到哪"（state）、"我做过什么重要的事"（engram）、"最近在聊什么"（窗口）——**结构化状态连续性，不是可检索的知识**
   - RAG 解决"事实查询"，agent 记忆解决"状态恢复"——两个问题
3. **RAG 的代价在 agent 场景不划算**：
   - 碎片化：chunk 切割破坏上下文连贯（grok 的已知问题）
   - 检索质量：top-K 选错 → 模型基于错误片段回答（比没有更糟）
   - 基础设施：embedding 模型 + 向量库 + 索引维护（grok 9900 行 Rust）
   - **窗口足够时，直接放上下文 = 零检索错误 + 零碎片化 + 零基础设施**

**判断标准（跟模型能力挂钩）**：

```
窗口能否装下"工作集"（当前任务 + 最近上下文 + 概况）？
  ├─ 能 → 直接注入（engram/state/窗口），不做检索   ← mypi 现状
  └─ 不能（如未来换短窗口小模型）→ 才考虑agent 记忆召回
```

**这条判断标准是"可随模型能力演进"的**：若未来 mypi 改用短窗口模型、或工作集膨胀到窗口装不下，回到本节重新评估——届时agent 记忆召回的"触发/检索/信任"三条链路设计才有意义（参考 eve 动态指令注入模式）。

#### 三条链路风险（即使未来要做，也要先解决）

1. **触发**：模型何时发起检索？工具调用（依赖模型自觉，可能不用或滥用）vs 系统注入（需每轮判断"该不该查"）——无成熟方案
2. **检索**：查询词从哪来？相关度阈值？literal 匹配（FTS5）可能返回无关片段——检索结果质量无保证
3. **信任**：检索片段未经筛选（与凝合过的 engram 不同），直接注入会污染上下文——模型分不清"历史事实"与"当前任务"

### 判断标准（未来是否要做agent 记忆召回）

若出现此类失败场景——**"用户问 N 天前说过的一个细节，窗口没有、engram 没凝合、state 没记录"**：
1. 先评估**用户侧搜索能否解决**（人问 agent → agent 调 `memory search` 工具——注意：**只有当结果给人看、不进 LLM 上下文时**才属于"用户侧能力"；若 agent 调用后把结果回填进上下文，则落入 agent 记忆召回，需按后者重新评审）
2. 只有确认"模型需要在**无人发起的情况下主动想起历史"**，才需要设计agent 记忆召回（独立新机制：触发 + 检索 + 信任边界，参考 eve 动态指令注入模式）

> ⚠️ 界限判据（一句话）：**结果进不进 LLM 上下文**。用户侧搜索 = 人发起、结果给人看（不进上下文）；agent 记忆召回 = 模型发起、结果进上下文。任何把搜索能力接进模型上下文的改动，都属于"agent 记忆召回"，需回到本节重新评审。

## 技术选型

| 项 | 选择 | 理由 |
|----|------|------|
| 索引引擎 | **sqlite FTS5**（node:sqlite 内置，零依赖） | 与 session-db 同库，无新依赖 |
| 分词 | **trigram tokenizer** | 中文无需分词器（CJK 3-gram），英文同样适用；sqlite 内置 |
| 排序 | **bm25**（FTS5 内置） | 相关性排序，零实现 |
| 增量 | **events.seq 单调游标** | 比 kimi 的 wire 字节偏移水位线更简单（天然等价） |
| 存储 | `session.db` 内 `events_fts` 虚拟表 | 与 events 表同库，无独立文件 |

## 架构

```
~/.mypi/agents/{agentId}/session.db
├── events          ← 全量历史（单一事实，wire 派生）
├── state           ← 状态（工作记忆）
└── events_fts      ← FTS5 虚拟表（events 的可搜索投影，seq 关联）
```

- **events_fts 是 events 的派生索引**：可随时从 events 重建（DROP + 全量 INSERT），与 wire→db 的派生关系一致
- **索引写入**：`appendEvent` 同步写（events INSERT + events_fts INSERT，同一事务）——MVP 简单直接
- **搜索范围**：当前 agent（按 agentId 打开 db），不做跨 agent 搜索（MVP）

### 表设计

```sql
CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(
  content,             -- 可搜索文本（user 消息 / assistant 回答 / tool 结果）
  type UNINDEXED,      -- 事件类型（不索引，仅回显）
  seq UNINDEXED,       -- 关联 events.seq（不索引）
  tokenize = 'trigram'
);
```

## 接口

```ts
/** 历史搜索命中 */
interface HistoryHit {
  seq: number;         // events.seq（关联原记录）
  type: string;        // 事件类型
  content: string;     // 命中文本片段
  time: number;        // 原事件时间（从 events 表回查）
}

/** 用户侧历史搜索接口 */
interface IHistorySearch {
  /** 搜索当前 agent 历史，按 bm25 相关度降序 */
  search(agentId: string, query: string, limit?: number): HistoryHit[];
  /** 索引一条事件（appendEvent 双写时调用） */
  indexEvent(agentId: string, seq: number, type: string, content: string): void;
  /** 从 events 全量重建索引（索引损坏/升级时） */
  rebuild(agentId: string): void;
}
```

- **查询**：`SELECT seq, type, content, bm25(events_fts) AS rank FROM events_fts WHERE events_fts MATCH ? ORDER BY rank LIMIT ?`
- **MATCH 输入**：用户 query 按 FTS5 短语包裹（`"..."`）避免语法注入；中文 3-gram 短语匹配
- **CLI 入口**：`memory search <query>`（built-in-cli/memory 加子命令）——当前 workspace 的 agent 历史
- **命中回显**：`[seq] type @ time — content`，附 bm25 相关度

## 流程图（规范）

### 索引写入流（appendEvent 双写）

```mermaid
flowchart TD
    A["agent 循环事件<br/>（user/tool/assistant）"] --> B["appendEvent(agentId, record)"]
    B --> C["INSERT INTO events<br/>（seq = AUTOINCREMENT）"]
    C --> D["提取可搜索文本<br/>（content/result）"]
    D --> E{"文本为空?"}
    E -- "是" --> P["跳过索引（metadata/error）"]
    E -- "否" --> F["INSERT INTO events_fts<br/>（content/type/seq）"]
    F --> G["同一事务提交"]
    G --> P
```

### 查询流（memory search）

```mermaid
flowchart TD
    A["memory search &lt;query&gt;"] --> B["findResumeTarget(cwd)<br/>定位当前 agent"]
    B --> C{"agent 存在?"}
    C -- "否" --> D["错误：无 agent"]
    C -- "是" --> E["query 短语包裹（FTS5 MATCH）"]
    E --> F["SELECT ... MATCH ?<br/>ORDER BY bm25 LIMIT N"]
    F --> G{"有命中?"}
    G -- "否" --> H["无结果（提示换词/更长短语）"]
    G -- "是" --> I["回查 events 取 time"]
    I --> J["输出命中列表<br/>[seq] type @ time — content"]
    D --> K["退出码 1"]
    H --> K
    J --> L["退出码 0"]
```

## 边界与限制

| 项 | 说明 |
|----|------|
| 查询长度 | trigram 要求 ≥3 字符（中文 1-2 字查询不支持，提示用更长短语） |
| 匹配语义 | literal（词面），不做语义/向量（无 embedding 依赖） |
| 跨 agent | 不做（MVP 按当前 agent） |
| **agent 记忆召回** | **不做**（= 按需检索注入）；LLM 侧维持结构化注入（engram/state/窗口，见"注入谱系与界限"节） |
| 索引一致性 | events_fts 可从 events 全量重建（rebuild），与 wire→db 派生关系一致 |
| 索引损坏 | FTS5 表损坏 → rebuild 恢复（DROP + 全量 INSERT） |

## 验证

- `session-db` 测试扩展：索引写入 + 中文/英文查询命中 + bm25 排序 + rebuild
- `memory search` CLI 冒烟：真实会话事件可搜
- `npm run check` 全绿

## 与 Roadmap 的关系（Roadmap 原表述前提错误，已重写）

`architecture.md` Roadmap 原「记忆召回」项写的是"按需检索 session 全量历史细节（关键词/FTS），'做着做着想起来'"——**这正是被否定的 agent 记忆召回，却当成了要做的事，前提错误**。已重写为「用户侧历史搜索（FTS5）」：

- **从**：记忆召回 = 按需检索历史注入 LLM（agent 记忆召回）
- **到**：用户侧历史搜索 = FTS5 检索历史给用户查（`memory search`），不做 agent 记忆召回（模型侧维持 engram/state/窗口结构化注入）

依据：kimi code 源码研究（2026-08-01-2048，无 LLM 侧召回 + 有 UI 侧搜索）+ 本设计决策推理节（模型能力演进 / agent 记忆 ≠ 知识库 / RAG 代价）。

# 调研：Kimi Code 跨会话记忆召回 vs Grok Build Memory 系统对比
> 场景: 调研 Kimi Code 与 Grok Build 跨会话记忆系统对比

- **调研日期**: 2026-07-29
- **调研方法**: Kimi Code 官方文档爬取（https://www.kimi.com/code/docs/en/）+ 已知 Grok Build 源码分析
- **核心问题**: Kimi Code CLI 是否具备跨会话记忆召回？是否使用 KNN / RAG？与 Grok Build 差异在哪？

---

## 1. Kimi Code CLI 的会话与记忆机制

### 1.1 会话存储

Kimi Code CLI 将每次对话持久化为一个 **session**，存储在 `~/.kimi-code/sessions/<workDirKey>/<sessionId>/` 下。每个 session 目录结构如下：

```
sessions/<workDirKey>/<sessionId>/
├── state.json                    # 元数据：标题、创建/更新时间、forkedFrom
├── agents/
│   ├── main/
│   │   └── wire.jsonl            # 主 Agent 的完整通信记录（事件流）
│   └── <subagentId>/
│       └── wire.jsonl            # 子 Agent 通信记录
├── logs/kimi-code.log            # 会话级诊断日志
├── tasks/                        # 后台任务持久化
├── cron/                         # 定时任务持久化
└── upcoming-goals.json           # 目标队列（TUI only）
```

顶层 `session_index.jsonl` 维护索引，每行一个 sessionId → sessionDir → workDir 的映射。

### 1.2 会话恢复机制

- `kimi --continue`：恢复当前目录下最近的 session
- `kimi --session <id>`：恢复指定 session
- `/sessions`：TUI 中交互式浏览历史 session 并恢复
- `/fork`：基于当前 session fork 出一个新 session，两个独立

恢复时，CLI 重新加载 `wire.jsonl` 的全部事件流还原对话上下文。**这是纯线性回放，没有摘要、没有向量索引、没有语义搜索。**

### 1.3 上下文压缩（/compact）

`/compact` 命令在 token 接近窗口上限时自动（或手动）压缩对话历史，释放 token 空间。可以传 hint 提示模型保留重点：

```
/compact Keep the discussion about database migrations
```

**这是纯 LLM 驱动的摘要式压缩**——模型将历史消息压缩成摘要，再塞回上下文窗口。不涉及任何持久化、向量化或外部索引。

### 1.4 对比：是否有跨会话记忆召回？

**结论：Kimi Code CLI 没有用户可见的跨会话记忆召回功能。**

| 能力 | Kimi Code | 说明 |
|------|-----------|------|
| 会话持久化 | ✅ `wire.jsonl` 完整事件流 | 可恢复继续 |
| 跨会话搜索 | ❌ 无 `memory_search` 工具 | 只能按 session ID/目录浏览恢复 |
| 向量索引 | ❌ 无 embedding / KNN | 文档零提及 |
| 关键词索引 | ❌ 无 FTS（全文搜索） | wire.jsonl 未索引 |
| 记忆工具 | ❌ 无 `memory_get`/`memory_set` | Built-in Tools 列表中不存在 |
| 自动摘要写入 | ❌ 无 `on_session_end` 机制 | 只有 SessionEnd 的 Hook 事件 |
| RAG | ❌ 无检索增强生成 | 所有可见上下文来自当前会话的 wire.jsonl |

### 1.5 Kimi Code "记忆"的实际含义

Kimi Code 的"记忆"仅存在于以下层面：

1. **会话内上下文窗口**：大模型自身的上下文窗口（k3 模型支持 100 万 token）
2. **Session 持久化 + 恢复**：开新 terminal 后通过 `--continue` 继续上次对话
3. **/compact 压缩**：避免 token 超限，但压缩结果是易失性的（仅存在模型响应中，下次恢复仍读 wire.jsonl）
4. **Hook: SessionEnd**：提供一个 `SessionEnd` 事件，用户可编写本地脚本执行后处理，但 CLI 自身不对 session 做任何额外处理

**没有任何 built-in 的跨 session 记忆检索机制。**

---

## 2. Grok Build Memory 系统（已知分析摘要）

基于用户提供的 Grok Build 源码分析（`crates/codegen/xai-grok-memory/` 和 `xai-grok-tools/src/implementations/memory/`）：

### 2.1 架构

```
~/.grok/memory/
├── global/MEMORY.md         # 全局记忆
├── workspace/MEMORY.md      # 工作区记忆
└── sessions/*.md            # 单次会话摘要

index.sqlite                 # SQLite 索引
├── chunks 表                # 原始块数据
├── chunks_fts (FTS5)        # 关键词搜索虚拟表
└── chunks_vec (vec0)        # KNN 向量搜索虚拟表
```

### 2.2 核心流程

1. **写入**：Session 结束时 `on_session_end` 触发 → 零 LLM 调用写入元数据摘要到 Markdown → watcher 发现变化 → reindex 写入 SQLite（chunk + FTS5 + vec0）
2. **检索**：`memory_search` 工具 → `MemoryBackendImpl::search()` → Hybrid Search（FTS5 + sqlite-vec KNN）
3. **评分**：`raw_score = base_score × temporal_decay × source_weight × access_boost`
   - text_weight = 0.3，vector_weight = 0.7（偏向语义）
4. **呈现**：Top-K 相关 chunks 拼入 prompt 上下文

### 2.3 关键特性

- 显式暴露 `memory_search` tool 给 LLM
- 同时支持关键词和语义搜索（Hybrid Search）
- 时间衰减、来源权重、访问频率提升
- 零 LLM 调用写入（仅元数据，不产生模型开销）
- Session 粒度的独立文件

---

## 3. 对比分析

| 维度 | Kimi Code CLI | Grok Build |
|------|---------------|------------|
| **厂商** | Moonshot AI（月之暗面） | xAI（Elon Musk） |
| **底层代码** | TypeScript / Node.js | Rust |
| **会话持久化** | wire.jsonl 事件流 | Markdown 文件 |
| **会话索引** | session_index.jsonl（线性） | SQLite (FTS5 + vec0) |
| **跨会话搜索** | ❌ 不支持 | ✅ Hybrid Search |
| **向量搜索** | ❌ 无 | ✅ sqlite-vec KNN |
| **关键词搜索** | ❌ 无 | ✅ FTS5 |
| **记忆工具暴露** | ❌ 无 memory 系列工具 | ✅ memory_search / memory_get |
| **写入策略** | Session 结束时仅触发 Hook 事件 | on_session_end → 写摘要 → reindex |
| **写入是否调用 LLM** | N/A | ❌ 零 LLM 调用 |
| **时间衰减** | ❌ 无 | ✅ temporal_decay |
| **上下文压缩** | ✅ /compact（LLM 摘要） | ❌ N/A（依赖 memory search） |
| **Goal 系统** | ✅ /goal 单次会话自动化 | ✅ /goal 类似 |
| **基本原理** | 纯上下文窗口管理 | RAG（检索增强生成） |

### 3.1 设计哲学差异

- **Kimi Code**：依赖**大模型的长上下文窗口**（k3 100 万 token）。跨会话就是重新加载老的 wire.jsonl 事件流到上下文窗口。不做结构化记忆，不做向量搜索。方案简单直接。
- **Grok Build**：依赖**RAG 检索架构**。将记忆碎化成可搜索的 chunks，通过 Hybrid Search 把最相关的片段注入上下文。对短上下文模型更友好，但架构更复杂。

### 3.2 Session 结束时的行为差异

```
Kimi Code:
Session 结束 → Hook: SessionEnd 事件 → 用户自定义脚本（可选） → 写 wire.jsonl

Grok Build:
Session 结束 → on_session_end → 写元数据摘要到 Markdown → watcher → reindex SQLite
```

Kimi Code 在 session 结束时只会保存原始的 wire.jsonl 事件流，不产生摘要、不建立索引。用户可以通过 `[[hooks]]` 配置 `SessionEnd` 事件触发自定义脚本来做后处理，但这完全是用户侧行为，非内置功能。

---

## 4. 结论

### 4.1 Kimi Code CLI 的跨会话记忆是否使用了 KNN / RAG？

**否。Kimi Code CLI 没有使用 KNN 或 RAG。**

- 所有官方文档（sessions、tools、hooks、config files、data locations）均未提及 embedding、向量搜索、全文检索或记忆检索
- Built-in Tools 列表中不存在任何 `memory_*` 工具
- 跨会话的唯一方式是通过 `/sessions` 浏览列表并恢复，恢复即全文重新加载 wire.jsonl
- `/compact` 是 LLM 驱动的上下文压缩，压缩结果不会持久化到索引中

### 4.2 与 Grok Build 是否属于同一代码库？

**不。更正一个重要事实：Kimi Code 和 Grok Build 不属于同一代码库。**

- Kimi Code CLI：由 **Moonshot AI（月之暗面）** 开发，代码在 npm 包 `@moonshot-ai/kimi-code` 中
- Grok Build：由 **xAI**（Elon Musk 的公司）开发，代码在 Rust crates 中

两套系统完全独立，引擎层没有共享组件。Kimi Code 依赖于大模型原生能力和长上下文窗口，Grok Build 更依赖外部检索架构。

### 4.3 关键发现

**Kimi Code 的"记忆"本质上就是大模型自身的上下文窗口**——不是我们通常理解的 Agent 记忆系统。它做了 session 持久化（线性回放）和上下文压缩（LLM 摘要），但没有构建可搜索的记忆索引。如果用户需要跨 session 共享信息，目前只能手动通过 `--continue` 恢复同一 session，或通过 Hook 自行实现外部队列/数据库。

---

## 5. 对 mypi 的借鉴意义

mypi（TS Agent）如果要实现跨会话记忆，可以从 Grok Build 借鉴以下设计，并做适当简化：

### 5.1 借鉴点

| 设计 | 借鉴理由 | 简化建议 |
|------|---------|---------|
| **Hybrid Search 架构** | FTS5 + 向量搜索覆盖了精确匹配和语义相似两种场景 | mypi 可以先只做 FTS5（sqlite-vec 可后续加）。mypi 是 TS 项目，可用 `better-sqlite3` + FTS5 实现 |
| **零 LLM 调用写入** | session 结束时只写摘要元数据，不调模型，开销极小 | mypi 用 JSON 格式存摘要即可，不需要 Markdown |
| **分域存储** | global / workspace / session 三级，作用域清晰 | mypi 可以简化成两层：global（跨项目共享）+ project（项目级） |
| **时间衰减评分** | 让新近信息权重更高，符合实际使用场景 | 简单的 `score *= exp(-days / half_life)` 即可 |
| **on_session_end 自动写入** | 保证记忆的及时性和完整性 | mypi 可以在 Agent 生命周期结束时触发一次写入 |

### 5.2 可简化的部分

| Grok Build 特性 | mypi 是否需要 | 理由 |
|----------------|---------------|------|
| sqlite-vec KNN 向量搜索 | **可延迟** | 需要 embedding 模型 + 向量数据库运维，初期先做 FTS5 关键词搜索，后续再扩展 |
| source_weight / access_boost | **可简化** | 先统一为相同权重，根据实际效果再调 |
| watcher 自动 reindex | **可合并** | mypi 可以在写入时同步 reindex，不需要文件监听机制 |
| Markdown 文件作为原始存储 | **可跳过** | 直接以 SQLite 为主存储，TS 中更好管理 |

### 5.3 推荐的最小可行设计

```
mypi Memory 系统（最小版本）
┌─────────────────────────────────┐
│  Event: on_session_end          │
│  → 写 summary JSON 到 SQLite    │
│  → FTS5 索引 summary 文本       │
└────────────────┬────────────────┘
                 ↓
┌─────────────────────────────────┐
│  Tool: memory_search(query)     │
│  → SELECT FROM chunks_fts       │
│  → 按 BM25 排序                 │
│  → 返回 Top-K 片段              │
└─────────────────────────────────┘
┌─────────────────────────────────┐
│  Tool: memory_summarize()       │
│  → 返回当前 project 的所有      │
│     session 摘要列表            │
└─────────────────────────────────┘
```

### 5.4 与 Kimi Code 长上下文方案的兼容性

mypi 也可以同时保留"长上下文窗口"路线——在 session 内，用完整的 wire.jsonl（类似 Kimi Code）保留上下文；跨 session 时，用 FTS5 检索。两者互补：

- **Session 内**：完整事件流，长上下文无需检索（使用大模型的原生窗口）
- **Session 间**：FTS5 检索 + 摘要注入，解决"换 session 后丢失记忆"的问题

这比 Grok Build 的全量 RAG 方案更简洁，因为不需要 embedding 模型和向量数据库，也避免了向量 chunk 切割带来的信息碎片问题。

---

## 来源

- Kimi Code 官方文档（Sessions and Context）: https://www.kimi.com/code/docs/en/kimi-code-cli/guides/sessions.html
- Kimi Code Built-in Tools: https://www.kimi.com/code/docs/en/kimi-code-cli/reference/tools.html
- Kimi Code Hooks: https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html
- Kimi Code Data Locations: https://www.kimi.com/code/docs/en/kimi-code-cli/configuration/data-locations.html
- Kimi Code Slash Commands: https://www.kimi.com/code/docs/en/kimi-code-cli/reference/slash-commands.html
- Kimi Code Config Files: https://www.kimi.com/code/docs/en/kimi-code-cli/configuration/config-files.html
- Grok Build 记忆系统：已知源码分析（crates/codegen/xai-grok-memory/ + xai-grok-tools/src/implementations/memory/）

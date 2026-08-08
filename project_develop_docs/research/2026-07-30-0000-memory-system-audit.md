# 记忆系统架构现状调研报告
> 场景: 调研记忆系统架构现状

> 日期：2026-07-30
> 范围：`D:/learn/mypi`
> 关联文档：`project_develop_docs/designs/memory-architecture.md`

---

## 一、现有代码完整映射

### 1.1 三层架构现状总览

| 层次 | 状态 | 代码位置 | 完成度 |
|------|------|---------|--------|
| Layer 1: Runtime Context | **✅ 已完成** | `agent.ts` | 100% |
| Layer 2: Context Compaction | **⚠️ 框架完成，待完善** | `src/compaction/` | 70% |
| Layer 3: Cross-session Memory | **❌ 未实现** | — | 0% |
| Session Persistence（基础设施） | **✅ 已完成** | `session.ts` | 90% |

### 1.2 文件级映射

```
src/
├── agent.ts                    # Layer 1 Runtime Context — messages[], 压缩触发, token估算
├── config.ts                   # 配置加载 — compaction config 通道已开
├── types.ts                    # 共享类型 — Message, AgentConfig, AgentEvent
├── llm.ts                      # LLM 客户端 — compaction 直接调用
├── parser.ts                   # 输出解析 — buildToolResultMessage()
├── index.ts                    # 入口 — session/agent/tui 装配
│
├── compaction/                 # Layer 2 Context Compaction
│   ├── types.ts                #   类型: FailureKind, CompactionConfig, CompactResult, estimateTokens()
│   ├── index.ts                #   入口: shouldCompact(), compactHistory(), applyCompaction()
│   ├── prompt.ts               #   Prompt 构建: buildSummaryPrompt()
│   └── clean.ts                #   摘要清洗: cleanSummary()
│
├── session.ts                  # 会话持久化 — SessionManager, wire.jsonl, state
│
├── tools/
│   ├── registry.ts             # 工具注册表
│   ├── index.ts                # 工具集合: read/bash/edit/write/grep/find/ls/calc/search/todo
│   └── types/tool.ts           # ToolDyn 接口定义
│
└── tui/
    └── index.ts                # TUI — contextStatus 百分比显示

user_data/
├── courses/                    # 教学课件（context-compaction 课程笔记）
├── notes/                      # 个人学习笔记
├── overseer/
│   ├── corrections/            # 自监督纠正记录
│   └── .state/tool_call_count  # 工具调用计数

.mypi/
└── session_<uuid>/             # 32 个历史会话目录
    ├── state                   # JSON 元数据（createdAt, title, messageCount）
    └── wire.jsonl              # JSON Lines 对话事件日志

project_develop_docs/
└── designs/memory-architecture.md  # 设计文档
```

### 1.3 关键接口签名

| 接口/函数 | 文件:行 | 签名 |
|-----------|--------|------|
| `Agent.run()` | `agent.ts:75` | `(userInput, existingMessages?) → Promise<string>` |
| `estimateTokenCount()` | `agent.ts:14` | `(messages: Message[]) → number` |
| `shouldCompact()` | `compaction/index.ts:27` | `(messages, maxContextSize, reservedContextSize, config?) → boolean` |
| `compactHistory()` | `compaction/index.ts:49` | `(messages, llmConfig, config?) → Promise<CompactResult>` |
| `applyCompaction()` | `compaction/index.ts:148` | `(messages, result) → Message[]` |
| `buildSummaryPrompt()` | `compaction/prompt.ts:19` | `(input: SummaryPromptInput) → string` |
| `cleanSummary()` | `compaction/clean.ts:19` | `(raw, config) → { summary, degenerate }` |
| `estimateTokens()` | `compaction/types.ts:76` | `(text: string) → number` |
| `estimateMessagesTokens()` | `compaction/types.ts:90` | `(messages: Message[]) → number` |
| `SessionManager.log()` | `session.ts:63` | `(record: WireRecord) → Promise<void>` |
| `SessionManager.loadMessages()` | `session.ts:89` | `() → Promise<Message[]>` |
| `callLLM()` | `llm.ts:25` | `(config, options) → Promise<LLMResponse>` |

---

## 二、对照 design/memory-architecture.md 的缺口分析

### 2.1 Layer 1: Runtime Context — 已实现

设计文档列出 6 项特性，全部已实现：

| 特性 | 状态 | 位置 |
|------|------|------|
| ✅ 消息数组存储与流转 | ✅ | `agent.ts this.messages` |
| ✅ token 估算 | ✅ | `agent.ts:14 estimateTokenCount()` |
| ✅ 上下文使用率实时显示 | ✅ | `tui/index.ts contextStatus` |
| ✅ context_usage 事件驱动更新 | ✅ | `agent.ts:68 emitContextUsage()` |
| ✅ 会话持久化 | ✅ | `session.ts SessionManager` |
| ✅ 历史消息恢复 | ✅ | `session.ts:89 loadMessages()` + `index.ts:169` |
| ✅ context_compaction 基础设施 | ✅ | `src/compaction/` |

### 2.2 Layer 2: Context Compaction — 框架已完成，有 8 处缺口

设计文档标注为 ❌ 但实际代码已有完整框架。缺口如下：

#### 缺口 C1：token 估算算法重复且不一致

- `agent.ts:14` 的 `estimateTokenCount()` 使用 `chars/4 + messages.length*5` 的粗略算法
- `compaction/types.ts:76` 的 `estimateTokens()` 使用 CJK=1.5 / 其他=0.3 的精细算法
- 两者计算结果不一致，`shouldCompact()` 的判断可能和 `emitContextUsage()` 的显示不同步

#### 缺口 C2：Compaction 触发阈值配置不完整

- `config.toml` 的 `[loop]` 缺少 `reserved_context_size` 字段
- `AgentConfig.compaction` 类型要求 `reservedContextSize`，但 config.toml 模板未暴露
- 只有一个全局阈值参数，没有分阶段（warn → compact → critical）触发机制

#### 缺口 C3：Compaction 使用主模型，不支持专用 compression 模型

- `agent.ts:106` 调用 `compactHistory(this.messages, this.config.llm)` 直接使用主模型
- 设计文档建议可指定更便宜的模型做压缩，`CompactionConfig.model` 字段已定义但未被 `AgentConfig` 传递

#### 缺口 C4：Compaction 无测试覆盖

- `test/` 下有 `agent.test.ts`、`config.test.ts`、`parser.test.ts`、`tools.test.ts`
- 没有 `compaction.test.ts`
- `compactHistory()` 包含重试循环、退化检测、fallback 降级等多条路径，均无测试

#### 缺口 C5：Compaction 后摘要不可编辑/验证

- 压缩是自动的、不可逆的，用户看不到压缩了什么内容
- 没有 "用户确认摘要" / "用户编辑摘要" 的交互点
- 压缩错误（如摘要丢失关键信息）没有回退机制

#### 缺口 C6：Compaction 事件未暴露到 TUI

- `agent.ts:104` emit `message_stream` 通知 "[触发上下文压缩...]"
- TUI 的 `onAnswer` 处理这个事件，但 TUI 没有对 compaction 事件做专门展示
- 用户无法直观感知压缩何时发生、压缩了多少内容

#### 缺口 C7：多轮压缩的摘要叠加缺乏管理

- 多次 compaction 后，摘要消息本身也会被后续 compaction 压缩
- 当前 `applyCompaction()` 把摘要插入为 `assistant` 消息
- 摘要再压缩没有单独的 Prompt 优化（需要 "对摘要再摘要" 的专用 prompt）

#### 缺口 C8：maxRounds 硬上限仍在

- `agent.ts:86` 循环次数上限是 `this.config.maxRounds`
- Compaction 只是通知压缩，不会增加 maxRounds
- 压缩后应该能继续运行，但计数器还是走到了终点

### 2.3 Layer 3: Cross-session Memory — 完全未实现

设计文档定义的 3 项核心能力均未实现：

#### 缺口 M1：缺少 `src/memory/` 模块

核心类缺失：
- `MemoryStore`（read / append / buildMemoryBlock）
- `memoryAppendTool`（LLM 可调用的写记忆工具）
- 无任何文件级骨架

#### 缺口 M2：缺少启动时记忆注入

- `agent.ts:229` `buildSystemPrompt()` 只替换 `{tool_descriptions}`
- 没有读取 `MEMORY.md` 并注入到 system prompt 的逻辑
- 没有 `buildMemoryBlock()` 函数

#### 缺口 M3：缺少存储位置和目录结构

- 设计文档指定 `~/.mypi/memory/{project-hash}/MEMORY.md`
- 当前 `~/.mypi/` 下只有 `session_<uuid>/` 目录
- 没有 `memory/` 目录，没有项目 hash 映射

#### 缺口 M4：缺少记忆 consolidation（"dream" 机制）

- 设计文档提到 "未来可能的 dream 自动凝合"
- 没有自动去重、合并相似记忆的逻辑
- 没有记忆过期/淘汰策略

#### 缺口 M5：Overseer 未集成到记忆系统

- `user_data/overseer/corrections/` 已有纠正记录
- `user_data/overseer/.state/` 已有简单状态
- 但这是 kimi-code 的 overseer，不是 mypi 的
- 纠正记录可以作为跨会话记忆的原始素材，但没有任何桥接代码

### 2.4 Session Persistence — 功能完整，有 3 处缺口

#### 缺口 S1：无会话过期/清理机制

- `.mypi/` 下有 32 个历史会话目录，持续增长
- 无 TTL、无 LRU 淘汰、无手动清理入口
- `state` 文件记录了 `messageCount`，但未用于清理决策

#### 缺口 S2：不支持会话恢复

- `session.ts:89` `loadMessages()` 可以读取历史
- 但 `index.ts:170` 只把历史注入到 `agent.run()` 的 `existingMessages`
- 没有 "列出最近会话 → 选择恢复" 的 UX
- 没有 "会话标题搜索" 功能

#### 缺口 S3：WireRecord 类型未覆盖完整的事件集

- `WireRecord` 有 8 种类型，但缺少 `context_compaction` 事件
- 被压缩的原始消息在 wire.jsonl 中仍然保留，但压缩操作本身没有记录
- 未来回放时无法重建 "压缩前 → 压缩后" 的转换

---

## 三、每个缺口的具体实现建议

### Phase 1: 完善现有 Compaction（优先级 P0）

#### C1 — 统一 token 估算模块

- **文件**：新建 `src/token-estimator.ts`（或合并到 `src/compaction/types.ts`）
- **核心接口**：
  ```typescript
  export function estimateTokens(text: string): number;
  export function estimateMessagesTokens(messages: Message[]): number;
  ```
- **修改**：`agent.ts` 的 `estimateTokenCount()` 改为委托给统一函数
- **关键逻辑**：删除 `agent.ts:14-30` 的独立实现

#### C2 — 完善 compaction 配置通道

- **文件**：`config.toml`、`src/config.ts`、`src/types.ts`
- **修改**：
  - `config.toml [loop]` 加 `reserved_context_size = 4000`、`compaction_threshold = 0.85`
  - `config.ts LoopConfig` 加 `compactionThreshold` 字段
  - `types.ts AgentConfig.compaction` 加 `thresholdRatio`、`model` 可选字段
  - `index.ts` 传递新字段到 Agent 构造函数

#### C4 — 添加 compaction 测试

- **文件**：新建 `test/compaction.test.ts`
- **测试覆盖**：`shouldCompact()`、`compactHistory()`（正常/空/降级）、`cleanSummary()`（XML提取/退化/control token）、`applyCompaction()`、`estimateTokens()`

#### C6 — Compaction 事件 TUI 展示

- **文件**：`src/tui/index.ts`、`src/types.ts`
- **新增事件类型**：`compaction_start`、`compaction_end`（在 `AgentEvent` 中添加）
- **TUI 方法**：`onCompactionStart()` / `onCompactionEnd(count: number)`

#### C8 — Compaction 后续延轮次

- **文件**：`src/agent.ts`
- **核心逻辑**：压缩成功后给 `extraRounds` 配额，`round < maxRounds + extraRounds`

### Phase 2: 实现 Cross-session Memory（优先级 P1）

#### M1 — 创建 `src/memory/` 模块

- **文件**：新建 `src/memory/types.ts`、`src/memory/index.ts`
- **核心接口**：
  ```typescript
  // types.ts
  

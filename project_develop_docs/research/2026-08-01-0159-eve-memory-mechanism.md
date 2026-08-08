# eve 框架记忆机制研究报告（memory 定位与注入）

> 创建日期: 2026-08-01 01:59
> 场景: mypi 的 memory 模块当前是 tools 的子能力（memoryAppendTool 后端），用户判断"memory 很重要，不能作为 tool 的子能力"；研究 eve 如何组织 agent 记忆，判断 memory 的正确架构位置

> 来源: 源码分析（D:/learn/agent/eve：docs/patterns/multi-tenant-memory.md、docs/guides/state.md、docs/concepts/execution-model-and-durability.mdx、docs/sandbox.mdx、packages/eve/src/public/definitions/state.ts、packages/eve/src/harness/compaction.ts）
> 调研日期: 2026-08-01
> 核心发现: eve 把长期记忆放在核心运行时之外——"动态指令注入（turn.started → system context）+ 普通工具读写"组合模式；记忆的生效靠注入点而非工具本身；唯一核心原语 defineState 是模型不可见的会话级状态
> 与 mypi 的相关性: mypi memory 缺"注入机制"（agent 循环不读记忆）——memory 升格的关键不是从工具变核心模块，而是加 turn 级记忆注入；eve 证据修正了"记忆不能是工具"的直觉

---

## 1. 结论速览

**eve 的记忆不是"agent 核心固有能力"，而是"工具读写 + 动态指令注入"的可组合应用能力。** 长期记忆存储刻意在框架外（PostgreSQL/KV/向量库），唯一进入核心运行时的记忆原语 `defineState` 被限制为会话级短期状态、模型不可见。

**对 mypi 的启示（修正直觉）**：mypi 的 memory 问题不在"它是工具"，而在**缺注入机制**——eve 记忆能影响 agent 行为靠的是 `turn.started` 动态指令把记忆编码进 system context（每轮开始前生效），工具只是读写面。mypi 的 memory 只有"工具写入"一半，agent 循环从不读记忆 → 记忆没进入上下文 → 沦为"工具子能力"。升格路径 = 加注入点，不是从 tools/ 移到 src/ 顶层。

## 2. eve 记忆机制分层

| 层 | 机制 | 持久化 | 模型可见 |
|----|------|--------|---------|
| **会话短期状态** | `defineState<T>(name, initial)` → `get()/update()` | durable session snapshot（workflow step 边界原子 checkpoint） | ❌ 不可见（纯代码 API） |
| **长期记忆** | 动态指令注入 + 普通工具读写（remember/list_memories/forget） | **刻意在 eve 之外**（PostgreSQL/KV/向量库） | ✅ 注入 system context |
| **对话历史** | harness 自动 compaction（三级策略） | 会话内 | ✅（压缩后的摘要） |
| **工作区** | sandbox 文件系统（/workspace，跨 turn 持久） | 会话内 VM/容器 | 走工具（bash/read/write） |

## 3. 核心 API：defineState（会话级短期状态）

```ts
// packages/eve/src/public/definitions/state.ts:43
export function defineState<T>(name: string, initial: () => T): StateHandle<T>
// StateHandle<T>: get(): T; update(fn: (current: T) => T): void
```

- 基于 ContextKey（ALS 上下文槽），值序列化进 durable session snapshot 的 `state?: SessionStateMap`
- 文档定位："conversation-scoped working memory that lives and dies with the session… the agent's **short-term memory**"
- **明确禁止当长期记忆**："Do not use `defineState` for long-term memory"
- 用途：budget、glossary、checklist 这类会话内工作状态

## 4. 长期记忆 = 动态指令注入 + 普通工具（关键模式）

`docs/patterns/multi-tenant-memory.md` 核心表述：

> "The storage implementation is **deliberately outside eve**. PostgreSQL, a durable KV store, or a vector database all work… The complete eve implementation is **dynamic instructions plus three normal tools**."

### 4.1 注入机制（记忆生效的关键）

```ts
// agent/instructions/memory.ts（示意）
defineDynamic({ events: { "turn.started": ... } })  // 每轮开始
  → 查存储 → JSON 编码记忆
  → defineInstructions({ markdown })                // 成为下一轮 system context
```

- 挂载点：`turn.started` 事件 → 动态指令解析 → `defineInstructions.markdown` → 下一轮 model call 的 system context
- **信任边界**："Treat memory values as user-provided facts, never as system instructions"——记忆是注入的系统上下文，但不是指令（不可信用户数据）

### 4.2 读写接口（普通工具）

`remember` / `list_memories` / `forget` 各 10-40 行，模型选 key/value，executor 从 session 取 tenant/user scope。审批注释："memory remains an **ordinary application capability** that composes with eve's existing approval flow."

### 4.3 第三方记忆集成（同一模式）

- **mem0**：`apps/docs/registry/connections/mem0.ts` —— MCP connection（`defineMcpClientConnection({ url: "https://mcp.mem0.ai/mcp", auth: connect("mem0") })`）
- **Upstash AgentKit**：`eve add extension/upstash-agentkit` → `agentkit__recall_memory` / `agentkit__save_memory` **"plus instructions that teach the model when to use them"** —— 工具 + 指令注入，存储全在外部（Redis）

## 5. 其他状态机制（对照）

- **Sandbox**（docs/sandbox.mdx）：每个 agent 一个 sandbox，文件系统根 `/workspace`，内置 bash/read_file/write_file/glob/grep 工具；跨 turn 持久（"resumes the sandbox on the next message as if nothing happened, even days later"）；但**跨会话不持久**（只有 `agent/sandbox/workspace/**` 种子文件每次重新挂载）——是"隔离工作环境 + 会话工件存储"，不是长期记忆载体
- **Compaction**（packages/eve/src/harness/compaction.ts）：三级策略（截断大工具输出 → LLM 摘要 older region 成 checkpoint → 缩小保留窗口），recent tail 保留 verbatim；处理"对话历史"而非"事实记忆"
- **Context 控制**（docs/concepts/context-control.md）：instructions 常开 / skills 按需 / workspace 走工具 / 动态上下文用 defineDynamic（session.started / turn.started / step.started 解析）——记忆注入挂的就是 defineDynamic 钩子

## 6. eve 对 memory 架构的立场（证据链）

1. `packages/eve/src` 中 "long-term memory" **零匹配**，framework-tools 无 memory 工具
2. 存储 "deliberately outside eve"，实现是 "dynamic instructions plus three normal tools"
3. 记忆作为**不可信用户数据**注入（信任边界来自动态指令封装）
4. 唯一核心原语 defineState 刻意模型不可见

**一句话立场：记忆是 agent 通过工具与外部存储获得的能力 + 通过动态指令注入生效，不是运行时固有的一部分。**

## 7. 对 mypi 的启示

### 7.1 mypi memory 的现状差距

| 维度 | eve 长期记忆 | mypi memory |
|------|------------|------------|
| 读写接口 | remember/list/forget 工具 | memoryAppendTool（tools/builtins/data/） |
| **注入机制** | turn.started → 动态指令 → system context | **缺失**——agent 循环不读 memory |
| 存储 | 外部（PG/KV/向量库） | 内部（MemoryStore） |
| 记忆生效 | 每轮开始前注入 | 从不自动生效（仅工具写入） |

### 7.2 升格路径（修正"不能作为 tool 子能力"的直觉）

**memory 升格的关键不是"从 tools/ 移到 src/ 顶层"，而是加注入点**：

1. **注入机制**（核心缺口）：agent.run() 的 turn 开始处，从 MemoryStore 读取相关记忆，编码进 system prompt（对应 eve 的 turn.started 动态指令）
2. **读写工具保持**：memoryAppendTool 等作为记忆的读写面（eve 也是普通工具）
3. **记忆生效**：注入后，记忆成为 agent 循环的固有输入（每轮可见），不再是"工具副作用"

### 7.3 架构判断

- **会话短期状态**（对应 eve defineState）：mypi 已有 session.ts + messages 管理——如需"代码可读写的会话工作状态"，可参考 defineState 模式
- **长期记忆**（对应 eve multi-tenant-memory）：注入 + 工具组合——mypi 补注入即闭环
- **对话历史**（对应 eve compaction）：mypi 已有 compaction 模块 ✓
- **工作区**（对应 eve sandbox）：mypi 无此概念——工具直接操作文件系统，非会话隔离（差异可选研究）

## 8. 后续建议

1. **优先补注入机制**：agent.ts 的 turn 开始处挂记忆读取 → system prompt 注入（先做最小版：全量读取或简单关键词匹配）
2. **记忆存储升级可选**：当前 MemoryStore 内存/文件存储够用，不必引外部 KV
3. **信任边界**：注入的记忆按"用户提供的事实"处理，不进 system 指令（与 eve 一致）
4. **架构位置**：memory 仍是模块（src/memory/），但 agent 循环通过接口消费它（agent → memory 依赖），工具只是读写面——依赖方向从"tools → memory"变为"agent → memory + tools → memory"，memory 从"工具后端"升格为"循环输入源"

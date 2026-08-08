# 🔄 mypi Agent 工具检索机制 — Dynamic Data Flow & State Trace Report
> 场景: 调研 Agent 工具检索机制的数据流与状态追踪

> 分析日期：2026-07-23
> 分析范围：src/tools/tool-registry.ts, src/types.ts, src/parser.ts, src/agent.ts, src/llm.ts, src/index.ts
> 追踪场景：LLM 决定调用工具 → 注册中心路由 → 工具执行 → 结果回注 — 全链路的工具检索与分发机制

---

## 1. 📦 数据载体定义 (Data Payload Specification)

### 核心数据结构

```typescript
// src/types.ts:17-22 — **工具接口（契约）**
interface Tool {
  name: string;           // 工具名，注册中心 Map 的 key
  description: string;    // LLM 可见的语义描述，决定"检索"的命中率
  parameters: ToolSchema; // JSON Schema，LLM 据此生成合法参数
  execute: (args: Record<string, unknown>) => Promise<string>; // 执行入口
}

// src/types.ts:7-15 — **参数 Schema**
interface ToolSchema {
  type: string;
  properties: Record<string, { type: string; description: string; enum?: string[] }>;
  required?: string[];
}

// src/types.ts:38-44 — **LLM 返回的调用意图**
interface ToolCall {
  id: string;
  name: string;            // 工具名称（检索 key）
  arguments: string;        // JSON 字符串参数
  parseError?: string;      // 前置校验错误（新加字段）
}

// src/types.ts:46-52 — **工具执行结果**
interface ToolResult {
  toolCallId: string;
  toolName: string;
  content: string;
  isError: boolean;
}

// src/parser.ts:8-13 — **LLM 响应解析结果**
interface ParsedResult {
  content: string;          // LLM 文本回复
  thinking: string;         // 推理过程
  toolCalls: ToolCall[];    // 工具调用列表（检索入口）
  finishReason: string | null;
}
```

### 字段可变性标注

| 字段 | 类型 | 可变性 | 含义 |
|------|------|--------|------|
| `Tool.name` | `string` | 🔒 不可变（注册后不改） | 注册中心的 Map key，也是 LLM 检索的标识 |
| `Tool.description` | `string` | 🔒 不可变 | LLM 判断"用哪个工具"的依据 |
| `Tool.parameters` | `ToolSchema` | 🔒 不可变 | LLM 生成合法参数的 Schema 约束 |
| `ToolCall.name` | `string` | 🔒 不可变 | LLM 选择的工具名 |
| `ToolCall.arguments` | `string` | 🔒 不可变 | LLM 生成的 JSON 字符串 |
| `ToolCall.parseError` | `string \| undefined` | 🔒 不可变 | parser.ts 前置校验结果 |
| `ToolResult.content` | `string` | 🔒 不可变 | 工具执行后的纯文本输出 |
| `ParsedResult.toolCalls` | `ToolCall[]` | 🔒 不可变 | 解析后的调用意图列表 |

### 关键设计点

- **`Tool.execute` 签名固定**：`(args: Record<string, unknown>) => Promise<string>` — 所有工具统一输入输出格式，这是注册中心能统一调度的前提。
- **`ToolCall.parseError`**：在 parser.ts 中前置校验 JSON 有效性，不等到 agent.ts 执行时才暴露错误。

---

## 2. 🗺️ 数据流转全景拓扑 (Data Pipeline Topology)

### 2.1 工具检索机制的三段式管道

整个工具检索机制分为三个清晰的阶段：

```
   LLM 端检索                   注册中心路由                   执行与回注
  ┌──────────────────┐    ┌──────────────────────┐    ┌──────────────────┐
  │  LLM 基于描述选择   │ →  │  parseLLMResponse()   │ →  │  ToolRegistry     │
  │  工具 + 生成参数    │    │  → ToolCall[]         │    │  .execute(name)   │
  │                   │    │  → 前置 JSON 校验      │    │  → 查找 Map       │
  │  两种检索入口：      │    │  → parseError 标记    │    │  → 调用 execute() │
  │  ① function calling│    │                      │    │  → 构建 Tool Msg  │
  │  ② XML tags        │    │                      │    │  → 回注 messages  │
  └──────────────────┘    └──────────────────────┘    └──────────────────┘
```

### 2.2 处理节点清单（工具检索机制视角）

| 序号 | 节点名称 | 类型 | 所在文件:行号 | 职责 |
|------|---------|------|-------------|------|
| **注册阶段** | | | | |
| 1 | `createTools()` | Source | `src/index.ts:13` | 实例化所有 Tool，注册到 Registry |
| 2 | `ToolRegistry.register()` | Handler | `src/tools/tool-registry.ts:6` | 将 Tool 存入 `Map<string, Tool>` |
| 3 | `ToolRegistry.getOpenAITools()` | Transformer | `src/tools/tool-registry.ts:19` | Tool[] → OpenAI function calling 格式 |
| 4 | `ToolRegistry.getToolDescriptions()` | Transformer | `src/tools/tool-registry.ts:31` | Tool[] → XML 文本描述（注入 system prompt） |
| **检索阶段** | | | | |
| 5 | `Agent.run()` (Step A) | Handler | `src/agent.ts:68` | 调 `callLLM()`，传 tools 和 system prompt |
| 6 | `callLLM()` | Dispatcher | `src/llm.ts:25` | 序列化 messages + tools，POST DeepSeek API |
| 7 | `LLM` (DeepSeek) | Handler | (外部 API) | 基于描述和 Schema **选择工具 + 生成参数** |
| **解析阶段** | | | | |
| 8 | `parseLLMResponse()` | Filter | `src/parser.ts:22` | 双模式解析（原生 FC → XML fallback） |
| 9 | (校验 JSON) | Filter | `src/parser.ts:30-43` | 前置校验 arguments JSON 有效性 |
| **分发阶段** | | | | |
| 10 | `ToolRegistry.execute()` | Dispatcher | `src/tools/tool-registry.ts:40` | **Map.get(name) → 路由到具体工具** |
| 11 | `各个 tool.execute()` | Handler | 各 tool 文件 | 实际执行逻辑 |
| 12 | `buildToolResultMessage()` | Transformer | `src/parser.ts:86` | string → Tool Message（回注 messages） |
| **后处理阶段** | | | | |
| 13 | `Agent.run()` (Step C) | Handler | `src/agent.ts:95-137` | 遍历 toolCalls，跳过 parseError 的调用 |
| 14 | `session.log()` | Sink | `src/index.ts:110-116` | 写 wire.jsonl 持久化 |
| 15 | `tui.onToolStart/End()` | Sink | `src/index.ts:111-118` | 终端展示工具执行过程 |

### 2.3 流转全景图（工具检索机制视角）

```mermaid
sequenceDiagram
    participant Code as src/index.ts:13 (createTools)
    participant Reg as src/tools/tool-registry.ts (ToolRegistry)
    participant Agent as src/agent.ts:44 (Agent.run)
    participant LLM as src/llm.ts:25 (callLLM)
    participant DeepSeek as DeepSeek API
    participant Parser as src/parser.ts:22 (parseLLMResponse)
    participant Registry as src/tools/tool-registry.ts:40 (execute)
    participant ToolImpl as 具体 Tool 文件

    Note over Code,Reg: === 注册阶段 ===
    Code->>Reg: register(calculatorTool)
    Code->>Reg: register(searchTool)
    Code->>Reg: register(bashTool)
    Code->>Reg: register(...) x7

    Note over Agent,DeepSeek: === 检索阶段 ===
    Agent->>Reg: getOpenAITools()
    Reg-->>Agent: [{type:"function", function:{name,desc,params}}]
    Agent->>Reg: getToolDescriptions()
    Reg-->>Agent: "- search: 搜索互联网（详细描述省略）"
    Agent->>LLM: callLLM(messages, tools)
    LLM->>DeepSeek: POST /chat/completions
    Note over DeepSeek: LLM 从 tools[] 中检索<br/>匹配 name → content
    DeepSeek-->>LLM: SSE stream (tool_calls)

    Note over Parser,ToolImpl: === 分发阶段 ===
    LLM-->>Agent: LLMResponse { tool_calls }
    Agent->>Parser: parseLLMResponse()
    Parser->>Parser: 校验 JSON 有效性
    Parser-->>Agent: ParsedResult { toolCalls: [{name,args,parseError?}] }
    Agent->>Registry: execute("search", { query:"..." })
    Registry->>Registry: Map.get("search") → searchTool
    Registry->>ToolImpl: searchTool.execute({ query })
    ToolImpl-->>Registry: "🌐 搜索结果:..."
    Registry-->>Agent: result string

    Note over Agent,Agent: === 回注阶段 ===
    Agent->>Parser: buildToolResultMessage(tc.id, "search", result)
    Parser-->>Agent: Message{ role:"tool", content, tool_call_id }
    Agent->>Agent: messages.push(toolResultMsg)
    Agent->>Agent: continue → 下一轮 LLM（带 tool result）
```

---

## 3. 🚦 状态机跃迁矩阵 (State Transition Matrix)

### 3.1 工具检索机制的状态空间

| 状态 | 含义 | 对应代码位置 |
|------|------|-------------|
| `TOOLS_REGISTERED` | 所有工具已注册到 Registry | `index.ts:13-25` |
| `TOOLS_EXPOSED` | 工具已转换为两种格式暴露给 LLM | `agent.ts:68` + `agent.ts:165` |
| `LLM_CHOOSING` | LLM 正在基于描述检索并选择工具 | `llm.ts:52-55` (tools 参数传到 API) |
| `RESPONSE_PARSED` | LLM 响应已解析，toolCalls 已提取 | `parser.ts:22-83` |
| `CALL_VALIDATED` | ToolCall 的 JSON 参数已前置校验 | `parser.ts:30-43` |
| `TOOL_DISPATCHED` | Registry 已路由到具体工具 | `tool-registry.ts:40-44` |
| `TOOL_RESULT_LOGGED` | 工具执行结果已回注到 messages | `agent.ts:129-136` |

### 3.2 跃迁矩阵

| 处理节点 | 触发事件 | 原始状态 | 目标状态 | 副作用 |
|---------|---------|---------|---------|--------|
| `createTools()` | 应用启动 | `(无)` | `TOOLS_REGISTERED` | 10 个 Tool 实例存入 Map |
| `agent.run()` | 用户输入 | `TOOLS_REGISTERED` | `TOOLS_EXPOSED` | 注入 system prompt 含 tool 描述 |
| `callLLM()` | 开始 LLM 调用 | `TOOLS_EXPOSED` | `LLM_CHOOSING` | POST 请求含 tools 参数 |
| `parseLLMResponse()` | 收到 LLM 响应 | `LLM_CHOOSING` | `RESPONSE_PARSED` | 提取 toolCalls 数组 |
| JSON.parse 校验 | 遍历 toolCalls | `RESPONSE_PARSED` | `CALL_VALIDATED` | 标记 parseError（如有） |
| `tools.execute()` | 开始执行 | `CALL_VALIDATED` | `TOOL_DISPATCHED` | emit tool_execution_start |
| 工具返回结果 | execute() 完成 | `TOOL_DISPATCHED` | `TOOL_RESULT_LOGGED` | emit tool_execution_end |
| `continue` | 有更多 tool call | `TOOL_RESULT_LOGGED` | `LLM_CHOOSING` | 下一轮 LLM 循环 |
| `continue` | 无 tool call | `TOOL_RESULT_LOGGED` | `(结束)` | 返回最终回答 |

---

## 4. ⚡ 变异热点与突变分析 (Mutation & Lifecycle Hotspots)

### 4.1 变异点标注

| 序号 | 位置 | 操作类型 | 修改字段 | 严重等级 | 说明 |
|------|------|---------|---------|---------|------|
| 1 | `llm.ts:120-134` | ✏️ Write | `toolCalls[idx].function.arguments` | 🟡 Warm | 流式 SSE 逐 chunk 拼接 arguments，可能不完整 |
| 2 | `llm.ts:148-156` | 📋 Copy | `toolCalls` (filter + validate) | 🟢 Cold | 流式结束后清理稀疏数组和残缺 JSON |
| 3 | `parser.ts:30-43` | ✏️ Write | `ToolCall.parseError` | 🟢 Cold | 前置 JSON 校验，有错即标记 |
| 4 | `agent.ts:112-124` | ✏️ Write | `argsObj` | 🟢 Cold | JSON.parse 已有前置校验，不再静默降级 |
| 5 | `tool-registry.ts:40-44` | 📋 Copy | `ToolRegistry.execute()` 返回 | 🟢 Cold | 纯 Map 查找 + 调用，无副作用 |

### 4.2 隐式拷贝分析

| 位置 | 拷贝原因 | 触发频率 | 影响评估 |
|------|---------|---------|---------|
| `tool-registry.ts:19-28` | Tool[] → OpenAI tools[] 格式转换 | 每次 agent.run() | 🟢 安全，线性转换 |
| `tool-registry.ts:31-38` | Tool[] → 文本描述 | 每次 agent.run() | 🟢 安全，小字符串拼接 |
| `agent.ts:85-93` | 从 `parsed.toolCalls` 构造 `message.tool_calls` | 有工具调用的每轮 | 🟢 安全，纯内存结构转换 |
| `agent.ts:129-136` | `buildToolResultMessage()` 构建 Tool Message | 每次工具执行 | 🟢 安全，纯字符串封装 |

### 4.3 生命周期终点

| 数据载体 | 释放位置 | 释放方式 | 风险 |
|---------|---------|---------|------|
| `ToolRegistry` (单例) | 进程退出 | GC | ✅ 安全 |
| `ToolCall[]` | `agent.ts:95-137` 循环结束后 | GC | ✅ 安全 |
| `ToolResult[]` | `agent.ts:81` → push 到局部数组 → 本轮结束后释放 | GC | ✅ 安全 |
| `LLMResponse` | `agent.ts:68` parseLLMResponse 后不再引用 | GC | ✅ 安全 |
| `Message[]` (messages) | `agent.ts:45` 每轮 run() 重建 | GC | ✅ 安全 |

### 4.4 并发隐患

| 位置 | 风险描述 | 严重等级 | 建议 |
|------|---------|---------|------|
| `ToolRegistry` | 单线程 JS，Map 操作同步 | 🟢 无风险 | — |
| `agent.ts` | 单次 run() 串行，不并发 | 🟢 无风险 | — |
| `llm.ts:120-134` | 流式拼接只发生在一轮 SSE 内，无竞争 | 🟢 无风险 | — |

---

## 5. 📊 工具检索机制架构总结

### 5.1 架构健康度评估

mypi Agent 的工具检索机制采用**"集中注册 + 双通道描述 + 统一分发"**架构：

| 维度 | 评分 | 说明 |
|------|------|------|
| **可扩展性** | ★★★★★ | 新增工具只需写一个 `Tool` 接口文件 + 在 `createTools()` 中注册一行 |
| **可测试性** | ★★★★☆ | Tool 接口统一，可 mock execute() 测试 dispatch 逻辑；但 parser 的 XML fallback 路径测试覆盖不足 |
| **容错性** | ★★★★☆ | parseError 前置校验机制完善；XML fallback 兜底；LLM 流式拼接残缺 JSON 有 sanitize |
| **可观测性** | ★★★★★ | AgentEvent 事件订阅体系覆盖了工具调用的全生命周期（start/end/error） |
| **性能** | ★★★★★ | 纯内存 Map 查找，O(1) 路由开销可忽略 |

### 5.2 改进方向

1. **工具描述自动优化**：当前 `getToolDescriptions()` 直接 JSON.stringify parameters，对 LLM 不够友好。可改为自然语言模板，提升 LLM 检索工具的准确率。
2. **XML fallback 路径加固**：XML 解析模式下 `<tool_call>` 内部 JSON 解析失败只静默跳过，可考虑增加重试/纠错机制。
3. **tool_choice 控制**：当前固定 `tool_choice: "auto"`，在某些场景（如仅需聊天）设为 `"none"` 可减少不必要的工具调用。

# 🔄 Agent 核心 React Loop Dynamic Data Flow & State Trace Report

> 分析日期：2026-08-09
> 分析范围：`src/agent.ts` / `src/llm.ts` / `src/parser.ts` / `src/tools/registry.ts` / `src/compaction/`
> 追踪场景：一次 `Agent.run(userInput)` 从用户输入到最终回答的完整调用链

---

## 1. 📦 数据载体定义 (Data Payload Specification)

```typescript
// src/agent.ts（核心载体）
interface Message {            // 会话消息（this.messages 数组，循环中增长）
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  reasoning_content?: string;  // 推理内容（assistant）
  tool_calls?: unknown[];      // assistant 工具调用声明
}

// src/parser.ts
interface ParsedResponse {     // LLM 响应解析结果
  content: string;             // 文本回复
  toolCalls: Array<{ id: string; name: string; arguments: string; parseError?: string }>;
}

// src/tools/registry.ts
interface ToolResult {         // 工具执行结果
  data: unknown;               // 通常为字符串
  isError: boolean;
}
```

### 字段说明

| 字段名 | 类型 | 可变性 | 含义 |
|--------|------|--------|------|
| `Message[]`（this.messages） | 数组 | ✏️ 可变 | 每轮 push：user → assistant（tool_calls）→ tool（结果） |
| `ParsedResponse.toolCalls` | 数组 | 🔒 不可变 | LLM 响应的工具调用声明（含 parseError 标注） |
| `ToolResult.data` | unknown | 🔒 不可变 | 工具返回，进 messages 前 `String()` 化 |

---

## 2. 🗺️ 数据流转全景拓扑 (Data Pipeline Topology)

### 处理节点清单

| 序号 | 节点名称 | 类型 | 所在文件 | 职责 |
|------|---------|------|---------|------|
| 1 | `Agent.run(userInput)` | Source | `agent.ts:61` | 主循环入口（maxRounds） |
| 2 | `buildSystemPrompt()` | Transformer | `agent.ts:217` | 注入工具描述到 system prompt |
| 3 | `shouldCompact()` | Filter | `agent.ts:89` | 上下文压缩阈值检查 |
| 4 | `compactHistory()` | Transformer | `agent.ts:92` | Full-Replace 压缩（compaction 模块） |
| 5 | `callLLM()` | Handler | `llm.ts:25` | 流式 SSE 调用，onToken 回调 |
| 6 | `parseLLMResponse()` | Transformer | `agent.ts:133` | 解析 content + tool_calls |
| 7 | `ToolRegistry.execute()` | Handler | `registry.ts:41` | 工具分发执行 |
| 8 | `buildToolResultMessage()` | Transformer | `agent.ts:181` | 工具结果 → tool 消息 |
| 9 | `emit()` | Sink | `agent.ts:47` | 事件广播（observe-only） |

### 流转全景图

```mermaid
sequenceDiagram
    participant U as 用户
    participant R as Agent.run()<br/>agent.ts:61
    participant C as compact 检查/压缩<br/>agent.ts:89-92
    participant L as callLLM()<br/>llm.ts:25
    participant P as parseLLMResponse()<br/>agent.ts:133
    participant T as ToolRegistry.execute()<br/>registry.ts:41

    U->>R: userInput
    R->>R: buildSystemPrompt() :217
    R->>C: messages[] 检查
    C-->>R: 压缩后 messages[]
    R->>L: {messages, tools, onToken}
    L-->>R: response + 流式 token
    R->>P: response
    P-->>R: {toolCalls[], content}
    R->>T: execute(name, argsObj) :178
    T-->>R: ToolResult
    R->>R: buildToolResultMessage() :181
    R->>R: 下一轮（有 toolCalls）或返回（无）
```

---

## 3. 🚦 状态机跃迁矩阵 (State Transition Matrix)

**本模块无显式状态机**——React Loop 是轮次循环（`round < maxRounds`），状态体现在**事件流**：

| 事件 | 触发点 | 含义 |
|------|--------|------|
| `agent_start` | run 开头 | 一次 agent 执行开始 |
| `turn_start` | 每轮开头 | 一轮迭代开始 |
| `message_stream` | onToken | LLM 流式输出 |
| `tool_execution_start/end` | 工具执行前后 | 工具生命周期 |
| `turn_end` | 轮结束 | 一轮完成（含 toolResults） |
| `agent_end` | run 结束 | 返回最终答案 |
| `error` | 中断/LLM 失败/超轮次 | 异常终止 |

---

## 4. ⚡ 变异热点与突变分析 (Mutation & Lifecycle Hotspots)

### 变异点标注

| 序号 | 位置 | 操作类型 | 修改字段 | 严重等级 | 说明 |
|------|------|---------|---------|---------|------|
| 1 | `agent.ts:82,140-149,181` | ✏️ Write | `this.messages` push | 🟡 Warm | 每轮增长，compaction 是唯一收敛 |
| 2 | `agent.ts:94` | ✏️ Write | `this.messages` 替换 | 🟢 Cold | 压缩后整体替换（低频） |
| 3 | `agent.ts:116-119` | ✏️ Write | `streamedContent` 累积 | 🟢 Cold | 流式 token 拼接 |

### 生命周期终点

| 数据载体 | 释放位置 | 释放方式 | 风险 |
|---------|---------|---------|------|
| `this.messages` | run 返回后 | GC（agent 实例销毁） | ✅ 安全 |
| `streamedContent` | 每轮结束 | GC | ✅ 安全 |

### 并发隐患

| 位置 | 风险描述 | 严重等级 | 建议 |
|------|---------|---------|------|
| `emit()` 监听器 | 多订阅者同步调用（hooks），异常需隔离 | 🟢 Cold | 单线程事件循环，无竞态；hook 异常已隔离（events 层） |

---

## 📊 总结与建议

### 数据流健康度评估

链路清晰单向（输入 → 压缩 → LLM → 解析 → 工具 → 事件），无环；变异点集中在 `this.messages`（React Loop 本质，compaction 收敛）。

### 优化建议

1. `compactHistory` 是唯一上下文收敛手段——若消息增长快，检查 `maxContextSize/reservedContextSize` 阈值配置
2. `streamedContent` 与 `parsed.content` 双份累积，可考虑统一

### 关注点

- 超轮次（maxRounds）终止是硬上限，长任务需注意
- 事件流 observe-only，hook 异常已隔离（不中断主流程）

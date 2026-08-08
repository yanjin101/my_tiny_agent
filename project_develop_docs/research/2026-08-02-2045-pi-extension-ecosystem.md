# pi agent 扩展生态研究报告——实现扩展接口的工具

> 创建日期: 2026-08-02 20:45
> 场景: 用户问"GitHub 有没有实现 pi 扩展接口的工具"——确认 pi 的扩展生态成熟度，重点找"订阅事件 + 结构化记录 + 决策链路追踪 + 可视化"的现成实现

> 来源: npm registry API（搜索 `pi-coding-agent` 依赖，20+ 匹配）、D:/learn/agent/langsmith-pi-extension（LangChain 官方扩展，本地 clone 源码分析）、pi 官方 examples（packages/coding-agent/examples/extensions/，60+ 示例）
> 调研日期: 2026-08-02

## 一句话总结

**pi 的扩展生态已成熟：npm 上有 20+ 个实现 pi 扩展接口的第三方包，其中 LangChain 官方 `langsmith-pi-extension` 用 12 个事件订阅把 pi 的每次调用追踪到 LangSmith 云端可视化——这正是"订阅 loop 事件 + 结构化记录 + 决策链路 + 可视化"的完整现成实现。**

## 1. 生态概览（npm 搜索 `pi-coding-agent`，20+ 匹配）

| 类别 | 包 | 说明 |
|------|-----|------|
| **可观测性/追踪** | `@langchain/langsmith-pi-extension` | LangChain 官方：trace 到 LangSmith 云端（决策链路可视化） |
| | `@raindrop-ai/pi-agent` | Raindrop 自动 tracing（subscriber 或扩展两种接入） |
| | `pine-of-glass` | pi 可观测性扩展 |
| **记忆** | `@remnic/plugin-pi` | Remnic 记忆扩展（github.com/joshuaswarren/remnic） |
| **权限/安全** | `@gotgenes/pi-permission-system` | 权限强制扩展 |
| | `pi-mcp-adapter` | MCP 适配器 |
| **Provider** | `@agentuity/pi`、`pi-lmstudio`、`@caupulican/pi-adaptative` | 自定义 provider |
| **UI/集成** | `@agegr/pi-web`（Web UI）、`pi-acp`（ACP）、`@ai-sdk/harness-pi`（AI SDK）、`pi-powerline-footer`（状态栏） | 各种集成 |
| **工具集** | `mitsupi`（命令/skills/扩展/主题集合）、`@pasko70/pibo`（TS 封装） | 个人套件 |

**pi 官方自带 60+ 扩展示例**（examples/extensions/）：auto-commit-on-exit、git-checkpoint、permission-gate、confirm-destructive、custom-compaction、summarize、todo、snake 游戏等——覆盖事件订阅、工具注册、UI 组件、会话持久化全能力。

## 2. 深挖：langsmith-pi-extension（官方，最完整的决策链路追踪实现）

**定位**：把 Pi Coding Agent 的调用追踪到 LangSmith——观测 turns、调试工具调用、跟踪 token 用量、检查单次 LLM 调用（README）。

**订阅的事件**（src/index.ts:386-584，12 个 `pi.on`）：

| 事件 | 用途（LangSmith run 映射） |
|------|---------------------------|
| `session_start` | 建 root run（会话级 trace） |
| `before_agent_start` | agent run 开始 |
| `turn_start` | turn run 开始（观测每轮） |
| `before_provider_request` | **LLM 调用 run**（拿 model/参数/输入） |
| `message_end` | 消息完成（记录输出） |
| `tool_execution_start` / `update` / `end` | **工具调用 run**（参数 → 结果/错误） |
| `turn_end` | turn run 结束（汇总） |
| `agent_end` | agent run 结束 |
| `session_shutdown` | flush + 关闭 |

**实现要点**：
- 每个事件处理器用 `ctx` 维护 run 栈（`startSpan`/`endSpan` 语义，嵌套成树）——**决策链路树 = 会话 → agent → turn → LLM/tool 的嵌套 run**
- `tool_execution_end` 记录 `{result, isError, tokenUsage}`——工具决策的完整结果
- `before_provider_request` 捕获模型/输入（token 用量的唯一来源）
- 配置：环境变量/JSON 合并（`~/.pi/langsmith.json` → cwd `.pi/langsmith.json` → env）

**这正是"订阅 loop 事件 + 结构化记录 + 决策链路 + 可视化"的完整开源实现**——LangChain 用它把 pi 的每次决策（LLM 调用、工具调用、轮次）变成 LangSmith 里的可回放 run 树。

## 3. 对 mypi 的意义

### 3.1 mypi 的 hook + trace 已覆盖 langsmith 订阅的大部分事件

| langsmith 订阅 | mypi AgentEvent | mypi trace 记录 |
|---------------|----------------|----------------|
| session_start/shutdown | —（mypi 无 session 事件） | — |
| before_agent_start / agent_end | `agent_start`/`agent_end` | ✅ |
| turn_start / turn_end | `turn_start`/`turn_end` | ✅ run span |
| before_provider_request | —（mypi 无 LLM 调用前事件） | ❌（design 定案：llm span 不产生） |
| message_end | `message_stream`/`stream_end` | ❌（思维链在 wire） |
| tool_execution_start/update/end | `tool_execution_start`/`tool_execution_end` | ✅ tool span |

**mypi 的差距**：无 session 生命周期事件、无 LLM 调用前事件（token 用量拿不到精确值）、无 message_end——但这些都是**本地自包含可观测**的有意取舍（llm span 不产生是 v3 定案）。

### 3.2 两种可观测模式

| | mypi（本地自包含） | langsmith（云端 SaaS） |
|---|------------------|----------------------|
| 存储 | `.mypi/traces/` JSONL（本地） | LangSmith 云端 |
| 可视化 | `mypi-trace ls/show`（文本树） | LangSmith Web UI（run 树 + token 面板） |
| 定位 | 隐私优先（数据不出本机） | 团队协作/深度分析 |
| 成本 | 零依赖 | API key + 外部服务 |

**结论**：mypi 的"hook 订阅 + trace 本地落盘 + CLI 回放"是**本地优先的可观测**；langsmith-pi-extension 是**云端可观测**。若 mypi 未来要云端追踪，可直接借鉴 langsmith 的扩展模式（订阅 AgentEvent → 上报外部平台）——mypi 的 hook 系统已是这个架构（hook = 订阅者，可加"云端上报 hook"）。

### 3.3 生态证明

**pi 扩展生态证明"订阅 loop 事件做可观测"是成熟模式**——有 LangChain 官方、Raindrop、LangSmith 等大厂工具实现，不是概念验证。mypi 的 hook + trace 与这个模式同构（AgentEvent = 事件源，hook = 订阅者，trace = 记录），方向正确。

## 4. 结论（回答用户问题）

**有，而且生态成熟**：
- **决策链路/可观测性**：`@langchain/langsmith-pi-extension`（官方开源，12 事件订阅 → LangSmith 可视化）、`@raindrop-ai/pi-agent`（自动 tracing）、`pine-of-glass`（可观测扩展）
- **记忆**：`@remnic/plugin-pi`
- **权限/集成/UI**：15+ 个其他扩展

这些工具证明 pi 的扩展接口（`pi.on` 订阅事件）是**可被第三方实现**的稳定契约。mypi 的 hook 系统（AgentEvent 订阅 + trace 落盘）与同一模式同构，方向正确；若未来要云端可观测，langsmith-pi-extension 的订阅事件集与 run 树映射是直接可借鉴的蓝本。

## 5. langsmith 扩展深挖：可借鉴设计（数据流见 coderead/langsmith-pi-extension/dataflow.md）

### 5.1 RunTree 嵌套模型（核心借鉴）

LangSmith 的决策链路 = **嵌套 RunTree**（langsmith SDK），序列化后：

```json
{
  "id": "...", "name": "Pi agent run", "run_type": "chain",
  "inputs": { "prompt": "...", "imageCount": 0 },
  "outputs": { "messages": [...] },
  "metadata": { "threadId": "...", "cwd": "...", "turnNumber": 1, "ls_provider": "...", "ls_model_name": "..." },
  "child_runs": [
    { "name": "Pi turn 1", "run_type": "chain", "inputs": {...}, "child_runs": [
      { "name": "deepseek", "run_type": "llm", "inputs": { "messages": [...] } },
      { "name": "bash", "run_type": "tool", "inputs": { "toolCallId": "...", "args": {...} },
        "outputs": { "output": "..." } }
    ]}
  ]
}
```

**关键设计（mypi 借鉴）**：
1. **嵌套树（child_runs）不是扁平 parentSpanId**——序列化即嵌套，agent/程序解析零成本（无需自己连线）
2. **run_type 三层分类**：chain（编排：agent/turn）/ llm（模型调用）/ tool（工具）——决策链路可视化的骨架
3. **inputs/outputs 完整载荷**：决策输入（prompt/args）→ 输出（结果/error）——**"输入什么、输出什么"完整可回放**，不只是结构
4. **metadata 补充上下文**：provider/model/threadId/turnNumber/timestamp——可追溯"谁、何时、哪个模型"（mypi span attrs 已有此能力）

### 5.2 收尾完备性（健壮性借鉴）

- `agent_end` 遍历收尾所有未关闭 run（tools Map / pendingLlm / currentLlm / turns）——**异常中断不丢决策数据**（mypi trace hook 的 span 栈同理，但 agent_end 时若有未关闭 span 应补 end）
- `pendingLlm` 延迟归属：解决"LLM 请求先于 turn 归属"的时序问题（mypi 无 llm span，不适用，但同思路）

### 5.3 归一化层（可移植性借鉴）

- `convert*` 系列（convertMessages/convertProviderPayload/convertToolOutputs/normalizeContentPart）把 pi 特有格式统一为 LangSmith 标准——**mypi 若未来接外部可观测平台，照此模式写归一化层**

## 6. 对 mypi-trace CLI 的改造建议（HTML + 结构化输出）

### 6.1 HTML 视图（人看，用户明确要）

参考 pi `export-html`（session 注入 HTML 页）+ LangSmith UI（run 树折叠/展开）：
- `mypi-trace html <traceId>` → 生成自包含 HTML（span 树可视化：层级缩进 + 工具名 + 结果 + 错误红标 + 耗时）
- 点开 run/tool 展开 inputs/args/outputs 详情（类似 LangSmith 的 run 详情面板）

### 6.2 结构化决策树输出（agent 读——参考 langsmith 的答案）

**langsmith 的做法 = 嵌套 RunTree JSON**：`{name, run_type, inputs, outputs, child_runs}`——agent/程序直接解析嵌套结构，无需重建树。

**mypi 现状的缺陷**：`show --json` 输出 `tree: [文本行数组]`——**不是结构化树**！agent 拿文本行还要自己解析。

**改造**：`show --json` 输出**嵌套 span 树 JSON**（对齐 langsmith RunTree 语义）：

```json
{
  "traceId": "...", "sessionId": "...",
  "tree": [
    { "span": { "name": "run", "kind": "run", "attrs": {"toolCount":2,"tokens":3000} },
      "children": [
        { "span": { "name": "tool.exec", "kind": "tool", "attrs": {"toolName":"Bash","resultPreview":"ok","isError":false} },
          "children": [] }
      ]}
  ]
}
```

- **agent 读法**：遍历嵌套树 → 每节点 {name, kind, attrs(决策内容), status, duration}——决策链路 = 嵌套结构 + 载荷，零重建
- 对应 langsmith：kind≈run_type（run/tool ≈ chain/tool）、attrs≈inputs/outputs、children≈child_runs

### 6.3 总结：langsmith 给"agent 读决策树"的答案

**结构（嵌套树，可零成本解析）+ 载荷（inputs/outputs 完整，可回放决策内容）**——缺一不可。mypi 的 span 已有这两者（嵌套能力在 buildTree，载荷在 attrs），只差 `show --json` 输出嵌套形态（当前输出文本行是缺陷）。

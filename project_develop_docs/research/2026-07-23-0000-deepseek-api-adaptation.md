# DeepSeek API 格式适配研究 & Bug 记录
> 创建日期: 2026-07-23 00:00
> 场景: 调研 DeepSeek API 格式适配方案并记录 Bug

> 日期：2026-07-23
> 官方文档：https://api-docs.deepseek.com/zh-cn/

---

## Bug 记录：`role: "thinking"` 导致 400 错误

### 现象

第二轮对话发送后，DeepSeek API 返回 400：

```
messages[2].role: unknown variant `thinking`, expected one of `system`, `user`, 
`assistant`, `tool`, `latest_reminder`
```

### 根因

`session.ts:loadMessages()` 从 wire.jsonl 重建对话历史时，将 `assistant_thinking` 记录恢复为 `{ role: "thinking", content: "..." }`。DeepSeek API **不接受** `role: "thinking"`。

### 修复方案

参考 kimi-code 的实现：

1. **存储**：`assistant_thinking` 仍作为独立的 wire 记录（不影响现有日志格式）
2. **恢复**：`loadMessages()` 中将 thinking 内容合并到前一条 assistant 消息的 `reasoning_content` 字段，而非新建 `role: "thinking"` 消息
3. **回传**：`llm.ts` 序列化消息时，assistant 消息如果携带 `reasoning_content`，将其作为独立字段传给 API

### 涉及文件

| 文件 | 改动 |
|------|------|
| `src/session.ts:loadMessages()` | `assistant_thinking` → 合并到 assistant 消息的 `reasoning_content` |
| `src/llm.ts:序列化` | assistant 消息携带 `reasoning_content` 字段回传 |
| `src/types.ts:Message` | 新增 `reasoning_content?: string` |

### 参考实现

kimi-code：`packages/kosong/src/providers/openai-legacy.ts:143-227` — `convertMessage()` 将 ThinkPart 抽到 `reasoning_content` 字段

---

## DeepSeek API 格式全面梳理

### 1. 支持的 Role

DeepSeek 接受的 role 列表（来自 API Schema）：

| Role | 说明 | 注意事项 |
|------|------|---------|
| `system` | 系统提示 | 可选，通常放在 messages 第一条 |
| `user` | 用户输入 | 必填 |
| `assistant` | 模型回复 | 包含 `content`、`reasoning_content`、`tool_calls` 等字段 |
| `tool` | 工具执行结果 | 必须包含 `tool_call_id` 关联到对应的 tool_call |
| `latest_reminder` | （暂未用到） | 用于特定场景 |

**不支持：** `thinking` 作为独立 role。thinking 内容必须附着在 `assistant` 消息的 `reasoning_content` 字段中。

### 2. `reasoning_content` 字段规则

#### 2.1 出站（模型输出）

思考模式下，API 返回的 `assistant` 消息携带 `reasoning_content` 字段：

```json
{
  "role": "assistant",
  "content": "最终回答...",
  "reasoning_content": "思维链内容..."
}
```

流式模式下，`reasoning_content` 通过 SSE delta 逐 token 返回，与 `content` 同级：

```json
data: {"choices":[{"delta":{"reasoning_content":"思考过程..."}}]}
data: {"choices":[{"delta":{"content":"最终回答..."}}]}
```

#### 2.2 入站（用户回传）

**没有工具调用的轮次：**
- 前一轮的 `reasoning_content` 无需回传，API 会忽略
- 只回传 `content` 即可

**有工具调用的轮次：**
- 前一轮的 `reasoning_content` **必须完整回传**
- 不传会导致 400 错误
- 原因：模型在工具调用过程中产生的思考链路需要保持连续

**判断规则：** 在两个 user 消息之间，如果 assistant 消息携带了 `tool_calls`，则该轮次的 `reasoning_content` 必须参与后续所有轮次的拼接。

### 3. 思考模式参数

#### 3.1 开关控制

```json
{
  "thinking": {"type": "enabled"},
  "reasoning_effort": "high"
}
```

- `thinking.type`：`enabled` / `disabled`，默认 `enabled`
- `reasoning_effort`：`high` / `max`，默认 `high`
  - `low`、`medium` 会被映射为 `high`
  - `xhigh` 会被映射为 `max`
  - 复杂 Agent 类请求自动设为 `max`

#### 3.2 OpenAI SDK 兼容

使用 OpenAI SDK 时，`thinking` 参数需传入 `extra_body`：

```python
response = client.chat.completions.create(
    model="deepseek-v4-pro",
    reasoning_effort="high",
    extra_body={"thinking": {"type": "enabled"}}
)
```

Node.js / fetch 直接调用时，`thinking` 是请求 body 的顶层字段。

#### 3.3 思考模式下不生效的参数

| 参数 | 状态 | 说明 |
|------|------|------|
| `temperature` | 不生效 | 传入不会报错，但被忽略 |
| `top_p` | 不生效 | 同上 |
| `presence_penalty` | 已废弃 | 同上 |
| `frequency_penalty` | 已废弃 | 同上 |

### 4. 消息格式要求

#### 4.1 普通消息

```json
{"role": "user", "content": "你好"}
{"role": "assistant", "content": "你好！"}
```

#### 4.2 含 Thinking 的消息

```json
{
  "role": "assistant",
  "content": "最终回答",
  "reasoning_content": "思考过程..."
}
```

#### 4.3 含 Tool Call 的消息

```json
{
  "role": "assistant",
  "content": null,
  "reasoning_content": "思考过程（必须回传）",
  "tool_calls": [
    {
      "id": "call_xxx",
      "type": "function",
      "function": {
        "name": "search",
        "arguments": "{\"query\": \"天气\"}"
      }
    }
  ]
}
```

#### 4.4 Tool Result 消息

```json
{
  "role": "tool",
  "tool_call_id": "call_xxx",
  "content": "搜索结果..."
}
```

### 5. 模型列表

| 模型 ID | 类型 | 说明 |
|---------|------|------|
| `deepseek-v4-flash` | 快速 | 默认模型 |
| `deepseek-v4-pro` | 高质量 | 需要更多推理时间 |

### 6. 重要：消息拼接策略（mypi 当前需核对）

```
User 消息
  └→ Assistant（含 reasoning_content + content，无 tool_calls）
      └→ 下一轮 User
           └→ 此轮 ASSISTANT 的 reasoning_content 不回传 ✓ 已正确
```

```
User 消息
  └→ Assistant（含 reasoning_content + content + tool_calls）
      └→ Tool Result
      └→ Assistant（含 reasoning_content + content，无 tool_calls）
           └→ 下一轮 User
                └→ 两轮 ASSISTANT 的 reasoning_content 都必须回传
```

**当前状态：** mypi 在 agent.ts 中每轮 `run()` 重建 messages，从 session.loadMessages() 加载历史。如果前一轮有 tool call，loadMessages 会将 thinking 合并到 assistant 消息的 `reasoning_content` 中并回传。**需要确认：agent.ts 中 tool call 产生的 assistant 消息是否包含 reasoning_content？**

查看 `agent.ts:85-93`：当前 tool call 分支只存储了 `tool_calls`，没有存储 `reasoning_content`。这意味着流式接收到的 thinking 内容在这次 agent run 的 tool call 轮次中没有保存在 `this.messages` 中，但已经通过 `session.log({ type: "assistant_thinking" })` 持久化到了 wire.jsonl。下次加载时 session.loadMessages() 会正确合并。

### 7. 兼容性总结

| 特性 | DeepSeek | OpenAI | 差异 |
|------|----------|--------|------|
| base_url | `https://api.deepseek.com` | `https://api.openai.com` | 不同 |
| messages role | `system/user/assistant/tool` | 同左 | 兼容 |
| `reasoning_content` | 字段级支持 | 无此字段 | DeepSeek 特有 |
| `thinking` 参数 | body 顶层或 extra_body | 无 | DeepSeek 特有 |
| tool_calls 格式 | 与 OpenAI 一致 | 标准 | 兼容 |
| stream 格式 | SSE，与 OpenAI 一致 | 标准 | 兼容 |
| 多轮拼接 | thinking + tool calls 有特殊规则 | 无特殊规则 | DeepSeek 特有 |

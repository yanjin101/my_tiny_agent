# DeepSeek Chat API 格式规范

> 创建日期: 2026-07-01 00:00
> 场景: 项目初始时对接 DeepSeek API 需要一份格式速查

> 来源：https://api-docs.deepseek.com/zh-cn/
> 版本：2026-07 参考
> 用途：本地速查，防止 API 格式问题导致的 400 错误

---

## 1. 基本情况

| 项 | 值 |
|----|-----|
| Base URL | `https://api.deepseek.com` |
| 端点 | `/chat/completions` |
| API 格式 | OpenAI 兼容（可用 OpenAI SDK） |
| 模型 | `deepseek-v4-flash`（快速）, `deepseek-v4-pro`（高质量） |

---

## 2. 请求参数

### 2.1 顶层参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `model` | string | 是 | 模型 ID |
| `messages` | object[] | 是 | 对话消息列表 |
| `thinking` | object | 否 | 思考模式开关 `{ type: "enabled/disabled" }` |
| `reasoning_effort` | string | 否 | `high` / `max`, 默认 `high` |
| `stream` | bool | 否 | 是否 SSE 流式 |
| `max_tokens` | int | 否 | 最大 token 数 |
| `temperature` | number | 否 | 思考模式下不生效 |
| `top_p` | number | 否 | 思考模式下不生效 |
| `tools` | object[] | 否 | function calling 工具列表，最多 128 个 |
| `tool_choice` | string/object | 否 | `none` / `auto` / `required` / 指定工具 |
| `stop` | string/string[] | 否 | 停止词 |
| `response_format` | object | 否 | `{ type: "json_object" }` |
| `user_id` | string | 否 | 自定义用户标识 |
| `frequency_penalty` | - | - | ❌ 已废弃 |
| `presence_penalty` | - | - | ❌ 已废弃 |

### 2.2 思考模式参数

| 参数 | 位置 | 取值 | 说明 |
|------|------|------|------|
| `thinking.type` | body 顶层 | `enabled` / `disabled` | 默认 `enabled` |
| `reasoning_effort` | body 顶层 | `high` / `max` | `low`/`medium`→`high`, `xhigh`→`max` |

> **OpenAI SDK 用户：** `thinking` 需传入 `extra_body`：
> ```python
> client.chat.completions.create(
>     extra_body={"thinking": {"type": "enabled"}}
> )
> ```
>
> **Node.js fetch 用户：** `thinking` 直接在 body 顶层。

---

## 3. 消息格式

### 3.1 支持的 Role

| Role | 用途 | 可否携带 |
|------|------|---------|
| `system` | 系统提示 | `content` |
| `user` | 用户输入 | `content` |
| `assistant` | 模型回复 | `content` + `reasoning_content` + `tool_calls` |
| `tool` | 工具执行结果 | `content` + `tool_call_id` |

> ⚠️ **不支持 `role: "thinking"`**，如果传入 API 会返回 400 错误。

### 3.2 各消息格式速查表

| 场景 | role | content | reasoning_content | tool_calls | tool_call_id |
|------|------|---------|-------------------|------------|-------------|
| 用户提问 | `user` | `"你好"` | - | - | - |
| 普通回复 | `assistant` | `"你好！"` | - | - | - |
| 思考后回复 | `assistant` | `"最终回答"` | `"思考过程..."` | - | - |
| 工具调用 | `assistant` | `null` | `"思考过程..."` | `[{...}]` | - |
| 工具结果 | `tool` | `"搜索结果"` | - | - | `"call_xxx"` |

### 3.3 tool_calls 格式

遵循 OpenAI function calling 格式：

```json
{
  "id": "call_xxx",
  "type": "function",
  "function": {
    "name": "search",
    "arguments": "{\"query\": \"天气\"}"
  }
}
```

---

## 4. `reasoning_content` 回传规则 ⚠️ 高频踩坑点

| 场景 | 是否回传 `reasoning_content` | 不传会怎样 |
|------|---------------------------|-----------|
| 无 tool call 的轮次 | ❌ 不回传 | API 自动忽略，无影响 |
| **有 tool call 的轮次** | **✅ 必须回传** | **API 返回 400** |

### 4.1 无 tool call 的拼接

```
User → Assistant(content + reasoning) → User → ...
                                        ↑ 不回传 reasoning
```

### 4.2 有 tool call 的拼接（必须完整回传）

```
User → Assistant(content + reasoning + tool_calls)
      → Tool Result
      → Assistant(content + reasoning)
      → User → ...
        ↑ 上面两轮 assistant 的 reasoning 都必须回传
```

### 4.3 正确拼接示例（Python 伪代码）

```python
# 正确做法：直接 append response.choices[0].message
# 它包含 content + reasoning_content + tool_calls 所有字段
messages.append(response.choices[0].message)

# 等价于：
messages.append({
    "role": "assistant",
    "content": response.choices[0].message.content,
    "reasoning_content": response.choices[0].message.reasoning_content,
    "tool_calls": response.choices[0].message.tool_calls,
})
```

---

## 5. 流式响应格式

### 5.1 SSE delta 字段

```json
data: {"choices":[{"delta":{"role":"assistant","content":""}}]}
data: {"choices":[{"delta":{"reasoning_content":"思考过程..."}}]}  // ← thinking token
data: {"choices":[{"delta":{"content":"最终回答..."}}]}            // ← answer token
data: {"choices":[{"delta":{"tool_calls":[{"index":0,...}]}}]}    // ← tool call
data: [DONE]
```

### 5.2 reasoning_content 在流式中的位置

```
delta.reasoning_content  → 思考过程（在 content 之前或同时出现）
delta.content            → 最终回答
delta.tool_calls         → 工具调用
```

`reasoning_content` 和 `content`/`tool_calls` 是同级字段，在同一个 choice 的 delta 中。

---

## 6. 非流式响应格式

```json
{
  "id": "chatcmpl_xxx",
  "choices": [{
    "finish_reason": "stop",
    "message": {
      "role": "assistant",
      "content": "最终回答",
      "reasoning_content": "思考过程...",
      "tool_calls": [...]
    }
  }],
  "usage": {
    "completion_tokens": 100,
    "prompt_tokens": 50,
    "total_tokens": 150,
    "completion_tokens_details": {
      "reasoning_tokens": 40
    }
  }
}
```

---

## 7. 响应字段

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 唯一标识 |
| `choices[].finish_reason` | string | `stop` / `length` / `content_filter` / `tool_calls` / `insufficient_system_resource` |
| `choices[].message.content` | string/null | 回答内容（tool call 时为 null） |
| `choices[].message.reasoning_content` | string/null | 思考内容（仅思考模式） |
| `choices[].message.tool_calls` | object[] | 工具调用列表 |
| `usage.completion_tokens_details.reasoning_tokens` | int | 思维链 token 数 |

---

## 8. 关键限制

| 限制项 | 值 |
|--------|-----|
| 工具数量上限 | 128 个 |
| 工具名称长度 | 64 字符 |
| stop 序列数量 | 最多 16 个 |

---

## 9. 常见 400 错误排查

| 错误信息 | 原因 | 解决 |
|---------|------|------|
| `unknown variant `thinking`, expected one of system/user/assistant/tool` | 使用了 `role: "thinking"` | 改为 `role: "assistant"` + `reasoning_content` 字段 |
| `missing field `tool_call_id`` | tool 消息缺少关联 ID | 添加 `tool_call_id` |
| `Failed to deserialize the JSON body` | 消息结构不符合 schema | 检查 role + 字段组合是否正确 |
| tool call 轮次后报 400 | 缺少 `reasoning_content` | 补回该轮次的 `reasoning_content` |

---

## 10. 本项目适配现状

| 特性 | 状态 | 备注 |
|------|------|------|
| base_url | ✅ | `https://api.deepseek.com` |
| 消息 role | ✅ | 仅使用 system/user/assistant/tool |
| `reasoning_content` 出站（流式接收） | ✅ | `llm.ts:107` delta.reasoning_content |
| `reasoning_content` 入站（回传） | ✅ | `session.ts:loadMessages()` 合并 + `llm.ts` 序列化 |
| `thinking` 参数 | ✅ | `llm.ts:46` |
| `reasoning_effort` | ✅ | `llm.ts:48` |
| tool_calls 格式 | ✅ | OpenAI 兼容 |
| tool call 轮次 reasoning 回传 | ⚠️ 待排查 | `agent.ts` 内层循环可能缺失 |

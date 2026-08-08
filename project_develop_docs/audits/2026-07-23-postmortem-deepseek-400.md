# Postmortem: DeepSeek API 400 错误修复 + reasoning_content 隐患排查
> 场景: 记录 DeepSeek API 400 错误修复及 reasoning_content 隐患排查

> 时间：2026-07-23
> 工作流：vibe-quick-fix
> 实施人：implementer → verifier

## 修复了什么

### Bug 1: `role: "thinking"` 导致 400 错误

**根因：** `session.ts:loadMessages()` 从 wire.jsonl 重建对话历史时，将 `assistant_thinking` 记录恢复为 `{ role: "thinking" }`。DeepSeek API 不接受此 role，报 400。

**修复：** 将 thinking 内容合并到前一条 assistant 消息的 `reasoning_content` 字段，回传时作为独立字段传入 API。

### Bug 2: 内层循环 tool call 缺失 `reasoning_content`

**根因：** `llm.ts` 流式循环只累加了 `fullContent` 和 `toolCalls`，没有累加 `reasoning_content`。返回的 `LLMResponse` 不含此字段，导致 `agent.ts` 推送 assistant 消息时不带 `reasoning_content`。DeepSeek 文档要求有 tool call 的轮次必须回传 `reasoning_content`。

**修复：** llm.ts 新增 `reasoningContent` 累加器，包含在返回消息中；agent.ts 推送时从 response 中取并推送。

## 验证结果

- npm test: ✅ 全部通过
- npm run typecheck: ✅ 零错误
- 回归确认: ✅

## 发现的问题

1. 对 DeepSeek API 的 `reasoning_content` 回传规则理解不足，导致同一次 agent run 内多轮 tool call 可能触发 400
2. `LLMResponse` 类型缺少 `reasoning_content` 字段定义
3. session.ts 的 `loadMessages()` 是较早的代码，未与 llm.ts 的流式处理对齐

## 改进措施

1. 编写 `project_develop_docs/specs/deepseek-api-spec.md` 作为本地速查规范，不再上网查
2. 所有与 LLM 消息格式相关的改动，必须对照该规范检查 role + 字段组合

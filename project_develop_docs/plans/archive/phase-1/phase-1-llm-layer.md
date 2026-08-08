# Plan: Phase 1 — Step 5-6: LLM 客户端 + 输出解析器
> 创建日期: 2026-07-23 00:00
> 场景: 制定 Phase 1 LLM 客户端与输出解析器实现计划

> 关联主索引: `phase-1-index.md`
> 前置依赖: `phase-1-foundation.md`（类型 + 工具系统已就绪）

---

## Step 5: LLM 客户端（`src/llm.ts` ~70 行）

- **文件**：`src/llm.ts`
- **改动**：流式 + 非流式双模式 LLM 调用

```typescript
import type { LLMConfig, LLMResponse, Message } from "./types.ts";

export interface LLMCallOptions {
  messages: Message[];
  tools?: Array<{
    type: "function";
    function: { name: string; description: string; parameters: Record<string, unknown> };
  }>;
  onToken?: (token: string) => void;
  signal?: AbortSignal;
}

/**
 * 调用 LLM（流式 + 非流式双模式）
 *
 * 流式模式：通过 onToken 回调逐 token 输出，适合实时展示
 * 非流式模式：返回完整响应，适合简单场景
 *
 * DeepSeek 默认使用流式，与 OpenAI 格式完全兼容
 */
export async function callLLM(
  config: LLMConfig,
  options: LLMCallOptions
): Promise<LLMResponse> {
  const { messages, tools, onToken, signal } = options;

  const body: Record<string, unknown> = {
    model: config.model,
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
    })),
    stream: !!onToken,
    temperature: 0.7,
    max_tokens: 4096,
  };

  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }

  const url = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`;

  if (onToken) {
    // === 流式（SSE）模式 ===
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      const err = await response.text().catch(() => "");
      throw new Error(`LLM API 错误 ${response.status}: ${err.slice(0, 200)}`);
    }

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullContent = "";
    let toolCalls: LLMResponse["choices"][0]["message"]["tool_calls"] | undefined;
    let finishReason: string | null = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data: ")) continue;
        const data = trimmed.slice(6);

        if (data === "[DONE]") break;

        try {
          const chunk = JSON.parse(data);
          const delta = chunk.choices?.[0]?.delta;
          finishReason = chunk.choices?.[0]?.finish_reason ?? finishReason;

          if (delta?.content) {
            fullContent += delta.content;
            onToken(delta.content);
          }

          if (delta?.tool_calls) {
            if (!toolCalls) toolCalls = [];
            for (const tc of delta.tool_calls) {
              const existing = toolCalls.find((t) => t.id === tc.id);
              if (existing) {
                existing.function.arguments += tc.function?.arguments || "";
              } else {
                toolCalls.push({
                  id: tc.id,
                  type: "function",
                  function: { name: tc.function?.name || "", arguments: tc.function?.arguments || "" },
                });
              }
            }
          }
        } catch {
          // 忽略解析错误（可能是不完整的 chunk）
        }
      }
    }

    return {
      id: "",
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          content: fullContent || null,
          tool_calls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
        },
        finish_reason: finishReason as LLMResponse["choices"][0]["finish_reason"],
      }],
    };
  } else {
    // === 非流式模式 ===
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      const err = await response.text().catch(() => "");
      throw new Error(`LLM API 错误 ${response.status}: ${err.slice(0, 200)}`);
    }

    return (await response.json()) as LLMResponse;
  }
}
```

- **验证**：用 `DEEPSEEK_API_KEY=sk-xxx npx tsx -e '...'` 调一次流式 chat，看逐 token 输出
- **回滚**：删除 `src/llm.ts`

---

## Step 6: 输出解析器（`src/parser.ts` ~50 行）

- **文件**：`src/parser.ts`
- **改动**：双模式解析 — 原生 function calling + XML 标签 fallback

```typescript
import type { Message, ToolCall } from "./types.ts";
import type { LLMResponse } from "./types.ts";

export interface ParsedResult {
  content: string;          // 最终回复文本（纯文本或 answer 标签内容）
  thinking: string;         // 思考过程（如果有）
  toolCalls: ToolCall[];    // 要调用的工具
  finishReason: string | null;
}

/**
 * 解析 LLM 响应
 *
 * 优先使用原生 function calling（模式 1）
 * 如果原生没有 tool_calls，再尝试 XML 标签（模式 2）
 * 两种都匹配不上时，直接走文本回复
 */
export function parseLLMResponse(response: LLMResponse): ParsedResult {
  const choice = response.choices?.[0];
  if (!choice) return { content: "", thinking: "", toolCalls: [], finishReason: null };

  const msg = choice.message;
  const finishReason = choice.finish_reason;

  // === 模式 1: 原生 function calling ===
  if (msg.tool_calls && msg.tool_calls.length > 0) {
    return {
      content: msg.content || "",
      thinking: msg.content || "",
      toolCalls: msg.tool_calls.map((tc) => ({
        id: tc.id,
        name: tc.function.name,
        arguments: tc.function.arguments,
      })),
      finishReason,
    };
  }

  const raw = msg.content || "";

  // === 模式 2: XML 标签解析（fallback）===
  const toolCalls: ToolCall[] = [];

  const thinkingMatch = raw.match(/<thinking>([\s\S]*?)<\/thinking>/);
  const thinking = thinkingMatch ? thinkingMatch[1].trim() : "";

  const toolCallRegex = /<tool_call>([\s\S]*?)<\/tool_call>/g;
  let tcMatch: RegExpExecArray | null;
  while ((tcMatch = toolCallRegex.exec(raw)) !== null) {
    try {
      const parsed = JSON.parse(tcMatch[1].trim());
      toolCalls.push({
        id: `call_${Date.now()}_${toolCalls.length}`,
        name: parsed.name || parsed.function?.name,
        arguments: JSON.stringify(parsed.arguments || parsed.function?.arguments || {}),
      });
    } catch {
      // 单个 tool_call 解析失败跳过
    }
  }

  const answerMatch = raw.match(/<answer>([\s\S]*?)<\/answer>/);
  const content = answerMatch ? answerMatch[1].trim() : raw;

  return { content, thinking, toolCalls, finishReason };
}

export function buildToolResultMessage(toolCallId: string, toolName: string, content: string): Message {
  return {
    role: "tool",
    content,
    tool_call_id: toolCallId,
    name: toolName,
  };
}
```

- **验证**：分别测试 function calling 响应和 XML 标签响应都能正确解析
- **回滚**：删除 `src/parser.ts`

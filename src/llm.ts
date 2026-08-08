// =============================================================================
// LLM 客户端 — 流式 + 非流式双模式，DeepSeek / OpenAI 开箱即用
// =============================================================================

import type { LLMConfig, LLMResponse, Message } from "./types.ts";

export interface LLMCallOptions {
  messages: Message[];
  tools?: Array<{
    type: "function";
    function: { name: string; description: string; parameters: Record<string, unknown> };
  }>;
  onToken?: (token: string, type: "thinking" | "answer" | "tool_result") => void;
  signal?: AbortSignal;
}

/**
 * 调用 LLM（流式 + 非流式双模式）
 *
 * 流式模式（onToken 存在时）：SSE 逐 token 输出，适合实时展示
 * 非流式模式（onToken 为空时）：返回完整响应
 *
 * DeepSeek 与 OpenAI 格式完全兼容
 */
export async function callLLM(
  config: LLMConfig,
  options: LLMCallOptions
): Promise<LLMResponse> {
  const { messages, tools, onToken, signal } = options;

  const body: Record<string, unknown> = {
    model: config.model,
    messages: messages.map((m) => {
      const msg: Record<string, unknown> = {
        role: m.role,
        content: m.content,
      };
      if (m.tool_call_id) msg.tool_call_id = m.tool_call_id;
      if (m.tool_calls) msg.tool_calls = m.tool_calls;
      // 回传 thinking 内容（DeepSeek assistant 消息支持 reasoning_content 字段）
      if (m.role === "assistant" && m.reasoning_content) {
        msg.reasoning_content = m.reasoning_content;
      }
      return msg;
    }),
    stream: !!onToken,
    temperature: 0.7,
    max_tokens: 4096,
  };

  // DeepSeek 思考模式：为支持 thinking 的模型启用
  if (config.thinking) {
    body.thinking = { type: "enabled" };
    if (config.reasoningEffort) {
      body.reasoning_effort = config.reasoningEffort;
    }
  }

  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }

  // DeepSeek base URL 不含 /v1，直接拼 /chat/completions
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const url = `${baseUrl}/chat/completions`;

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
    let reasoningContent = "";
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

          if (delta?.reasoning_content) {
            reasoningContent += delta.reasoning_content;
            onToken(delta.reasoning_content as string, "thinking");
          }

          if (delta?.content) {
            fullContent += delta.content;
            onToken(delta.content, "answer");
          }

          if (delta?.tool_calls) {
            if (!toolCalls) toolCalls = [];
            for (const tc of delta.tool_calls) {
              // DeepSeek 流式返回：首个 chunk 带 id/name，后续仅 arguments
              // 用 index 匹配（tc.index），id 仅首个 chunk 有
              const idx = (tc as any).index ?? toolCalls.length;
              const existing = toolCalls[idx];
              if (existing) {
                if (tc.function?.arguments) {
                  existing.function.arguments += tc.function.arguments;
                }
              } else {
                toolCalls[idx] = {
                  id: tc.id || `call_${Date.now()}_${idx}`,
                  type: "function",
                  function: {
                    name: tc.function?.name || "",
                    arguments: tc.function?.arguments || "",
                  },
                };
              }
            }
          }
        } catch {
          // 忽略解析错误（可能是不完整的 chunk）
        }
      }
    }

    // 流式结束后清理 tool_calls
    const sanitizedToolCalls = (() => {
      if (!toolCalls || toolCalls.length === 0) return undefined;
      // 过滤空槽位（稀疏数组）
      const cleaned = toolCalls.filter(Boolean);
      for (const tc of cleaned) {
        // 检查 arguments 是否为有效 JSON，不是则给默认
        if (tc.function.arguments) {
          try { JSON.parse(tc.function.arguments); }
          catch { tc.function.arguments = "{}"; }
        }
      }
      return cleaned.length > 0 ? cleaned : undefined;
    })();

    return {
      id: "",
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          content: fullContent || null,
          reasoning_content: reasoningContent || null,
          tool_calls: sanitizedToolCalls,
        },
        finish_reason: finishReason as LLMResponse["choices"][0]["finish_reason"],
      }],
    };
  }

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

  const json = await response.json() as LLMResponse;

  return json;
}

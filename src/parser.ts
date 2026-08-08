// =============================================================================
// 输出解析器 — 原生 function calling + XML 标签双模式
// =============================================================================

import type { Message, ToolCall } from "./types.ts";
import type { LLMResponse } from "./types.ts";

export interface ParsedResult {
  content: string;
  thinking: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
}

/**
 * 解析 LLM 响应
 *
 * 模式 1（首选）：原生 function calling（DeepSeek / OpenAI 原生支持）
 * 模式 2（备选）：XML 标签解析（<thinking>/<tool_call>/<answer>）
 * 两种都匹配不上：直接走文本回复
 */
export function parseLLMResponse(response: LLMResponse): ParsedResult {
  const choice = response.choices?.[0];
  if (!choice) return { content: "", thinking: "", toolCalls: [], finishReason: null };

  const msg = choice.message;
  const finishReason = choice.finish_reason;

  // === 模式 1: 原生 function calling ===
  if (msg.tool_calls && msg.tool_calls.length > 0) {
    const toolCalls: ToolCall[] = (msg.tool_calls || []).filter(Boolean).map((tc) => {
      // 校验 arguments 是否为有效 JSON
      let parseError: string | undefined;
      if (tc.function.arguments) {
        try {
          JSON.parse(tc.function.arguments);
        } catch {
          parseError = `参数 JSON 解析失败: ${tc.function.arguments.slice(0, 100)}`;
        }
      }
      return {
        id: tc.id,
        name: tc.function.name,
        arguments: tc.function.arguments,
        parseError,
      };
    });
    return {
      content: msg.content || "",
      thinking: msg.content || "",
      toolCalls,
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

/** 将 tool result 构建为 Message */
export function buildToolResultMessage(
  toolCallId: string,
  toolName: string,
  content: string
): Message {
  return {
    role: "tool",
    content,
    tool_call_id: toolCallId,
    name: toolName,
  };
}

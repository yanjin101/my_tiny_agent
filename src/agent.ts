// =============================================================================
// Agent React Loop 核心
// 参考 pi agent 的 runLoop 设计：输入 → LLM → 解析 → 工具 → 继续/结束
// =============================================================================

import type { AgentConfig, AgentEvent, AgentEventListener, Message, ToolResult } from "./types.ts";
import { ToolRegistry } from "./tools/registry.ts";
import { callLLM } from "./llm.ts";
import { parseLLMResponse, buildToolResultMessage } from "./parser.ts";
import { shouldCompact, compactHistory, applyCompaction } from "./compaction/index.ts";
import { DEFAULT_COMPACTION_CONFIG, estimateMessagesTokens } from "./compaction/types.ts";

export class Agent {
  private tools: ToolRegistry;
  private config: AgentConfig;
  private listeners: AgentEventListener[] = [];
  private messages: Message[] = [];
  /** 模型上下文上限（token） */
  private maxContextTokens: number;
  /** 是否已打断 */
  private _aborted = false;

  constructor(config: AgentConfig, tools: ToolRegistry) {
    this.config = config;
    this.tools = tools;
    this.maxContextTokens = config.compaction?.maxContextSize ?? 1_000_000;
  }

  /** 打断当前运行 */
  abort(): void {
    this._aborted = true;
  }

  /** 更新 system prompt（切换容器时换 engram/state 注入——不重建 agent，只换 prompt） */
  updateSystemPrompt(prompt: string): void {
    this.config.systemPrompt = prompt;
  }

  subscribe(listener: AgentEventListener): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }

  private emit(event: AgentEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  /** 估计当前 messages 的 token 数并 emit context_usage */
  private emitContextUsage(): void {
    const tokens = estimateMessagesTokens(this.messages);
    const percent = Math.min(tokens / this.maxContextTokens, 1);
    this.emit({ type: "context_usage", percent, tokens, maxTokens: this.maxContextTokens });
  }

  /** 运行一轮用户输入 */
  async run(userInput: string, existingMessages?: Message[]): Promise<string> {
    this.messages = [
      { role: "system", content: this.buildSystemPrompt() },
      ...(existingMessages ?? []).filter((m) => m.role !== "system"),
    ];

    this.emit({ type: "agent_start" });
    this.emitContextUsage();

    let finalAnswer = "";

    for (let round = 0; round < this.config.maxRounds; round++) {
      if (this._aborted) {
        this._aborted = false;
        this.emit({ type: "error", message: "用户已中断" });
        this.emit({ type: "agent_end", messages: this.messages });
        return "已中断";
      }
      this.emit({ type: "turn_start" });

      if (round === 0) {
        this.messages.push({ role: "user", content: userInput });
        this.emitContextUsage();
      }

      // Step A0: 上下文压缩检查（在 LLM 调用前触发）
      if (this.config.compaction) {
        const { maxContextSize, reservedContextSize } = this.config.compaction;
        if (shouldCompact(this.messages, maxContextSize, reservedContextSize)) {
          this.emit({ type: "message_stream", content: "[触发上下文压缩...]", tokenType: "answer" });
          try {
            const result = await compactHistory(this.messages, this.config.llm);
            if (result.originalCount > 0) {
              this.messages = applyCompaction(this.messages, result);
              this.emit({
                type: "message_stream",
                content: `[已压缩 ${result.originalCount} 条消息]\n`,
                tokenType: "answer",
              });
            }
          } catch (err) {
            this.emit({
              type: "message_stream",
              content: `[压缩失败: ${err instanceof Error ? err.message : err}]\n`,
              tokenType: "answer",
            });
          }
        }
      }

      // Step A: 调 LLM（流式）
      let streamedContent = "";
      const response = await callLLM(this.config.llm, {
        messages: this.messages,
        tools: this.tools.getOpenAITools(),
        onToken: (token, type) => {
          streamedContent += token;
          this.emit({ type: "message_stream", content: token, tokenType: type });
        },
      }).catch((err) => {
        // callLLM 已内部捕获 error 并 emit, 此处不重复
        return null;
      });

      if (!response) {
        const errMsg = "LLM 调用失败";
        this.emit({ type: "error", message: errMsg });
        this.emit({ type: "agent_end", messages: this.messages });
        return errMsg;
      }

      // Step B: 解析 LLM 响应
      const parsed = parseLLMResponse(response);

      // Step C: 处理 tool calls
      const toolResults: ToolResult[] = [];

      if (parsed.toolCalls.length > 0) {
        const responseMsg = response.choices[0]?.message;
        this.messages.push({
          role: "assistant",
          content: null,
          reasoning_content: responseMsg?.reasoning_content || undefined,
          tool_calls: responseMsg?.tool_calls || parsed.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: { name: tc.name, arguments: tc.arguments },
          })),
        } as unknown as Message);

        for (const tc of parsed.toolCalls) {
          if (this._aborted) break;

          if (!tc.name) {
            const errMsg = `工具调用失败: 缺少工具名称`;
            this.emit({ type: "tool_execution_start", toolName: tc.name || "unknown", args: tc.arguments });
            this.emit({ type: "tool_execution_end", toolName: tc.name || "unknown", result: errMsg, isError: true });
            this.messages.push(buildToolResultMessage(tc.id, tc.name || "unknown", errMsg));
            toolResults.push({ toolCallId: tc.id, toolName: tc.name || "unknown", content: errMsg, isError: true });
            continue;
          }

          if (tc.parseError) {
            this.emit({ type: "tool_execution_start", toolName: tc.name, args: tc.arguments });
            const errMsg = `工具调用失败: ${tc.parseError}`;
            this.emit({ type: "tool_execution_end", toolName: tc.name, result: errMsg, isError: true });
            this.messages.push(buildToolResultMessage(tc.id, tc.name, errMsg));
            toolResults.push({ toolCallId: tc.id, toolName: tc.name, content: errMsg, isError: true });
            continue;
          }

          this.emit({ type: "tool_execution_start", toolName: tc.name, args: tc.arguments });

          let argsObj: Record<string, unknown>;
          try { argsObj = JSON.parse(tc.arguments || "{}"); } catch { argsObj = {}; }

          try {
            const result = await this.tools.execute(tc.name, argsObj);
            const content = result.data as string;
            this.emit({ type: "tool_execution_end", toolName: tc.name, result: content, isError: result.isError });
            this.messages.push(buildToolResultMessage(tc.id, tc.name, content));
            toolResults.push({ toolCallId: tc.id, toolName: tc.name, content, isError: result.isError });
          } catch (err) {
            const errMsg = `工具执行失败: ${err}`;
            this.emit({ type: "tool_execution_end", toolName: tc.name, result: errMsg, isError: true });
            this.messages.push(buildToolResultMessage(tc.id, tc.name, errMsg));
            toolResults.push({ toolCallId: tc.id, toolName: tc.name, content: errMsg, isError: true });
          }
        }

        if (this._aborted) {
          this._aborted = false;
          this.emit({ type: "error", message: "用户已中断" });
          this.emit({ type: "agent_end", messages: this.messages });
          return "已中断";
        }

        this.emit({ type: "turn_end", content: streamedContent, toolResults });
        this.emitContextUsage();
        continue;
      }

      // Step D: 无 tool call → 最终回复
      const answer = parsed.content || streamedContent;
      finalAnswer = answer;
      this.emit({ type: "turn_end", content: answer, toolResults });
      this.emit({ type: "agent_end", messages: this.messages });
      return finalAnswer;
    }

    const timeoutMsg = `[到达最大轮次 ${this.config.maxRounds}] 请简化请求或重新开始`;
    this.emit({ type: "error", message: timeoutMsg });
    this.emit({ type: "agent_end", messages: this.messages });
    return timeoutMsg;
  }

  private buildSystemPrompt(): string {
    const toolDescs = this.tools.getToolDescriptions();
    return this.config.systemPrompt.replace("{tool_descriptions}", toolDescs);
  }
}

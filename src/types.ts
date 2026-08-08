// =============================================================================
// 共享类型定义
// =============================================================================

// ---------- Core Types ----------

export interface ToolSchema {
  type: string;
  properties: Record<string, {
    type: string;
    description: string;
    enum?: string[];
  }>;
  required?: string[];
}

export interface ToolOutput {
  output: string;
  isError: boolean;
}

export interface Tool {
  name: string;
  description: string;
  parameters: ToolSchema;
  execute: (args: Record<string, unknown>) => Promise<ToolOutput>;
}

export type MessageRole = "system" | "user" | "assistant" | "tool";

export interface Message {
  role: MessageRole;
  content: string | null;
  tool_call_id?: string;
  name?: string;
  reasoning_content?: string;
  tool_calls?: Array<{
    id: string;
    type: string;
    function: { name: string; arguments: string };
  }>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
  /** 参数 JSON 解析错误信息（无错误时为 undefined） */
  parseError?: string;
}

export interface ToolResult {
  toolCallId: string;
  toolName: string;
  content: string;
  isError: boolean;
}

// ---------- LLM Types ----------

export interface LLMConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  /** 思考模式（仅 reasoning 模型） */
  thinking?: boolean;
  reasoningEffort?: "high" | "max";
}

export interface LLMChoice {
  index: number;
  message: {
    role: string;
    content: string | null;
    reasoning_content?: string | null;
    tool_calls?: Array<{
      id: string;
      type: "function";
      function: { name: string; arguments: string };
    }>;
  };
  finish_reason: "stop" | "tool_calls" | "length" | "error" | null;
}

export interface LLMResponse {
  id: string;
  choices: LLMChoice[];
}

// ---------- Agent Types ----------

export type AgentEvent =
  | { type: "agent_start" }
  | { type: "agent_end"; messages: Message[] }
  | { type: "turn_start" }
  | { type: "turn_end"; content: string; toolResults: ToolResult[] }
  | { type: "message_stream"; content: string; tokenType: "thinking" | "answer" | "tool_result" }
  | { type: "stream_end" }
  | { type: "tool_execution_start"; toolName: string; args: unknown }
  | { type: "tool_execution_end"; toolName: string; result: string; isError: boolean }
  | { type: "context_usage"; percent: number; tokens: number; maxTokens: number }
  | { type: "error"; message: string };

export type AgentEventListener = (event: AgentEvent) => void;

export interface AgentConfig {
  llm: LLMConfig;
  maxRounds: number;
  systemPrompt: string;
  /** 上下文压缩配置（可选，不配置则不压缩） */
  compaction?: {
    /** 模型上下文上限（如 1000000） */
    maxContextSize: number;
    /** 保留空间（压缩不触及这个余量） */
    reservedContextSize: number;
  };
}

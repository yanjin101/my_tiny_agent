# Plan: Phase 1 — Step 3-4: 核心类型 + 工具系统
> 创建日期: 2026-07-23 00:00
> 场景: 制定 Phase 1 核心类型与工具系统实现计划

> 关联主索引: `phase-1-index.md`
> 前置依赖: `phase-1-setup.md`（项目骨架 + 配置系统已就绪）

---

## Step 3: 核心类型定义（`src/types.ts` ~40 行）

- **文件**：`src/types.ts`
- **改动**：定义所有共享类型

```typescript
// ========== Core Types ==========

export interface ToolSchema {
  type: "object";
  properties: Record<string, { type: string; description: string }>;
  required: string[];
}

export interface Tool {
  name: string;
  description: string;
  parameters: ToolSchema;
  execute: (args: Record<string, unknown>) => Promise<string>;
}

export type MessageRole = "system" | "user" | "assistant" | "tool";

export interface Message {
  role: MessageRole;
  content: string;
  tool_call_id?: string;
  name?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string; // JSON string
}

export interface ToolResult {
  toolCallId: string;
  toolName: string;
  content: string;
  isError: boolean;
}

// ========== LLM Types ==========

export interface LLMConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface LLMChoice {
  index: number;
  message: {
    role: string;
    content: string | null;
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

// ========== Agent Types ==========

export type AgentEvent =
  | { type: "agent_start" }
  | { type: "agent_end"; messages: Message[] }
  | { type: "turn_start" }
  | { type: "turn_end"; content: string; toolResults: ToolResult[] }
  | { type: "message_stream"; content: string }
  | { type: "tool_execution_start"; toolName: string; args: unknown }
  | { type: "tool_execution_end"; toolName: string; result: string; isError: boolean }
  | { type: "error"; message: string };

export type AgentEventListener = (event: AgentEvent) => void;

export interface AgentConfig {
  llm: LLMConfig;
  maxRounds: number;
  systemPrompt: string;
}
```

- **验证**：`npx tsc --noEmit` 无类型错误
- **回滚**：删除 `src/types.ts`

---

## Step 4: 工具系统（`src/tools/*.ts` + `src/tool-registry.ts` ~70 行）

- **文件**：`src/tool-registry.ts`, `src/tools/calculator.ts`, `src/tools/search.ts`, `src/tools/todo.ts`
- **改动**：工具注册机制 + 三个内置工具

### `src/tool-registry.ts`

```typescript
import type { Tool, ToolSchema } from "./types.ts";

export class ToolRegistry {
  private tools = new Map<string, Tool>();

  register(tool: Tool): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): Tool[] {
    return Array.from(this.tools.values());
  }

  /** 生成 OpenAI function calling 格式的 tool 定义 */
  getOpenAITools() {
    return this.list().map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters as Record<string, unknown>,
      },
    }));
  }

  /** 生成 XML 格式的工具描述（注入 system prompt） */
  getToolDescriptions(): string {
    return this.list()
      .map(
        (t) =>
          `- ${t.name}: ${t.description}\n  参数: ${JSON.stringify(t.parameters)}`
      )
      .join("\n");
  }

  async execute(name: string, args: Record<string, unknown>): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`未知工具: ${name}`);
    return await tool.execute(args);
  }
}
```

### `src/tools/calculator.ts`

```typescript
import type { Tool } from "../types.ts";

export const calculatorTool: Tool = {
  name: "calculator",
  description: "执行数学计算，支持 + - * / 幂运算 和括号。例: (1 + 2) * 3 ^ 2",
  parameters: {
    type: "object",
    properties: {
      expression: {
        type: "string",
        description: "数学表达式",
      },
    },
    required: ["expression"],
  },
  async execute(args) {
    const expr = (args.expression as string).trim();
    if (!/^[\d+\-*/().%\s^]+$/.test(expr)) return `非法表达式: ${expr}`;
    try {
      const sanitized = expr.replace(/\^/g, "**");
      const result = Function(`"use strict"; return (${sanitized})`)();
      return String(result);
    } catch (e) {
      return `计算错误: ${e}`;
    }
  },
};
```

### `src/tools/search.ts`

```typescript
import type { Tool } from "../types.ts";

export const searchTool: Tool = {
  name: "search",
  description: "搜索互联网信息（当前为 mock 实现，返回模拟结果）",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "搜索关键词" },
    },
    required: ["query"],
  },
  async execute(args) {
    const query = args.query as string;
    return [
      `[Mock Search] 关于"${query}"的搜索结果:`,
      `1. ${query} 最新发展与应用实践 - https://example.com/1`,
      `2. ${query} 入门教程与最佳实践 - https://example.com/2`,
      `3. ${query} 社区讨论与资源汇总 - https://example.com/3`,
    ].join("\n");
  },
};
```

### `src/tools/todo.ts`

```typescript
import type { Tool } from "../types.ts";

// 内存存储（进程级）
const todos: string[] = [];

export const todoTool: Tool = {
  name: "todo",
  description: "管理待办事项（内存存储）。支持 add / list / done / clear 操作",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        description: "操作类型: add（添加）/ list（列出）/ done（完成第N项）/ clear（清空）",
        enum: ["add", "list", "done", "clear"],
      },
      item: {
        type: "string",
        description: "待办内容（action 为 add 时必填）",
      },
      index: {
        type: "number",
        description: "待办序号（action 为 done 时必填，从 1 开始）",
      },
    },
    required: ["action"],
  },
  async execute(args) {
    const action = args.action as string;
    switch (action) {
      case "add": {
        const item = args.item as string;
        if (!item) return "请提供待办内容";
        todos.push(item);
        return `✅ 已添加: ${item}（当前共 ${todos.length} 项）`;
      }
      case "list":
        if (todos.length === 0) return "📭 暂无待办事项";
        return todos.map((t, i) => `${i + 1}. ${t}`).join("\n");
      case "done": {
        const idx = (args.index as number) - 1;
        if (idx < 0 || idx >= todos.length) return `❌ 序号无效，当前共 ${todos.length} 项`;
        const done = todos.splice(idx, 1)[0];
        return `✅ 已完成: ${done}`;
      }
      case "clear":
        todos.length = 0;
        return "🗑️ 已清空所有待办";
      default:
        return `未知操作: ${action}（支持: add / list / done / clear）`;
    }
  },
};
```

- **验证**：`npx tsc --noEmit`、调 `calculatorTool.execute({ expression: "1+2" })` 返回 `"3"`
- **回滚**：删除 `src/tools/` 和 `src/tool-registry.ts`

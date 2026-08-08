import type { Tool, ToolCallContext } from "../../types/index.ts";
import desc from "../../docs/todo.md?raw";

const todos: string[] = [];

interface TodoArgs {
  action: "add" | "list" | "done" | "clear";
  item?: string;
  index?: number;
}

export const todoTool: Tool<TodoArgs, string> = {
  name: "todo",
  description: "管理待办事项（内存存储）。详细用法见 todo.md",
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
  capabilities: { scope: "data", latency: "fast" },
  async execute(args, _ctx: ToolCallContext) {
    switch (args.action) {
      case "add": {
        const item = args.item;
        if (!item) return { data: "错误：请提供待办内容。用法：todo({ action: 'add', item: '...' })", isError: true };
        todos.push(item);
        return { data: `✅ 已添加: ${item}（当前共 ${todos.length} 项）`, isError: false };
      }
      case "list":
        if (todos.length === 0) return { data: "📭 暂无待办事项", isError: false };
        return { data: todos.map((t, i) => `${i + 1}. ${t}`).join("\n"), isError: false };
      case "done": {
        const idx = (args.index as number) - 1;
        if (idx < 0 || idx >= todos.length) return { data: `❌ 序号无效，当前共 ${todos.length} 项`, isError: true };
        const done = todos.splice(idx, 1)[0];
        return { data: `✅ 已完成: ${done}`, isError: false };
      }
      case "clear":
        todos.length = 0;
        return { data: "🗑️ 已清空所有待办", isError: false };
      default:
        return { data: `未知操作: ${args.action}（支持: add / list / done / clear）`, isError: true };
    }
  },
};

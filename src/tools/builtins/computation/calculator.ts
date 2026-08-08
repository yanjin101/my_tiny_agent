import type { Tool, ToolCallContext } from "../../types/index.ts";
import desc from "../../docs/calculator.md?raw";

interface CalcArgs {
  expression: string;
}

export const calculatorTool: Tool<CalcArgs, string> = {
  name: "calculator",
  description: "执行数学计算。详细用法见 calculator.md",
  parameters: {
    type: "object",
    properties: {
      expression: {
        type: "string",
        description: "数学表达式，支持 + - * / ^ ( ) %",
      },
    },
    required: ["expression"],
  },
  capabilities: { readOnly: true, scope: "computation", latency: "fast" },
  async execute(args, _ctx: ToolCallContext) {
    const expr = args.expression.trim();
    if (!expr) return { data: "错误：表达式不能为空。用法：calculator({ expression: '1+2' })", isError: true };
    if (!/^[\d+\-*/().%\s^]+$/.test(expr)) return { data: `非法表达式: ${expr}`, isError: true };
    try {
      const sanitized = expr.replace(/\^/g, "**");
      const result = Function(`"use strict"; return (${sanitized})`)();
      return { data: String(result), isError: false };
    } catch (e) {
      return { data: `计算错误: ${e}`, isError: true };
    }
  },
};

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Tool, ToolCallContext } from "../../types/index.ts";
import desc from "../../docs/read.md?raw";

interface ReadArgs {
  path: string;
  offset?: number;
  limit?: number;
}

export const readTool: Tool<ReadArgs, string> = {
  name: "read",
  description: "读取文件内容。详细用法见 read.md",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "文件路径（绝对或相对当前目录）" },
      offset: { type: "number", description: "起始行号，从 1 开始（可选，默认 1）" },
      limit: { type: "number", description: "最多读取行数（可选）" },
    },
    required: ["path"],
  },
  capabilities: { readOnly: true, scope: "filesystem", latency: "fast" },
  async execute(args, ctx: ToolCallContext) {
    const filePath = resolve(ctx.cwd, args.path);
    const offset = typeof args.offset === "number" ? args.offset : 1;
    const limit = typeof args.limit === "number" ? args.limit : 0;
    try {
      const content = await readFile(filePath, "utf-8");
      const lines = content.split("\n");
      const start = Math.max(0, offset - 1);
      const end = limit > 0 ? start + limit : lines.length;
      const slice = lines.slice(start, end);
      const total = lines.length;
      let result = slice.map((line, i) => `${start + i + 1}\t${line}`).join("\n");
      if (end < total) {
        result += `\n... (已显示 ${end - start} 行，共 ${total} 行)`;
      }
      return { data: result, isError: false };
    } catch (err) {
      return { data: `读取失败: ${(err as Error).message}`, isError: true };
    }
  },
};

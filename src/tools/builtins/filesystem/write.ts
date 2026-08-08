import { writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Tool, ToolCallContext } from "../../types/index.ts";
import desc from "../../docs/write.md?raw";

interface WriteArgs {
  path: string;
  content: string;
}

export const writeTool: Tool<WriteArgs, string> = {
  name: "write",
  description: "写入/覆盖文件，自动创建父目录。详细用法见 write.md",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "文件路径（绝对或相对当前目录）" },
      content: { type: "string", description: "要写入的文件内容" },
    },
    required: ["path", "content"],
  },
  capabilities: { scope: "filesystem", latency: "fast", requiresConfirmation: true },
  async execute(args, ctx: ToolCallContext) {
    const filePath = resolve(ctx.cwd, args.path);
    const content = args.content;
    try {
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, content, "utf-8");
      const lines = content.split("\n").length;
      const bytes = new TextEncoder().encode(content).length;
      return { data: `文件已写入: ${filePath}\n  共 ${lines} 行, ${bytes} 字节`, isError: false };
    } catch (err) {
      return { data: `写入失败: ${(err as Error).message}`, isError: true };
    }
  },
};

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Tool, ToolCallContext } from "../../types/index.ts";
import desc from "../../docs/edit.md?raw";

interface EditArgs {
  path: string;
  oldText: string;
  newText: string;
}

export const editTool: Tool<EditArgs, string> = {
  name: "edit",
  description: "编辑文件：精确替换文本。详细用法见 edit.md",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "文件路径（绝对或相对当前目录）" },
      oldText: { type: "string", description: "要被替换的原文（必须唯一匹配）" },
      newText: { type: "string", description: "替换后的新文本" },
    },
    required: ["path", "oldText", "newText"],
  },
  capabilities: { scope: "filesystem", latency: "fast", requiresConfirmation: true },
  async execute(args, ctx: ToolCallContext) {
    const filePath = resolve(ctx.cwd, args.path);
    const oldText = args.oldText;
    const newText = args.newText;
    try {
      const content = await readFile(filePath, "utf-8");
      if (!content.includes(oldText)) {
        return { data: `替换失败: 未找到匹配的原文。请确保 oldText 完全匹配文件中的内容。`, isError: true };
      }
      const newContent = content.replace(oldText, newText);
      if (newContent === content) {
        return { data: `替换失败: 未找到匹配的原文。请确保 oldText 完全匹配文件中的内容。`, isError: true };
      }
      await writeFile(filePath, newContent, "utf-8");
      const oldLines = oldText.split("\n").length;
      const newLines = newText.split("\n").length;
      return { data: `文件已更新: ${filePath}\n  替换了 ${oldLines} 行 → ${newLines} 行\n  如需恢复，反向替换即可。`, isError: false };
    } catch (err) {
      return { data: `编辑失败: ${(err as Error).message}`, isError: true };
    }
  },
};

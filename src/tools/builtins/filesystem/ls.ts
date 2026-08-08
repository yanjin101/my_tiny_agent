import { readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { Tool, ToolCallContext } from "../../types/index.ts";
import { loadGitignore } from "../../helpers/ignore.ts";
import desc from "../../docs/ls.md?raw";

interface LsArgs {
  path?: string;
  limit?: number;
}

export const lsTool: Tool<LsArgs, string> = {
  name: "ls",
  description: "列出目录内容。详细用法见 ls.md",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "目录路径（可选，默认当前目录 .）" },
      limit: { type: "number", description: "最大条目数（可选，默认 100）" },
    },
    required: [],
  },
  capabilities: { readOnly: true, scope: "filesystem", latency: "fast" },
  async execute(args, ctx: ToolCallContext) {
    const dirPath = resolve(ctx.cwd, args.path || ".");
    const limit = typeof args.limit === "number" ? args.limit : 100;

    try {
      let entries: string[];
      try {
        entries = await readdir(dirPath);
      } catch {
        return { data: `无法读取目录: ${dirPath}`, isError: true };
      }
      entries.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

      const isIgnored = loadGitignore(ctx.cwd);

      const items: { name: string; isDir: boolean }[] = [];
      for (const entry of entries) {
        if (items.length >= limit) break;
        if (isIgnored(resolve(dirPath, entry))) continue;
        try {
          const fullPath = resolve(dirPath, entry);
          const s = await stat(fullPath);
          items.push({ name: entry, isDir: s.isDirectory() });
        } catch {
          items.push({ name: entry, isDir: false });
        }
      }

      if (items.length === 0) return { data: `(空目录) ${dirPath}`, isError: false };
      const lines = items.map((item) => (item.isDir ? `${item.name}/` : item.name));
      if (entries.length > limit) lines.push(`... (共 ${entries.length} 项，仅显示前 ${limit} 项)`);
      return { data: lines.join("\n"), isError: false };
    } catch (err) {
      return { data: `列出目录失败: ${(err as Error).message}`, isError: true };
    }
  },
};

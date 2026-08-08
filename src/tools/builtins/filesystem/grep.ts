import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { Tool, ToolCallContext } from "../../types/index.ts";
import { loadGitignore } from "../../helpers/ignore.ts";
import desc from "../../docs/grep.md?raw";

async function walkDir(
  dir: string,
  pattern: string,
  ignoreCase: boolean,
  globSuffix: string | null,
  limit: number,
  results: { path: string; line: number; text: string }[],
  baseDir: string,
  isIgnored: (path: string) => boolean,
): Promise<void> {
  if (results.length >= limit) return;
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (results.length >= limit) return;
    const fullPath = join(dir, entry);
    if (isIgnored(fullPath)) continue;
    let stats;
    try {
      stats = await stat(fullPath);
    } catch {
      continue;
    }
    if (stats.isDirectory()) {
      if (entry.startsWith(".") && entry !== ".") continue;
      await walkDir(fullPath, pattern, ignoreCase, globSuffix, limit, results, baseDir, isIgnored);
    } else if (stats.isFile()) {
      if (globSuffix && !entry.endsWith(globSuffix)) continue;
      try {
        const content = await readFile(fullPath, "utf-8");
        const lines = content.split("\n");
        const regex = new RegExp(pattern, ignoreCase ? "gi" : "g");
        for (let i = 0; i < lines.length && results.length < limit; i++) {
          if (regex.test(lines[i])) {
            const rel = relative(baseDir, fullPath).replace(/\\/g, "/");
            results.push({ path: rel, line: i + 1, text: lines[i].trim().slice(0, 200) });
          }
        }
      } catch {
        // skip binary/unreadable files
      }
    }
  }
}

interface GrepArgs {
  pattern: string;
  path?: string;
  glob?: string;
  ignoreCase?: boolean;
  limit?: number;
}

export const grepTool: Tool<GrepArgs, string> = {
  name: "grep",
  description: "在文件中搜索文本。详细用法见 grep.md",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "搜索模式（正则表达式）" },
      path: { type: "string", description: "搜索路径（可选，默认当前目录 .）" },
      glob: { type: "string", description: "文件后缀过滤，如 .ts（可选）" },
      ignoreCase: { type: "boolean", description: "是否忽略大小写（可选，默认 false）" },
      limit: { type: "number", description: "最大结果数（可选，默认 50）" },
    },
    required: ["pattern"],
  },
  capabilities: { readOnly: true, scope: "filesystem", latency: "medium" },
  async execute(args, ctx: ToolCallContext) {
    const pattern = args.pattern;
    const searchPath = resolve(ctx.cwd, args.path || ".");
    const globSuffix = args.glob || null;
    const ignoreCase = args.ignoreCase === true;
    const limit = typeof args.limit === "number" ? args.limit : 50;

    try {
      const results: { path: string; line: number; text: string }[] = [];
      const rootStat = await stat(searchPath);
      const isIgnored = loadGitignore(ctx.cwd);
      if (rootStat.isFile()) {
        // 直接搜索单个文件
        const content = await readFile(searchPath, "utf-8");
        const lines = content.split("\n");
        const regex = new RegExp(pattern, ignoreCase ? "gi" : "g");
        for (let i = 0; i < lines.length && results.length < limit; i++) {
          if (regex.test(lines[i])) {
            const rel = relative(ctx.cwd, searchPath).replace(/\\/g, "/");
            results.push({ path: rel, line: i + 1, text: lines[i].trim().slice(0, 200) });
          }
        }
      } else {
        await walkDir(searchPath, pattern, ignoreCase, globSuffix, limit, results, ctx.cwd, isIgnored);
      }

      if (results.length === 0) return { data: `在 ${searchPath} 中未找到匹配: ${pattern}`, isError: false };
      let output = results.map((r) => `${r.path}:${r.line}: ${r.text}`).join("\n");
      if (results.length >= limit) output += `\n... (仅显示前 ${limit} 条结果)`;
      return { data: output, isError: false };
    } catch (err) {
      return { data: `搜索失败: ${(err as Error).message}`, isError: true };
    }
  },
};

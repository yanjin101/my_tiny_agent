import { readdir, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { Tool, ToolCallContext } from "../../types/index.ts";
import { loadGitignore } from "../../helpers/ignore.ts";
import desc from "../../docs/find.md?raw";

async function walkFind(
  dir: string,
  pattern: string,
  limit: number,
  results: string[],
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

    const rel = relative(baseDir, fullPath).replace(/\\/g, "/");
    // 匹配模式: 支持 * 和 ** 通配符的简单 glob
    const matchSimple = (name: string, pat: string): boolean => {
      if (pat === "*") return true;
      if (pat.startsWith("*.") && name.endsWith(pat.slice(1))) return true;
      if (pat === "**/*") return true;
      if (pat.startsWith("**/") && name.endsWith(pat.slice(3))) return true;
      return name === pat;
    };

    if (stats.isDirectory()) {
      if (pattern.includes("/")) {
        // 多级模式：继续递归
        await walkFind(fullPath, pattern, limit, results, baseDir, isIgnored);
      } else if (matchSimple(entry, pattern)) {
        results.push(rel + "/");
      } else {
        await walkFind(fullPath, pattern, limit, results, baseDir, isIgnored);
      }
    } else if (stats.isFile()) {
      if (matchSimple(entry, pattern)) {
        results.push(rel);
      }
    }
  }
}

interface FindArgs {
  pattern: string;
  path?: string;
  limit?: number;
}

export const findTool: Tool<FindArgs, string> = {
  name: "find",
  description: "查找文件。详细用法见 find.md",
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "文件名模式，如 *.ts, **/*.json, myfile.txt" },
      path: { type: "string", description: "搜索路径（可选，默认当前目录 .）" },
      limit: { type: "number", description: "最大结果数（可选，默认 100）" },
    },
    required: ["pattern"],
  },
  capabilities: { readOnly: true, scope: "filesystem", latency: "medium" },
  async execute(args, ctx: ToolCallContext) {
    const pattern = args.pattern;
    const searchPath = resolve(ctx.cwd, args.path || ".");
    const limit = typeof args.limit === "number" ? args.limit : 100;

    try {
      const results: string[] = [];
      const rootStat = await stat(searchPath);
      if (rootStat.isDirectory()) {
        const isIgnored = loadGitignore(ctx.cwd);
        await walkFind(searchPath, pattern, limit, results, ctx.cwd, isIgnored);
      } else {
        return { data: `路径不是目录: ${searchPath}`, isError: true };
      }
      if (results.length === 0) return { data: `在 ${searchPath} 中未找到匹配: ${pattern}`, isError: false };
      let output = results.join("\n");
      if (results.length >= limit) output += `\n... (仅显示前 ${limit} 条结果)`;
      return { data: output, isError: false };
    } catch (err) {
      return { data: `查找失败: ${(err as Error).message}`, isError: true };
    }
  },
};

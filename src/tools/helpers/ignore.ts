// =============================================================================
// .gitignore 模式匹配（纯 Node.js 实现，零依赖）
// 支持 * ? ** ! / # 等标准 .gitignore 语法
// =============================================================================

import { readFileSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";

interface IgnoreRule {
  pattern: string;
  negative: boolean;   // ! 否定
  anchored: boolean;   // / 开头 → 路径锚定
  dirOnly: boolean;    // /结尾 → 仅匹配目录
}

/** 解析一行 .gitignore 规则 */
function parseLine(raw: string): IgnoreRule | null {
  const line = raw.trim();
  if (!line || line.startsWith("#")) return null;

  let pattern = line;
  let negative = false;
  if (pattern.startsWith("!")) {
    negative = true;
    pattern = pattern.slice(1).trim();
  }

  const dirOnly = pattern.endsWith("/");
  if (dirOnly) pattern = pattern.slice(0, -1);

  const anchored = pattern.startsWith("/");
  if (anchored) pattern = pattern.slice(1);

  if (!pattern) return null;
  return { pattern, negative, anchored, dirOnly };
}

/** 将 .gitignore 通配符模式转换为 RegExp */
function patternToRegex(pattern: string): RegExp {
  let src = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      // ** 匹配任意路径段
      if (pattern[i + 1] === "*" && (pattern[i + 2] === "/" || pattern[i + 2] === undefined)) {
        src += ".*";
        i += pattern[i + 2] === "/" ? 2 : 1;
        continue;
      }
      src += "[^/]*";
    } else if (ch === "?") {
      src += "[^/]";
    } else if (ch === "." || ch === "+" || ch === "^" || ch === "$" || ch === "{" || ch === "}" || ch === "(" || ch === ")" || ch === "|" || ch === "[" || ch === "]" || ch === "\\") {
      src += "\\" + ch;
    } else {
      src += ch;
    }
  }
  return new RegExp(`^${src}$`);
}

/**
 * 创建 .gitignore 匹配器
 * 用法:
 *   const ig = loadGitignore("/path/to/project");
 *   ig("/path/to/project/node_modules/foo") → true (被忽略)
 *   ig("/path/to/project/src/index.ts") → false (未被忽略)
 */
export function loadGitignore(rootDir: string): (filePath: string) => boolean {
  const gitignorePath = join(rootDir, ".gitignore");
  let rules: IgnoreRule[] = [];

  if (existsSync(gitignorePath)) {
    const content = readFileSync(gitignorePath, "utf-8");
    rules = content.split("\n").map(parseLine).filter((r): r is IgnoreRule => r !== null);
  }

  // 编译正则
  const compiled = rules.map((r) => ({
    regex: patternToRegex(r.pattern),
    negative: r.negative,
    anchored: r.anchored,
    dirOnly: r.dirOnly,
  }));

  return (filePath: string): boolean => {
    // 始终忽略 .git 目录
    const normalized = filePath.replace(/\\/g, "/");
    if (normalized.includes("/.git/") || normalized === ".git") return true;

    // 相对于 rootDir 的相对路径
    const relPath = relative(rootDir, normalized).replace(/\\/g, "/");
    if (!relPath || relPath.startsWith("..")) return false;

    let ignored = false;

    for (const rule of compiled) {
      // 取匹配目标：锚定模式匹配路径末尾部分
      const target = rule.anchored ? relPath : relPath.split("/").pop() || relPath;
      if (rule.regex.test(target) || rule.regex.test(relPath)) {
        ignored = !rule.negative;
      }
    }

    return ignored;
  };
}

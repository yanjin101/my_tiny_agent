// =============================================================================
// 可移植 check: tree-consistency — AGENTS.md/README 结构树 vs 真实文件系统
// 规则从 config.checks.treeConsistency 读取
// 语义：树是导航不是事实源（AGENTS.md 书写原则 8）——
//   - 存在性：树中出现的路径必须真实存在（防"写了不存在的文件"）
//   - 必画清单：requiredPaths 必须出现在树里（防"存在但漏画"）
// =============================================================================

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 树行：前缀(4字符组：│+3空格 或 4空格) + 连接符(├──/└──) + 名称 */
const TREE_LINE_RE = /^((?:│\s{3}| {4})*)(├──|└──)\s*(.+)$/;

/** 路径规范化：去首尾斜杠、反斜杠转正斜杠 */
function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/**
 * 从文档内容中提取结构树的所有路径（纯函数，可单测）。
 * 跳过：树根行（无连接符，天然不匹配）、通配符占位（含 {}）、文档占位（( 开头）。
 * 每个 ``` 围栏块独立建栈。
 */
export function parseTreePaths(content: string): string[] {
  const paths: string[] = [];
  const stack: string[] = [];
  const fenceRe = /```[^\n]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;

  while ((m = fenceRe.exec(content)) !== null) {
    const block = m[1];
    stack.length = 0;

    for (const rawLine of block.split("\n")) {
      const line = rawLine.replace(/\r$/, "");
      const t = TREE_LINE_RE.exec(line);
      if (!t) continue;

      // 深度 = 前缀组数 + 1（每组 4 字符一层）
      const depth = t[1].length / 4 + 1;

      let name = t[3].trim();
      // 占位标记 (docs)：旧版"目录 + (docs) 说明"条目跳过（如 cli-harness/ (docs)）
      if (/\s*[（(]docs[）)]/i.test(name)) continue;
      // 剥注释：← 之后全部剥离；无 ← 时剥离双空格后的说明文字
      const arrow = name.indexOf("←");
      if (arrow >= 0) name = name.slice(0, arrow);
      name = name.replace(/\s{2,}.*$/, "").trim();
      if (!name) continue;

      // 豁免：通配符占位（含 {}）、文档占位（( 开头）
      if (name.includes("{") || name.includes("}")) continue;
      if (name.startsWith("(")) continue;

      // 栈合并：depth 决定层级，弹掉更深祖先后 push 当前片段
      stack.length = Math.max(depth - 1, 0);
      stack.push(name.replace(/\/+$/, ""));
      const p = normalizePath(stack.join("/"));
      if (p) paths.push(p);
    }
  }
  return paths;
}

export const treeConsistencyChecker: Checker = {
  name: "tree-consistency",
  description: "结构树路径必须真实存在 + 必画清单",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.treeConsistency;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";
    const ignorePrefixes = cfg.ignorePaths.map(normalizePath);
    const seen = new Set<string>();

    for (const file of cfg.files) {
      const filePath = join(rootDir, file);
      let content: string;
      try {
        content = readFileSync(filePath, "utf-8");
      } catch {
        diagnostics.push({
          code: "TREE_FILE_MISSING",
          severity,
          message: `树源文档不存在: ${file}`,
          sourcePath: filePath,
          docRef: "AGENTS.md 书写原则 8",
        });
        continue;
      }

      for (const raw of parseTreePaths(content)) {
        const p = normalizePath(raw);
        seen.add(p);
        // ignorePaths 前缀豁免
        if (ignorePrefixes.some((ig) => p === ig || p.startsWith(ig + "/"))) continue;
        if (!existsSync(join(rootDir, p))) {
          diagnostics.push({
            code: "TREE_PATH_MISSING",
            severity,
            message: `树中声明的路径不存在: ${p}（${file}）`,
            sourcePath: filePath,
            docRef: "AGENTS.md 书写原则 8",
          });
        }
      }
    }

    // 必画清单：requiredPaths 必须作为独立条目出现在树中
    for (const required of cfg.requiredPaths) {
      const r = normalizePath(required);
      if (!seen.has(r)) {
        diagnostics.push({
          code: "TREE_ENTRY_MISSING",
          severity,
          message: `必画路径未出现在树中: ${r}`,
          docRef: "AGENTS.md 书写原则 8",
        });
      }
    }

    return {
      name: "tree-consistency",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

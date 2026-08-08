// =============================================================================
// 可移植 check: removed-symbols — 已删除的代码符号必须保持删除（对齐 eve Rule 31）
// 语义：删除功能时把符号名登记进配置（声明式承诺），check 扫源码验证——
//       已删除的符号再次出现 = 复活残留（文档腐化反向：代码污染）。
//       对齐 eve guard-invariants Rule 31 "removed CLI entry points stay removed"。
// 边界：只扫活代码（src/ built-in-cli/ test/），豁免历史文档（project_develop_docs/
//       的 designs/plans/audits 是历史记录，合法提及——对齐 eve"历史提及只允许在 changelog"）。
// =============================================================================

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 豁免目录（历史记录区，合法提及已删符号） */
const IGNORED_DIRS = new Set(["project_develop_docs", "node_modules", ".git", ".mypi", "coderead", "user_data"]);

/** 豁免测试文件（测试必须引用被删符号来构造残留场景，合法） */
const TEST_FILE_RE = /\.test\.(ts|js|mjs)$/;

/** 只扫源码/文档扩展名 */
const SCAN_EXTENSIONS = new Set([".ts", ".js", ".mjs", ".cjs", ".tsx", ".md"]);

/** 递归收集可扫描文件（跳过豁免目录） */
export function collectScanFiles(rootDir: string, relDir: string, out: string[]): void {
  const dir = join(rootDir, relDir);
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue; // 隐藏目录/文件
    if (e.isDirectory()) {
      if (IGNORED_DIRS.has(e.name)) continue;
      collectScanFiles(rootDir, join(relDir, e.name), out);
    } else if (e.isFile()) {
      if (TEST_FILE_RE.test(e.name)) continue; // 测试文件豁免（构造残留场景合法）
      const ext = e.name.slice(e.name.lastIndexOf("."));
      if (SCAN_EXTENSIONS.has(ext)) out.push(join(relDir, e.name));
    }
  }
}

/**
 * 检查单个文件是否含已删符号。
 * @param content 文件内容
 * @param patterns 已删符号正则列表（RegExp 实例）
 * @returns 命中列表 {pattern, replacement, line}
 */
export function findRemovedSymbols(
  content: string,
  patterns: Array<{ pattern: RegExp; replacement: string }>,
): Array<{ replacement: string; line: number; matched: string }> {
  const hits: Array<{ replacement: string; line: number; matched: string }> = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const { pattern, replacement } of patterns) {
      pattern.lastIndex = 0;
      const m = pattern.exec(line);
      if (m) {
        hits.push({ replacement, line: i + 1, matched: m[0] });
        break; // 每行只报一次（该行第一个命中）
      }
    }
  }
  return hits;
}

export const removedSymbolsChecker: Checker = {
  name: "removed-symbols",
  description: "已删除的代码符号必须保持删除（防复活残留）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.removedSymbols;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";

    if (!cfg.enabled || cfg.items.length === 0) {
      return { name: "removed-symbols", passed: true, diagnostics };
    }

    // 编译正则（配置里是字符串模式）
    const patterns = cfg.items.map((item) => ({
      pattern: new RegExp(item.pattern),
      replacement: item.replacement ?? "",
    }));

    const files: string[] = [];
    for (const root of cfg.roots) {
      collectScanFiles(rootDir, root, files);
    }

    for (const file of files) {
      let content: string;
      try {
        content = readFileSync(join(rootDir, file), "utf-8");
      } catch {
        continue;
      }
      const hits = findRemovedSymbols(content, patterns);
      for (const h of hits) {
        const replacementNote = h.replacement ? ` — 替代: ${h.replacement}` : "";
        diagnostics.push({
          code: "REMOVED_SYMBOL_REVIVED",
          severity,
          message: `已删除的符号 "${h.matched}" 再次出现: ${file}（第 ${h.line} 行）— 已删除的符号必须保持删除${replacementNote}`,
          sourcePath: join(rootDir, file),
          docRef: "check.config.json (removedSymbols)",
        });
      }
    }

    return {
      name: "removed-symbols",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

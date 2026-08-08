// =============================================================================
// 可移植 check: 文档完整性检查
// 验证各子目录下的文档包含日期+时间和场景
// 规则从 config.dirs.docs + config.checks.docCompleteness 读取
// =============================================================================

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 日期正则：文件名以日期开头（如 YYYY-MM-DD-xxx.md） */
const DATE_IN_FILENAME = /^\d{4}-\d{2}-\d{2}/;

/** 合法日期+时间格式（YYYY-MM-DD HH:MM） */
const DATE_FORMAT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/**
 * 检查单个文档的头部（创建日期 + 场景）。
 * 共享函数：doc-completeness 与 rules 的 doc-header 规则类型共用。
 * 文件名含日期（如 YYYY-MM-DD-xxx.md）可豁免创建日期行。
 */
export function checkDocHeader(
  fileName: string,
  relPath: string,
  fullPath: string,
  requireScene: boolean,
  diagnostics: Diagnostic[],
): void {
  const content = readFileSync(fullPath, "utf-8");
  const lines = content.split("\n");

  const dateLine = lines.find((l) => l.startsWith("> 创建日期:"));
  const hasScene = lines.some((l) => l.startsWith("> 场景:"));
  const hasDateInName = DATE_IN_FILENAME.test(fileName);

  // 日期：文件名有日期或文件头有日期都算通过
  if (!dateLine && !hasDateInName) {
    diagnostics.push({
      code: "DOC_MISSING_DATE",
      severity: "error",
      message: `${relPath} 缺少创建日期 (> 创建日期:) — 文件名也不含日期`,
      sourcePath: fullPath,
      docRef: "check.config.json (docCompleteness)",
    });
  }

  // 日期格式校验：如果有日期行，必须符合 YYYY-MM-DD HH:MM
  if (dateLine) {
    const dateStr = dateLine.replace("> 创建日期:", "").trim();
    if (!DATE_FORMAT.test(dateStr)) {
      diagnostics.push({
        code: "DOC_DATE_FORMAT",
        severity: "error",
        message: `${relPath} 创建日期格式错误: "${dateStr}" — 应为 "YYYY-MM-DD HH:MM"`,
        sourcePath: fullPath,
        docRef: "check.config.json (docCompleteness)",
      });
    }
  }

  // 场景：按配置决定
  if (requireScene && !hasScene) {
    diagnostics.push({
      code: "DOC_MISSING_SCENE",
      severity: "error",
      message: `${relPath} 缺少业务场景 (> 场景:)`,
      sourcePath: fullPath,
      docRef: "check.config.json (docCompleteness)",
    });
  }
}

export const docCompletenessChecker: Checker = {
  name: "doc-completeness",
  description: "文档有创建日期(时间)+场景",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const docsDir = join(rootDir, config.dirs.docs);
    const cfg = config.checks.docCompleteness;
    const skipDirs = new Set(cfg.skipDirs);
    const skipFiles = new Set(cfg.skipFiles);

    if (!existsSync(docsDir)) {
      return {
        name: "doc-completeness",
        passed: false,
        diagnostics: [{
          code: "DOCS_DIR_MISSING",
          severity: "error",
          message: `${config.dirs.docs}/ 目录不存在`,
          docRef: "check.config.json",
        }],
      };
    }

    const entries = readdirSync(docsDir, { withFileTypes: true });

    for (const entry of entries) {
      if (skipFiles.has(entry.name)) continue;
      if (entry.name.startsWith(".")) continue;

      const fullPath = join(docsDir, entry.name);

      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        checkDirectory(entry.name, fullPath, skipDirs, skipFiles, diagnostics);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        checkFile("", entry.name, fullPath, cfg.requireScene, diagnostics);
      }
    }

    return {
      name: "doc-completeness",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

/** 递归检查子目录 */
function checkDirectory(
  dirRel: string,
  dirPath: string,
  skipDirs: Set<string>,
  skipFiles: Set<string>,
  diagnostics: Diagnostic[],
): void {
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (skipFiles.has(entry.name)) continue;
      if (entry.name.startsWith(".")) continue;

      const fullPath = join(dirPath, entry.name);
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        checkDirectory(rel, fullPath, skipDirs, skipFiles, diagnostics);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        checkFile(entry.name, rel, fullPath, true, diagnostics);
      }
    }
  } catch {
    // 跳过不可读的目录
  }
}

/** 检查单个文件（委托共享的 checkDocHeader） */
function checkFile(
  fileName: string,
  relPath: string,
  fullPath: string,
  requireScene: boolean,
  diagnostics: Diagnostic[],
): void {
  checkDocHeader(fileName, relPath, fullPath, requireScene, diagnostics);
}

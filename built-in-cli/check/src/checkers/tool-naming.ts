// =============================================================================
// 可移植 check: 工具命名规范检查
// 规则从 config.checks.toolNaming 读取
// =============================================================================

import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

export const toolNamingChecker: Checker = {
  name: "tool-naming",
  description: "工具名符合命名正则",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const toolsDir = join(rootDir, config.dirs.tools);
    const cfg = config.checks.toolNaming;
    const pattern = new RegExp(cfg.pattern);
    const excludedFiles = new Set(cfg.excludedFiles);
    const excludedDirs = new Set(cfg.excludedDirs);

    if (!existsSync(toolsDir)) {
      return {
        name: "tool-naming",
        passed: false,
        diagnostics: [{
          code: "TOOLS_DIR_MISSING",
          severity: "error",
          message: `${config.dirs.tools}/ 目录不存在`,
          docRef: "CLI Harness 标准",
        }],
      };
    }

    const entries = readdirSync(toolsDir, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (excludedDirs.has(entry.name)) continue;
        const subDir = join(toolsDir, entry.name);
        const subEntries = readdirSync(subDir, { withFileTypes: true });
        for (const sub of subEntries) {
          if (!sub.isFile() || excludedFiles.has(sub.name)) continue;
          if (!sub.name.endsWith(".ts")) continue;
          checkToolName(sub.name.replace(/\.ts$/, ""), subDir, pattern, diagnostics);
        }
        continue;
      }

      if (!entry.isFile()) continue;
      if (excludedFiles.has(entry.name)) continue;
      if (!entry.name.endsWith(".ts")) continue;

      checkToolName(entry.name.replace(/\.ts$/, ""), toolsDir, pattern, diagnostics);
    }

    return {
      name: "tool-naming",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

function checkToolName(
  name: string,
  dir: string,
  pattern: RegExp,
  diagnostics: Diagnostic[],
): void {
  if (!pattern.test(name)) {
    diagnostics.push({
      code: "TOOL_NAME_INVALID",
      severity: "error",
      message: `工具名 "${name}" 不合法 — 需要匹配 ${pattern}`,
      sourcePath: join(dir, `${name}.ts`),
      docRef: "check.config.json (toolNaming.pattern)",
    });
  }
}

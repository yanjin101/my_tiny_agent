// =============================================================================
// 可移植 check: 根目录白名单检查
// 规则从 config.checks.rootDirectory 读取
// =============================================================================

import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

export const rootDirectoryChecker: Checker = {
  name: "root-directory-whitelist",
  description: "根目录只允许白名单中的文件/目录",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.rootDirectory;
    const allowedFiles = new Set(cfg.allowedFiles);
    const allowedDirs = new Set(cfg.allowedDirs);

    let entries;
    try {
      entries = readdirSync(rootDir, { withFileTypes: true });
    } catch {
      return {
        name: "root-directory-whitelist",
        passed: false,
        diagnostics: [{
          code: "ROOT_DIR_UNREADABLE",
          severity: "error",
          message: `无法读取项目根目录: ${rootDir}`,
          sourcePath: rootDir,
        }],
      };
    }

    for (const entry of entries) {
      const name = entry.name;

      if (entry.isDirectory()) {
        if (!allowedDirs.has(name)) {
          diagnostics.push({
            code: "ROOT_DIR_UNEXPECTED_DIR",
            severity: "warning",
            message: `根目录下存在意外的目录: ${name}/`,
            sourcePath: join(rootDir, name),
            docRef: "check.config.json",
          });
        }
      } else if (entry.isFile()) {
        if (!allowedFiles.has(name)) {
          diagnostics.push({
            code: "ROOT_DIR_UNEXPECTED_FILE",
            severity: "error",
            message: `根目录下存在意外的文件: ${name}`,
            sourcePath: join(rootDir, name),
            docRef: "check.config.json",
          });
        }
      }
    }

    return {
      name: "root-directory-whitelist",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

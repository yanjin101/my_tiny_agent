// =============================================================================
// 可移植 check: hooks/{name}/hook.md 存在性 + 程序文件检查
// 规则从 config.dirs.hooks 读取
//
// v2 语义：hook 必须有执行程序——
// - 含 install.mjs → kimi-code 外部 hook（合法）
// - 含 handler.mjs → mypi 内部 hook（合法）
// - 两者皆无 → 纯文档目录，不是 hook（error）
// =============================================================================

import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

export const hooksStructureChecker: Checker = {
  name: "hooks-structure",
  description: "hooks/{name}/ 有 hook.md + 程序文件",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const hooksDir = join(rootDir, config.dirs.hooks);
    const cfg = config.checks.hooksStructure;

    if (!existsSync(hooksDir)) {
      return {
        name: "hooks-structure",
        passed: false,
        diagnostics: [{
          code: "HOOKS_DIR_MISSING",
          severity: "warning",
          message: `${config.dirs.hooks}/ 目录不存在`,
          docRef: "check.config.json",
        }],
      };
    }

    const entries = readdirSync(hooksDir, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const hookDir = join(hooksDir, entry.name);
      const hookMdPath = join(hookDir, "hook.md");
      const handlerPath = join(hookDir, "handler.mjs");
      const installPath = join(hookDir, "install.mjs");
      const hasHandler = existsSync(handlerPath);
      const hasInstall = existsSync(installPath);

      if (cfg.requireHookMd && !existsSync(hookMdPath)) {
        diagnostics.push({
          code: "HOOK_MD_MISSING",
          severity: "error",
          message: `${config.dirs.hooks}/${entry.name}/ 缺少 hook.md`,
          sourcePath: hookDir,
          docRef: "Hook 系统规范",
        });
      }

      // v2：hook 必须有执行程序（handler.mjs 或 install.mjs）
      if (!hasHandler && !hasInstall) {
        diagnostics.push({
          code: "HOOK_PROGRAM_MISSING",
          severity: "error",
          message: `${config.dirs.hooks}/${entry.name}/ 缺少执行程序（需要 handler.mjs 或 install.mjs）——纯文档目录不是 hook，应移出为 skill`,
          sourcePath: hookDir,
          docRef: "Hook 系统规范",
        });
      }
    }

    return {
      name: "hooks-structure",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

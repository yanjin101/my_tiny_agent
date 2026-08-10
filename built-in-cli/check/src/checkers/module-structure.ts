// =============================================================================
// 可移植 check: src/{module}/ 结构检查
// 规则从 config.dirs.source + config.checks.moduleStructure 读取
// =============================================================================

import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

export const moduleStructureChecker: Checker = {
  name: "module-structure",
  description: "src/{module}/ 有 types.ts + README.md + agent.md",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const srcDir = join(rootDir, config.dirs.source);
    const cfg = config.checks.moduleStructure;

    if (!existsSync(srcDir)) {
      return {
        name: "module-structure",
        passed: false,
        diagnostics: [{
          code: "SRC_DIR_MISSING",
          severity: "error",
          message: `${config.dirs.source}/ 目录不存在`,
          docRef: "check.config.json",
        }],
      };
    }

    const entries = readdirSync(srcDir, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (cfg.skipModules.includes(entry.name)) continue;

      const moduleDir = join(srcDir, entry.name);

      if (cfg.requireTypes && !existsSync(join(moduleDir, "types.ts"))) {
        diagnostics.push({
          code: "MODULE_TYPES_MISSING",
          severity: "error",
          message: `${config.dirs.source}/${entry.name}/ 缺少 types.ts`,
          sourcePath: moduleDir,
          docRef: "模块开发规范 5.1",
        });
      }

      if (cfg.requireReadme && !existsSync(join(moduleDir, "README.md"))) {
        diagnostics.push({
          code: "MODULE_README_MISSING",
          severity: "warning",
          message: `${config.dirs.source}/${entry.name}/ 缺少 README.md`,
          sourcePath: moduleDir,
          docRef: "模块开发规范 5.1",
        });
      }

      // agent.md = 模块 AI 开发指南（进模块先读；三种 md 本体论落地——拍板程序化）
      if (cfg.requireAgentMd && !existsSync(join(moduleDir, "agent.md"))) {
        diagnostics.push({
          code: "MODULE_AGENT_MD_MISSING",
          severity: "error",
          message: `${config.dirs.source}/${entry.name}/ 缺少 agent.md（模块 AI 开发指南——进模块先读；模板见 project_develop_docs/specs/modules/agent-md.md）`,
          sourcePath: moduleDir,
          docRef: "project_develop_docs/specs/modules/agent-md.md",
        });
      }
    }

    return {
      name: "module-structure",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

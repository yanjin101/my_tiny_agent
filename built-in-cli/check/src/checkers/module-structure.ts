// =============================================================================
// 可移植 check: src/{module}/ 结构检查
// 规则从 config.dirs.source + config.checks.moduleStructure 读取
// 模块名规则（用户拍板"模块名必须在 spec 有用户讨论的定义"）：
//   src/{module}/ 必须对应 {specDir}/{module}.md + spec 含用户拍板引用
// =============================================================================

import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** baseline key：module-structure/MODULE_SPEC_MISSING/{module} 或 SPEC_USER_DECISION_MISSING/{module} */
function baselineReason(config: CheckConfig, code: string, moduleName: string): string | undefined {
  return config.baseline?.[`module-structure/${code}/${moduleName}`] as string | undefined;
}

export const moduleStructureChecker: Checker = {
  name: "module-structure",
  description: "src/{module}/ 有 types.ts + README.md + agent.md + 对应 spec（模块名必须在 spec 有用户定义）",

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

      // agent.md = 模块 AI 开发指南（进模块先读；四种 md 本体论落地——拍板程序化）
      if (cfg.requireAgentMd && !existsSync(join(moduleDir, "agent.md"))) {
        diagnostics.push({
          code: "MODULE_AGENT_MD_MISSING",
          severity: "error",
          message: `${config.dirs.source}/${entry.name}/ 缺少 agent.md（模块 AI 开发指南——进模块先读；模板见 project_develop_docs/specs/modules/agent-md.md）`,
          sourcePath: moduleDir,
          docRef: "project_develop_docs/specs/modules/agent-md.md",
        });
      }

      // devlog.md = 模块过程记忆（四种 md 定位：内部主体时间维度记忆——决策/坑/演进/未决，
      // 防重开已否决决策、防重复踩坑；必要约束）
      if (cfg.requireDevlog && !existsSync(join(moduleDir, "devlog.md"))) {
        diagnostics.push({
          code: "MODULE_DEVLOG_MISSING",
          severity: "error",
          message: `${config.dirs.source}/${entry.name}/ 缺少 devlog.md（模块过程记忆——决策/坑/演进/未决四节；模板见 AGENTS.md「四种 md 文件的定位」）`,
          sourcePath: moduleDir,
          docRef: "AGENTS.md（四种 md 文件的定位）",
        });
      }

      // 模块名规则（用户拍板：模块名必须在 spec 有用户讨论的定义，不能无中生有）
      const specRel = join(cfg.specDir, `${entry.name}.md`);
      const specPath = join(rootDir, specRel);
      if (cfg.requireSpec && !existsSync(specPath)) {
        const reason = baselineReason(config, "MODULE_SPEC_MISSING", entry.name);
        diagnostics.push({
          code: "MODULE_SPEC_MISSING",
          severity: reason ? "warning" : "error",
          message: `${config.dirs.source}/${entry.name}/ 无对应 spec（${specRel}）——模块名必须在 spec 有用户讨论的定义（用户拍板）${reason ? ` [baseline 已知存量] ${reason}` : ""}`,
          sourcePath: moduleDir,
          docRef: specRel,
        });
      } else if (cfg.requireUserDecision && existsSync(specPath)) {
        // spec 决策表须含用户拍板引用（"用户"字样）——防无中生有（宽松匹配：spec 任意处含"用户"即过）
        const specText = readFileSync(specPath, "utf-8");
        if (!specText.includes("用户")) {
          const reason = baselineReason(config, "SPEC_USER_DECISION_MISSING", entry.name);
          diagnostics.push({
            code: "SPEC_USER_DECISION_MISSING",
            severity: reason ? "warning" : "error",
            message: `${specRel} 决策表无用户拍板引用（未含"用户"字样）——模块名必须在 spec 有用户讨论的定义（用户拍板）${reason ? ` [baseline 已知存量] ${reason}` : ""}`,
            sourcePath: specPath,
            docRef: specRel,
          });
        }
      }
    }

    return {
      name: "module-structure",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

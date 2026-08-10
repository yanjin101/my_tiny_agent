// =============================================================================
// 可移植 check: agent-md-rules — 模块 agent.md 规则（size + freshness）
// 语义：agent.md = 模块 AI 开发指南（进模块先读；三种 md 本体论落地，project_develop_docs/specs/modules/agent-md.md）。
//   浓缩 = 价值：≤maxLines 行 + 热路径规则 ≤maxRules 条（防膨胀——复用坑记录分流纪律）。
//   引用真实存在：agent.md 引用的相对路径（src/... / project_develop_docs/... / .agents/...）必须存在
//   （防腐化——agent.md 写旧比没有更糟，文档腐化坑反复踩）。
// 扫描：config.dirs（相对 root 的目录，递归 .md 中文件名 = agent.md）。
// =============================================================================

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 热路径规则行：`1. xxx` 或 `- 1. xxx` 编号规则（模板"开发纪律"节） */
const RULE_RE = /^\s*(?:-\s*)?\d+\.\s+/;
/** 相对路径引用：反引号内 `src/...` / `project_develop_docs/...` / `.agents/...` / `built-in-cli/...`（不含 node_modules） */
const PATH_REF_RE = /`((?:src|project_develop_docs|\.agents|built-in-cli)\/[\w./-]+)`/g;

/** 递归收集目录下所有 agent.md */
function collectAgentMds(dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      collectAgentMds(full, out);
    } else if (e.name === "agent.md") {
      out.push(full);
    }
  }
  return out;
}

export const agentMdRulesChecker: Checker = {
  name: "agent-md-rules",
  description: "模块 agent.md：≤maxLines 行 + 热路径规则 ≤maxRules 条 + 引用路径真实存在",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.agentMdRules;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";

    const files: string[] = [];
    for (const dir of cfg.dirs) {
      files.push(...collectAgentMds(join(rootDir, dir)));
    }

    for (const file of files) {
      let content: string;
      try {
        content = readFileSync(file, "utf-8");
      } catch {
        continue;
      }
      const lines = content.replace(/\n$/, "").split("\n"); // 尾随换行不算行（60 内容行 + \n = 60，不误报）
      const relPath = file.replace(/\\/g, "/").replace(rootDir.replace(/\\/g, "/") + "/", "");

      // size：行数上限
      if (lines.length > cfg.maxLines) {
        diagnostics.push({
          code: "AGENT_MD_TOO_LONG",
          severity,
          message: `agent.md 超 ${cfg.maxLines} 行（${relPath}: ${lines.length} 行）— 浓缩 = 价值，超长 = 没提炼（退回重写）`,
          sourcePath: file,
          docRef: "project_develop_docs/specs/modules/agent-md.md（约束）",
        });
      }

      // size：热路径规则条数上限（开发纪律节，非全文件）
      let ruleCount = 0;
      let inDiscipline = false;
      for (const line of lines) {
        if (/^##\s*开发纪律/.test(line)) inDiscipline = true;
        else if (/^##\s/.test(line) && inDiscipline) break;
        if (inDiscipline && RULE_RE.test(line)) ruleCount++;
      }
      if (ruleCount > cfg.maxRules) {
        diagnostics.push({
          code: "AGENT_MD_TOO_MANY_RULES",
          severity,
          message: `agent.md 开发纪律超 ${cfg.maxRules} 条（${relPath}: ${ruleCount} 条）— 热路径规则防膨胀（复用坑记录分流纪律）`,
          sourcePath: file,
          docRef: "project_develop_docs/specs/modules/agent-md.md（约束）",
        });
      }

      // freshness：引用路径真实存在（反引号内相对路径——文件或目录均可，文档地图指向目录合法）
      for (const m of content.matchAll(PATH_REF_RE)) {
        const ref = m[1]!;
        const abs = join(rootDir, ref);
        if (!existsSync(abs) || (!statSync(abs).isFile() && !statSync(abs).isDirectory())) {
          diagnostics.push({
            code: "AGENT_MD_STALE_REF",
            severity,
            message: `agent.md 引用路径不存在（${relPath}: ${ref}）— agent.md 写旧比没有更糟，更新引用或删行`,
            sourcePath: file,
            docRef: "project_develop_docs/specs/modules/agent-md.md（check 三项）",
          });
        }
      }
    }

    return {
      name: "agent-md-rules",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

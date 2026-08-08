// =============================================================================
// 可移植 check: project-name-consistency — 文档自称用 mypi（原项目名）提示
// 语义：本项目是 my_tiny_agent，mypi 是原项目（参考源）名。文档里用 "mypi" 自称
//       （如 skill 描述"mypi 研究报告规范"、AGENTS.md 标题"mypi Agent 工作指南"）
//       会误导新 agent/人（以为项目叫 mypi）。但很多 "mypi" 是合理引用：
//       MYPI_REF（参考源标注）/ @mypi/check（包名）/ .mypi（存储目录）/ mypi-hooks（目录名）/
//       "参考源"（参考源标注上下文）。因此产出 warning + hint（提示核实是否应为本项目名），
//       非 error——"该不该改"是 agent 判断（自称 → 本项目；参考源引用 → 保留）。
// 依据：2026-08-09 用户拍板（"mypi 是原项目的名字，对新项目是参考，使用 mypi 是否合适"）。
// =============================================================================

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 匹配 legacy 名（如 mypi——默认大小写不敏感，MYPI_REF 也命中，靠行级豁免） */
function legacyRe(name: string): RegExp {
  return new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

/** 递归收集 .md 文件（目录）+ 文件直收 */
function collectMdFiles(rootDir: string, target: string): string[] {
  const full = join(rootDir, target);
  try {
    const st = statSync(full);
    if (st.isFile()) return [target];
  } catch {
    return [];
  }
  // 目录：递归 .md
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    let entries: ReturnType<typeof readdirSync>;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory() && e.name === "archive") continue; // 历史归档不查（历史语境）
      const relPath = rel.length > 0 ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        walk(join(dir, e.name), relPath);
      } else if (e.isFile() && e.name.endsWith(".md")) {
        out.push(relPath);
      }
    }
  };
  walk(full, target.replace(/\/+$/, ""));
  return out;
}

export const projectNameConsistencyChecker: Checker = {
  name: "project-name-consistency",
  description: "文档自称用 mypi（原项目名）提示——本项目是 my_tiny_agent，mypi 仅参考源标注",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.projectNameConsistency;
    const severity = cfg.severity === "error" ? "error" : "warning";
    const legacy = cfg.legacyName ?? "mypi";
    const expected = cfg.expectedName ?? "本项目";
    const re = legacyRe(legacy);
    const ignores = (cfg.ignorePatterns ?? []).map((p) => new RegExp(p));

    for (const target of cfg.files) {
      for (const file of collectMdFiles(rootDir, target)) {
        let content: string;
        try {
          content = readFileSync(join(rootDir, file), "utf-8");
        } catch {
          continue;
        }
        const lines = content.split("\n");
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]!;
          if (!re.test(line)) continue;
          // 行级豁免：含参考源标注/包名/目录名/参考源上下文 → 跳过（合理引用）
          if (ignores.some((ig) => ig.test(line))) continue;
          diagnostics.push({
            code: "LEGACY_NAME_SELF_REFERENCE",
            severity,
            message: `文档自称用 "${legacy}"（原项目名）: ${file}:${i + 1} — 本项目是 ${expected}，mypi 仅参考源标注（MYPI_REF）`,
            sourcePath: join(rootDir, file),
            docRef: "AGENTS.md（参考源约定：mypi 是原项目，本项目按参考源 = MYPI_REF 标注）",
            hint: `建议改为"本项目"（自称语境）或标注参考源（如"参考源 = MYPI_REF"）；若确为历史/参考源引用可忽略本提示`,
          });
        }
      }
    }

    return {
      name: "project-name-consistency",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

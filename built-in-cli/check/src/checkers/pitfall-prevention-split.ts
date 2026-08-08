// =============================================================================
// 可移植 check: 坑记录预防分流检查（pitfall-prevention-split）
// 方法论（AGENTS.md"踩坑闭环 = 预防分流"）：
//   坑记录是事后案例（append 无妨，仅追溯）；坑的"预防"必须分流到可执行处——
//   能代码化 → check（🔒）/ 高频行为纪律 → agent.md（📖）/ 低频 → 案例留档。
// 本规则强制：
//   1. 每个"坑 N"节必须有"预防"字段（error——硬伤：坑没有预防 = 可能重犯）
//   2. 预防字段/节内有分流去向标注 🔒 / 📖 / 案例 / 已固化 / 已提炼 / 分流
//      （warning——存量坑未标是历史欠账，提示逐步补标；新坑未标应补）
// 规则从 config.checks.pitfallPreventionSplit.dirs 读取（相对 root 的目录列表）。
// =============================================================================

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 坑文件：文件名含 pitfall（pitfalls.md / frontend-pitfalls-*.md 等） */
const PITFALL_FILE = /pitfall/i;

/** 坑节标题行：## 坑 1 / ## 坑 65（标题）/ 坑 1：/ # 坑 1（排除"坑 51-53"合并标题——数字后跟 - 不是独立坑节） */
const PITFALL_SECTION = /^#{1,4}\s*坑\s*\d+(?![-\d])[:：)）(（\s]|^坑\s*\d+(?![-\d])[:：]/m;

/** 预防字段（- **预防**：… / - **预防（元规则）**：…——容忍括号变体） */
const PREVENTION_FIELD = /\*\*预防/;

/** 分流去向标注（预防是否已分流到可执行处；🔒=check 固化 / 📖=agent.md 规则 / 案例=留档） */
const SPLIT_MARKS = ["🔒", "📖", "案例", "已固化", "已提炼", "分流"];

export const pitfallPreventionSplitChecker: Checker = {
  name: "pitfall-prevention-split",
  description: "坑记录必须有预防且标注分流去向（🔒 check / 📖 agent.md / 案例）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.pitfallPreventionSplit;
    const requireSplitMark = cfg.requireSplitMark ?? true;

    for (const dirRel of cfg.dirs ?? []) {
      const dir = join(rootDir, dirRel);
      if (!existsSync(dir)) continue;
      walkPitfallFiles(dir, dirRel, rootDir, requireSplitMark, diagnostics);
    }

    return {
      name: "pitfall-prevention-split",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

/** 递归收集坑文件并逐文件检查 */
function walkPitfallFiles(
  dir: string,
  dirRel: string,
  rootDir: string,
  requireSplitMark: boolean,
  diagnostics: Diagnostic[],
): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // 不可读目录跳过
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkPitfallFiles(full, `${dirRel}/${entry.name}`, rootDir, requireSplitMark, diagnostics);
    } else if (entry.isFile() && entry.name.endsWith(".md") && PITFALL_FILE.test(entry.name)) {
      checkPitfallFile(full, `${dirRel}/${entry.name}`, rootDir, requireSplitMark, diagnostics);
    }
  }
}

/** 检查单个坑文件：分割"坑 N"节，逐节校验预防 + 分流标注 */
function checkPitfallFile(
  fullPath: string,
  relPath: string,
  rootDir: string,
  requireSplitMark: boolean,
  diagnostics: Diagnostic[],
): void {
  let content: string;
  try {
    content = readFileSync(fullPath, "utf-8");
  } catch {
    return;
  }
  const lines = content.split("\n");

  // 按坑节标题分割
  const sections: Array<{ title: string; start: number; lines: string[] }> = [];
  let cur: { title: string; start: number; lines: string[] } | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (PITFALL_SECTION.test(lines[i])) {
      if (cur) sections.push(cur);
      cur = { title: lines[i].trim().slice(0, 60), start: i + 1, lines: [] };
    } else if (cur) {
      cur.lines.push(lines[i]);
    }
  }
  if (cur) sections.push(cur);

  for (const sec of sections) {
    const body = sec.lines.join("\n");
    // 1) 必须有预防字段（error——硬伤）
    if (!PREVENTION_FIELD.test(body)) {
      diagnostics.push({
        code: "PITFALL_NO_PREVENTION",
        severity: "error",
        message: `${relPath}:${sec.start} ${sec.title} 缺少"预防"字段 — 坑必须写预防（否则可能重犯），并按分流去向标注（🔒/📖/案例）`,
        sourcePath: fullPath,
        docRef: "AGENTS.md 硬规则 pitfall-prevention-split",
      });
      continue;
    }
    // 2) 预防需有分流去向标注（warning——存量欠账提示补标）
    if (requireSplitMark && !SPLIT_MARKS.some((m) => body.includes(m))) {
      diagnostics.push({
        code: "PITFALL_NO_SPLIT_MARK",
        severity: "warning",
        message: `${relPath}:${sec.start} ${sec.title} 预防未标注分流去向 — 补标注：🔒（check 固化）/ 📖（agent.md 规则）/ 案例（低频留档）`,
        sourcePath: fullPath,
        docRef: "AGENTS.md 核心原则 踩坑闭环 = 预防分流",
      });
    }
  }
}

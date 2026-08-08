// =============================================================================
// 可移植 check: analysis-pending — 待外部主体分析登记（hint 驱动确认闭环）
// 语义：具体问题具体分析（如坑预防分流）中暴露"可代码化但未固化"的欠账时，
//       Agent 登记到模块内落盘文件（🔲 待分析）——本 check 扫描该文件，发现
//       待分析项 → 发 info hint（不阻断、不累计 warning），提醒外部主体介入
//       语义判断；外部主体决策后改 ✅ 已确认 + 填写决策 → check 读到无待分析
//       项 → hint 消除（闭环完成）。
// 分工（确定性工程 × Agent 混合驱动）：
//   - check：确定性提醒（有待办）+ 确认闭环（读标志位）——不做语义判断
//   - 外部主体（人/agent）：介入具体分析（要不要加 check / 怎么处理）
// 规则从 config.checks.analysisPending.files 读取（相对 root 的登记文件列表）。
// =============================================================================

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 待分析项：表格数据行（| 开头）且状态列含 🔲（头部说明文字不算，避免误报） */
const PENDING_LINE = (l: string): boolean => l.trim().startsWith("|") && l.includes("🔲");

export const analysisPendingChecker: Checker = {
  name: "analysis-pending",
  description: "待外部主体分析登记：🔲 待分析 → info hint 提醒介入；外部主体落盘 ✅ 后消除",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.analysisPending;
    if (!cfg?.enabled) {
      return { name: "analysis-pending", passed: true, diagnostics: [] };
    }

    for (const f of cfg.files ?? []) {
      const full = join(rootDir, f);
      let content: string;
      try {
        content = readFileSync(full, "utf-8");
      } catch {
        continue; // 登记文件不存在 = 无待分析项
      }
      const pending = content
        .split("\n")
        .filter(PENDING_LINE)
        .map((l) => l.trim().split("|").slice(1, 3).join("|").trim().slice(0, 80)); // ID|来源
      if (pending.length === 0) continue;

      diagnostics.push({
        code: "ANALYSIS_PENDING",
        severity: "info",
        message: `${f} 有 ${pending.length} 项待外部主体分析（🔲）: ${pending.slice(0, 3).join(" / ")}`,
        sourcePath: full,
        docRef: "check.config.json (analysisPending)",
        hint:
          "外部主体（人/agent）介入具体分析（是否加 check / 豁免 / 其他），把登记行状态改为 ✅ 已确认 + 填写决策，本 hint 即消除。check 不做语义判断。",
      });
    }

    return { name: "analysis-pending", passed: true, diagnostics };
  },
};

// =============================================================================
// project-check: JSON 输出格式
// =============================================================================

import type { CheckResult, CheckSummary } from "../types.ts";
import { buildWarningNotice } from "./text.ts";

/**
 * 将检查结果格式化为 JSON 并写入 stdout。
 * @param warningThreshold warning 超阈值时输出 notice 提示（<=0 关闭）
 */
export function formatJson(results: CheckResult[], warningThreshold = 10): void {
  const summary: CheckSummary = results.reduce(
    (acc, r) => {
      acc.total++;
      if (r.passed) acc.passed++;
      for (const d of r.diagnostics) {
        if (d.severity === "error") acc.errors++;
        if (d.severity === "warning") acc.warnings++;
        if (d.severity === "info") acc.infos++;
      }
      return acc;
    },
    { total: 0, passed: 0, warnings: 0, errors: 0, infos: 0 },
  );

  const status = summary.errors > 0 ? "error" : "ok";

  const notice = buildWarningNotice(summary.warnings, warningThreshold);

  const output = {
    status,
    checks: results.map((r) => ({
      name: r.name,
      passed: r.passed,
      diagnostics: r.diagnostics,
    })),
    summary,
    ...(notice ? { notice } : {}),
  };

  console.log(JSON.stringify(output, null));
}

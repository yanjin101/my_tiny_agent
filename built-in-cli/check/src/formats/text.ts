// =============================================================================
// project-check: 终端可读输出格式
// =============================================================================

import type { CheckResult } from "../types.ts";

const PREFIX = {
  ok: "[OK]",
  info: "[INFO]",
  warning: "[WARN]",
  error: "[ERROR]",
} as const;

/** warning 超阈值提示消息 */
export function buildWarningNotice(warnings: number, threshold: number): string | null {
  if (threshold <= 0 || warnings < threshold) return null;
  return `⚠️ warning 达 ${warnings} 条（阈值 ${threshold}）：warning 累积会掩盖真实问题、后续难以溯源修复，且每条都消耗 token 阅读。建议优先修复 warning 后再继续。`;
}

/**
 * 将检查结果格式化为终端可读文本并打印。
 * 按严重度排序：error → warning → ok。
 * @param warningThreshold warning 超阈值时输出提示（<=0 关闭）
 */
export function formatText(results: CheckResult[], warningThreshold = 10): void {
  const flat: Array<{ severity: "ok" | "info" | "warning" | "error"; line: string; hint?: string }> = [];

  for (const result of results) {
    if (result.diagnostics.length === 0) {
      flat.push({ severity: "ok", line: `${PREFIX.ok}    ${result.name} — 通过` });
      continue;
    }

    for (const d of result.diagnostics) {
      const source = d.sourcePath ? ` (${d.sourcePath})` : "";
      const doc = d.docRef ? `  [doc: ${d.docRef}]` : "";
      flat.push({
        severity: d.severity,
        line: `${PREFIX[d.severity]}  ${d.message}${source}${doc}`,
        hint: d.hint,
      });
    }

    if (result.passed) {
      flat.push({ severity: "ok", line: `${PREFIX.ok}    ${result.name} — 通过` });
    }
  }

  // 排序：error → warning → info → ok
  const order: Record<string, number> = { error: 0, warning: 1, info: 2, ok: 3 };
  flat.sort((a, b) => order[a.severity] - order[b.severity]);

  for (const { line, hint } of flat) {
    console.log(line);
    if (hint) console.log(`        💡 ${hint}`);
  }

  // 汇总
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const errors = flat.filter((f) => f.severity === "error").length;
  const warnings = flat.filter((f) => f.severity === "warning").length;
  const infos = flat.filter((f) => f.severity === "info").length;

  console.log(`\n检查结果: ${total} 项检查，${passed} 通过，${errors} 错误，${warnings} 警告，${infos} 提示`);

  const notice = buildWarningNotice(warnings, warningThreshold);
  if (notice) console.log(notice);
}

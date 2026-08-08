// =============================================================================
// 可移植 check: enum-doc-coverage — 代码枚举值必须被文档说明覆盖
// 语义：TS 联合类型（如 SpanKind）是"事实源"，文档（如 README 语义表）是它的说明。
// 新增枚举值忘更新文档 = 文档腐化（agent 读文档不知道新值存在）。
// 检查：解析 source 中 `type X = "a" | "b" | ...` 的全部值 → 每个值须以引号/反引号
//       包裹形式出现在 docs 中。未覆盖 → error（配置驱动，可在任意项目用）。
// 方向：doc-reference-freshness 是"文档引用 → 代码必须存在"；本检查是反向——
//       "代码定义 → 文档必须说明"（两者互补）。
// =============================================================================

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 解析 `export type X = "a" | "b" | ...`（支持单行/多行、有/无分号结尾），返回枚举值集合 */
export function extractEnumValues(sourceContent: string, typeName: string): string[] {
  // 匹配 `export type <name> = "a" | "b" | ...`（值之间允许换行与空白；分号可选）
  const re = new RegExp(
    `export\\s+type\\s+${typeName}\\s*=\\s*([^;\\n]+(?:\\n[^;\\n]+)*)`,
  );
  const m = re.exec(sourceContent);
  if (!m) return [];
  const values: string[] = [];
  const valueRe = /"([^"]+)"/g;
  let vm: RegExpExecArray | null;
  while ((vm = valueRe.exec(m[1])) !== null) {
    values.push(vm[1]);
  }
  return values;
}

/** 检查单个枚举值是否以引号/反引号包裹形式出现在文档中 */
export function isValueDocumented(docContent: string, value: string): boolean {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`["\`]${escaped}["\`]`);
  return re.test(docContent);
}

export const enumDocCoverageChecker: Checker = {
  name: "enum-doc-coverage",
  description: "代码枚举值必须被文档说明覆盖",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.enumDocCoverage;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";

    for (const item of cfg.items) {
      const sourcePath = join(rootDir, item.source);
      let sourceContent: string;
      try {
        sourceContent = readFileSync(sourcePath, "utf-8");
      } catch {
        diagnostics.push({
          code: "ENUM_SRC_MISSING",
          severity,
          message: `枚举源文件不存在: ${item.source}`,
          sourcePath,
          docRef: "check.config.json (enumDocCoverage)",
        });
        continue;
      }

      const values = extractEnumValues(sourceContent, item.typeName);
      if (values.length === 0) {
        diagnostics.push({
          code: "ENUM_PARSE_FAIL",
          severity,
          message: `未能从 ${item.source} 解析类型 ${item.typeName} 的枚举值（期望 \`export type ${item.typeName} = "a" | "b" | ...\`）`,
          sourcePath,
          docRef: "check.config.json (enumDocCoverage)",
        });
        continue;
      }

      for (const doc of item.docs) {
        const docPath = join(rootDir, doc);
        let docContent: string;
        try {
          docContent = readFileSync(docPath, "utf-8");
        } catch {
          diagnostics.push({
            code: "ENUM_DOC_MISSING",
            severity,
            message: `枚举说明文档不存在: ${doc}（${item.typeName}）`,
            sourcePath: docPath,
            docRef: "check.config.json (enumDocCoverage)",
          });
          continue;
        }

        const missing = values.filter((v) => !isValueDocumented(docContent, v));
        if (missing.length > 0) {
          diagnostics.push({
            code: "ENUM_DOC_COVERAGE",
            severity,
            message: `${item.typeName} 的枚举值未被 ${doc} 说明: ${missing.join(", ")} — 新增枚举值必须同步文档（语义表）`,
            sourcePath: sourcePath,
            docRef: "check.config.json (enumDocCoverage)",
          });
        }
      }
    }

    return {
      name: "enum-doc-coverage",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

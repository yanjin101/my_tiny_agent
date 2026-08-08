// =============================================================================
// 可移植 check: doc-order — 平铺 spec/design/plan 时序（R3）
// 语义：project_develop_docs 平铺文档（非 src/ 模块配套）也要满足
//   spec ≤ design ≤ plan（创建时间）。
//   workflow-completeness 只查 src/ 模块的配套时序；本检查项覆盖平铺文档。
// 时序倒挂：spec 创建时间 > design 或 design > plan → DOC_ORDER_VIOLATION。
// baseline 支持（key: doc-order/DOC_ORDER_VIOLATION/<type>/<module>，命中降级 warning）。
// =============================================================================

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 非模块 spec（跳过） */
const EXCLUDED_SPECS = new Set(["README.md", "product.md", "PRODUCT_GOAL.md"]);

/** 从文件内容解析 > 创建日期: 行的时间戳 */
function parseDocTime(filePath: string): number | null {
  try {
    const content = readFileSync(filePath, "utf-8");
    const line = content.split("\n").find((l) => l.startsWith("> 创建日期:"));
    if (!line) return null;
    const dateStr = line.replace("> 创建日期:", "").trim();
    const ts = Date.parse(dateStr.replace(" ", "T"));
    return isNaN(ts) ? null : ts;
  } catch {
    return null;
  }
}

/** 收集 spec 模块名：specs/ 平铺 + specs/modules/ 子目录 */
function collectSpecModules(specsDir: string): string[] {
  const modules = new Set<string>();
  let entries;
  try {
    entries = readdirSync(specsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    if (e.isFile() && e.name.endsWith(".md") && !EXCLUDED_SPECS.has(e.name)) {
      modules.add(e.name.slice(0, -3));
    }
  }
  const modulesSub = join(specsDir, "modules");
  if (existsSync(modulesSub)) {
    for (const e of readdirSync(modulesSub, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith(".md")) modules.add(e.name.slice(0, -3));
    }
  }
  return [...modules];
}

/** 查找模块 plan：plans/ 下文件名包含模块名的第一个 */
function findPlan(plansDir: string, moduleName: string): string | null {
  if (!existsSync(plansDir)) return null;
  const files = readdirSync(plansDir);
  const match = files.find((f) => f.endsWith(".md") && f.includes(moduleName));
  return match ? join(plansDir, match) : null;
}

export const docOrderChecker: Checker = {
  name: "doc-order",
  description: "平铺 spec/design/plan 时序（spec ≤ design ≤ plan）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.docOrder;
    const specsDir = join(rootDir, cfg.specsDir);
    const designsDir = join(rootDir, cfg.designsDir);
    const plansDir = join(rootDir, cfg.plansDir);

    if (!existsSync(specsDir)) {
      return {
        name: "doc-order",
        passed: true,
        diagnostics: [{
          code: "SPECS_DIR_MISSING",
          severity: "warning",
          message: `specs 目录不存在: ${cfg.specsDir}`,
          sourcePath: specsDir,
          docRef: "check.config.json (docOrder)",
        }],
      };
    }

    for (const moduleName of collectSpecModules(specsDir)) {
      // spec 路径：specs/{x}.md 或 specs/modules/{x}.md
      const specFlat = join(specsDir, `${moduleName}.md`);
      const specNested = join(specsDir, "modules", `${moduleName}.md`);
      const specPath = existsSync(specFlat) ? specFlat : specNested;
      const designPath = join(designsDir, `${moduleName}.md`);
      const planPath = findPlan(plansDir, moduleName);

      const specTime = existsSync(specPath) ? parseDocTime(specPath) : null;
      const designTime = existsSync(designPath) ? parseDocTime(designPath) : null;
      const planTime = planPath ? parseDocTime(planPath) : null;

      // 时序配对：spec ≤ design ≤ plan（两者都存在才比较）
      const violations: { type: string; message: string }[] = [];
      if (specTime !== null && designTime !== null && specTime > designTime) {
        violations.push({
          type: "design-before-spec",
          message: `${moduleName}：design（${designPath}）时间早于 spec（${specPath}）`,
        });
      }
      if (designTime !== null && planTime !== null && designTime > planTime) {
        violations.push({
          type: "plan-before-design",
          message: `${moduleName}：plan（${planPath}）时间早于 design（${designPath}）`,
        });
      }

      for (const v of violations) {
        const baselineKey = `doc-order/DOC_ORDER_VIOLATION/${v.type}/${moduleName}`;
        const baselineReason = config.baseline[baselineKey];
        diagnostics.push({
          code: "DOC_ORDER_VIOLATION",
          severity: baselineReason ? "warning" : "error",
          message: baselineReason
            ? `${v.message} — [baseline 已知存量] ${baselineReason}`
            : `${v.message} — [新违规] 若属历史遗留，登记到 baseline（只减不增）`,
          sourcePath: v.type === "design-before-spec" ? designPath : planPath,
          docRef: "project_develop_docs/README.md（时序约束）",
        });
      }
    }

    return {
      name: "doc-order",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

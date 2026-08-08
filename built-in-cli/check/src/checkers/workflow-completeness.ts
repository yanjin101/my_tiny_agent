// =============================================================================
// 可移植 check: 模块开发文档完整性 + 时序校验
// 规则从 config.dirs + config.checks.workflowCompleteness 读取
// =============================================================================

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 从文件内容中解析 > 创建日期: 行的时间戳 */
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

/** 查找模块 design：designs/{module}.md（平铺）或 designs/{module}/（子目录，取 architecture.md 或首个 .md） */
function findDesign(designsDir: string, moduleName: string): string | null {
  const flat = join(designsDir, `${moduleName}.md`);
  if (existsSync(flat)) return flat;
  const sub = join(designsDir, moduleName);
  if (existsSync(sub)) {
    const arch = join(sub, "architecture.md");
    if (existsSync(arch)) return arch;
    try {
      const entries = readdirSync(sub);
      const md = entries.find((f) => f.endsWith(".md") && f !== "README.md");
      if (md) return join(sub, md);
    } catch {
      return null;
    }
  }
  return null;
}

export const workflowCompletenessChecker: Checker = {
  name: "workflow-completeness",
  description: "模块有 spec/design/plan 且时序正确",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const srcDir = join(rootDir, config.dirs.source);
    const docsRoot = join(rootDir, config.dirs.docs);
    const specsDir = join(docsRoot, "specs");
    const designsDir = join(docsRoot, "designs");
    const plansDir = join(docsRoot, "plans");
    const cfg = config.checks.workflowCompleteness;

    if (!existsSync(srcDir)) {
      return {
        name: "workflow-completeness",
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

      const moduleName = entry.name;

      // 查找 spec
      let specPath: string | null = null;
      if (cfg.requireSpec) {
        const specPath1 = join(specsDir, `${moduleName}.md`);
        const specPath2 = join(specsDir, "modules", `${moduleName}.md`);
        if (existsSync(specPath1)) specPath = specPath1;
        else if (existsSync(specPath2)) specPath = specPath2;
      }

      // 查找 design
      const designPath = findDesign(designsDir, moduleName) ?? join(designsDir, `${moduleName}.md`);
      const hasDesign = cfg.requireDesign && existsSync(designPath);

      // 查找 plan（含归档：plan 完成后移入 archive/，仍是模块的配套 plan）
      const planPath = cfg.requirePlan ? findPlan(plansDir, moduleName) : null;

      // 模块 README（代码创建时间）
      const readmePath = join(srcDir, moduleName, "README.md");
      const hasReadme = existsSync(readmePath);

      // ---- 文件存在性检查（warning） ----

      if (cfg.requireSpec && !specPath) {
        diagnostics.push({
          code: "MODULE_MISSING_SPEC",
          severity: "warning",
          message: `${config.dirs.source}/${moduleName}/ 缺少配套 spec（specs/${moduleName}.md 或 specs/modules/${moduleName}.md）`,
          sourcePath: join(specsDir, `${moduleName}.md`),
          docRef: "模块开发规范",
        });
      }

      if (cfg.requireDesign && !hasDesign) {
        diagnostics.push({
          code: "MODULE_MISSING_DESIGN",
          severity: "warning",
          message: `${config.dirs.source}/${moduleName}/ 缺少配套 design（designs/${moduleName}.md）`,
          sourcePath: designPath,
          docRef: "模块开发规范",
        });
      }

      if (cfg.requirePlan && !planPath) {
        diagnostics.push({
          code: "MODULE_MISSING_PLAN",
          severity: "warning",
          message: `${config.dirs.source}/${moduleName}/ 缺少配套 plan（plans/ 下文件名包含 "${moduleName}" 的文件）`,
          docRef: "模块开发规范",
        });
      }

      // ---- 时序校验（baseline 命中 → warning；未命中 → error） ----

      if (cfg.checkOrder) {
        const specTime = specPath ? parseDocTime(specPath) : null;
        const designTime = hasDesign ? parseDocTime(designPath) : null;
        // 归档 plan 只满足存在性，不参与时序（archive/ 约定：归档后不再参与时序检查）
        const planArchived = planPath !== null && planPath.split(/[\\/]/).includes("archive");
        const planTime = planPath && !planArchived ? parseDocTime(planPath) : null;
        const readmeTime = hasReadme ? parseDocTime(readmePath) : null;

        const orderViolations: { type: string; sourcePath: string; message: string }[] = [];

        if (specTime !== null && designTime !== null && designTime < specTime) {
          orderViolations.push({
            type: "design-before-spec",
            sourcePath: designPath,
            message: `${config.dirs.source}/${moduleName}/ design 时间早于 spec 时间 — 应 spec → design → plan → implement`,
          });
        }

        if (designTime !== null && planTime !== null && planTime < designTime) {
          orderViolations.push({
            type: "plan-before-design",
            sourcePath: planPath,
            message: `${config.dirs.source}/${moduleName}/ plan 时间早于 design 时间 — 应 spec → design → plan → implement`,
          });
        }

        if (planTime !== null && readmeTime !== null && readmeTime < planTime) {
          orderViolations.push({
            type: "readme-before-plan",
            sourcePath: readmePath,
            message: `${config.dirs.source}/${moduleName}/ 代码创建时间（README）早于 plan 时间 — 应先写 plan 再写代码`,
          });
        }

        // baseline：命中 → warning（已知存量）；未命中 → error（新违规）
        for (const v of orderViolations) {
          const baselineKey = baselineKeyFor(moduleName, v.type);
          const baselineReason = config.baseline[baselineKey];
          diagnostics.push({
            code: "MODULE_WRONG_ORDER",
            severity: baselineReason ? "warning" : "error",
            message: baselineReason
              ? `${v.message} — [baseline 已知存量] ${baselineReason}`
              : `${v.message} — [新违规] 若属历史遗留，登记到 baseline（只减不增）`,
            sourcePath: v.sourcePath,
            docRef: "模块开发规范",
          });
        }
      }
    }

    // baseline 失效检查：登记的违规已不存在 → 提醒删除（只减不增契约）
    for (const key of Object.keys(config.baseline)) {
      const parsed = parseBaselineKey(key);
      if (!parsed) continue;
      const { moduleName, type } = parsed;
      const srcModule = join(srcDir, moduleName);
      if (!existsSync(srcModule)) continue;

      const specPath = findSpec(specsDir, moduleName);
      const designPath = findDesign(designsDir, moduleName) ?? join(designsDir, `${moduleName}.md`);
      const planPath = findPlan(plansDir, moduleName);
      const readmePath = join(srcModule, "README.md");
      const hasDesign = existsSync(designPath);
      const hasReadme = existsSync(readmePath);

      const specTime = specPath ? parseDocTime(specPath) : null;
      const designTime = hasDesign ? parseDocTime(designPath) : null;
      // 归档 plan 不参与时序（同主检查：archive/ 约定）
      const planArchived = planPath !== null && planPath.split(/[\\/]/).includes("archive");
      const planTime = planPath && !planArchived ? parseDocTime(planPath) : null;
      const readmeTime = hasReadme ? parseDocTime(readmePath) : null;

      const stillViolated = checkOrderViolation(type, specTime, designTime, planTime, readmeTime);
      if (!stillViolated) {
        diagnostics.push({
          code: "BASELINE_STALE",
          severity: "warning",
          message: `baseline 条目 "${key}" 已失效（${moduleName} 时序已正确）— 应删除该条目（baseline 只减不增）`,
          docRef: "check 规范（baseline）",
        });
      }
    }

    return {
      name: "workflow-completeness",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

// =============================================================================
// Baseline 辅助
// =============================================================================

/** baseline key：<checker>/<code>/<type>/<module> */
function baselineKeyFor(moduleName: string, type: string): string {
  return `workflow-completeness/MODULE_WRONG_ORDER/${type}/${moduleName}`;
}

/** 解析 baseline key，返回模块名与倒挂类型 */
function parseBaselineKey(key: string): { moduleName: string; type: string } | null {
  const parts = key.split("/");
  if (parts.length < 4) return null;
  if (parts[0] !== "workflow-completeness" || parts[1] !== "MODULE_WRONG_ORDER") return null;
  return { moduleName: parts[3], type: parts[2] };
}

/** 判断某种时序倒挂是否仍存在 */
function checkOrderViolation(
  type: string,
  specTime: number | null,
  designTime: number | null,
  planTime: number | null,
  readmeTime: number | null,
): boolean {
  if (type === "design-before-spec") {
    return specTime !== null && designTime !== null && designTime < specTime;
  }
  if (type === "plan-before-design") {
    return designTime !== null && planTime !== null && planTime < designTime;
  }
  if (type === "readme-before-plan") {
    return planTime !== null && readmeTime !== null && readmeTime < planTime;
  }
  return false;
}

/** 查找模块 spec（与主循环一致的查找逻辑） */
function findSpec(specsDir: string, moduleName: string): string | null {
  const p1 = join(specsDir, `${moduleName}.md`);
  const p2 = join(specsDir, "modules", `${moduleName}.md`);
  if (existsSync(p1)) return p1;
  if (existsSync(p2)) return p2;
  return null;
}

/** 查找模块 plan（与主循环一致的查找逻辑） */
function findPlan(plansDir: string, moduleName: string): string | null {
  if (!existsSync(plansDir)) return null;
  const files = readdirSync(plansDir);
  const match = files.find((f) => f.includes(moduleName));
  if (match) return join(plansDir, match);
  // 归档 plan 也算配套：plan 完成后移入 archive/{module}/（正常生命周期），仍是该模块的 plan
  const archiveDir = join(plansDir, "archive");
  if (existsSync(archiveDir)) {
    // 新结构：archive/{module}/*.md（按模块子目录）
    const modDirs = readdirSync(archiveDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.includes(moduleName));
    for (const d of modDirs) {
      const inDir = readdirSync(join(archiveDir, d.name));
      const hit = inDir.find((f) => f.includes(moduleName) || f.endsWith(".md"));
      if (hit) return join(archiveDir, d.name, hit);
    }
    // 兼容旧平铺结构（archive/*.md 单文件残留）
    const flat = readdirSync(archiveDir).find((f) => f.endsWith(".md") && f.includes(moduleName));
    if (flat) return join(archiveDir, flat);
  }
  return null;
}

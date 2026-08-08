// =============================================================================
// 可移植 check: 模块依赖红线（module-boundaries）
// 规则从 config.checks.moduleBoundaries.rules 读取：
//   { from: "<src 子模块 | *>", to: "<src 子模块 | *>", reason: "<说明>" }
// 语义：from 不得 import to（"*" = 任意 src 子模块）。
// 用于把架构依赖约束代码化——违反红线的 import 直接报 error。
// =============================================================================

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 模块边界规则（来自配置） */
export interface ModuleBoundaryRule {
  from: string;   // 源模块名；"*" = 任意 src 子模块
  to: string;     // 目标模块名；"*" = 任意 src 子模块
  reason: string; // 红线原因（写入诊断，供人理解）
}

export const moduleBoundariesChecker: Checker = {
  name: "module-boundaries",
  description: "模块依赖红线（谁不得 import 谁）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const srcDir = join(rootDir, config.dirs.source);
    const rules = config.checks.moduleBoundaries.rules;

    if (!existsSync(srcDir)) {
      return {
        name: "module-boundaries",
        passed: false,
        diagnostics: [{
          code: "SRC_DIR_MISSING",
          severity: "warning",
          message: `${config.dirs.source}/ 目录不存在`,
          docRef: "check.config.json",
        }],
      };
    }

    // src/ 下的所有子模块名（含内置目录跳过；test 目录是测试聚合器，import 各模块属测试装配职责，不构成业务红线）
    const moduleNames = readdirSync(srcDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "test")
      .map((e) => e.name);

    // 扫描每个模块的跨模块 import，命中红线即报错
    for (const moduleName of moduleNames) {
      const moduleDir = join(srcDir, moduleName);
      const violations = scanModuleImports(moduleDir, moduleName, moduleNames, rules);
      for (const v of violations) {
        diagnostics.push({
          code: "MODULE_BOUNDARY_VIOLATION",
          severity: "error",
          message: `模块依赖红线: ${v.from} → ${v.to}（${v.rule.reason}）${v.source ? ` @ ${v.source}` : ""}`,
          sourcePath: v.source,
          docRef: "AGENTS.md 模块边界",
        });
      }
    }

    return {
      name: "module-boundaries",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

// =============================================================================
// 扫描逻辑
// =============================================================================

interface Violation {
  from: string;
  to: string;
  rule: ModuleBoundaryRule;
  source?: string;
}

/** 递归扫描模块目录，收集违反红线的跨模块 import */
function scanModuleImports(
  moduleDir: string,
  moduleName: string,
  allModules: string[],
  rules: ModuleBoundaryRule[],
): Violation[] {
  const violations: Violation[] = [];

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) {
        // 跳过 node_modules
        if (entry.name !== "node_modules") walk(p);
      } else if (entry.name.endsWith(".ts")) {
        const content = readFileSync(p, "utf-8");
        violations.push(...checkFileImports(p, moduleName, allModules, rules));
      }
    }
  };

  walk(moduleDir);
  return violations;
}

/** 检查单个文件的所有 import，返回违规 */
function checkFileImports(
  filePath: string,
  fromModule: string,
  allModules: string[],
  rules: ModuleBoundaryRule[],
): Violation[] {
  const violations: Violation[] = [];
  const content = readFileSync(filePath, "utf-8");

  // 提取所有 from "xxx" 路径（覆盖 import ... from 与动态 import）
  const importRe = /(?:from\s+|import\s*\()\s*["']([^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = importRe.exec(content)) !== null) {
    const target = resolveModuleTarget(match[1], allModules);
    if (!target || target === fromModule) continue; // 非跨模块或同模块 import 跳过

    for (const rule of rules) {
      const fromMatches = rule.from === "*" || rule.from === fromModule;
      const toMatches = rule.to === "*" || rule.to === target;
      if (fromMatches && toMatches) {
        violations.push({ from: fromModule, to: target, rule, source: filePath });
      }
    }
  }

  return violations;
}

/** 从 import 路径解析目标 src 子模块名（找不到返回 null） */
function resolveModuleTarget(
  importPath: string,
  allModules: string[],
): string | null {
  // 只处理相对路径（./ ../ ../../）
  if (!importPath.startsWith(".")) return null;

  const segments = importPath.split("/");
  const idx = segments.findIndex((s) => s === "..");
  if (idx === -1) return null;

  // 向上走 idx 层后，下一个非 ".." 段若是已知模块名，则为目标模块
  const remaining = segments.slice(idx + 1).filter((s) => s !== ".." && s !== ".");
  if (remaining.length === 0) return null;

  const candidate = remaining[0];
  return allModules.includes(candidate) ? candidate : null;
}

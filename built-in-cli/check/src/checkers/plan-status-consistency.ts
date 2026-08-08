// =============================================================================
// 可移植 check: plan-status-consistency — plan 状态一致性（R5）
// 语义：标"状态：已完成"的 plan 是"已兑现的承诺"——其引用的路径必须真实存在。
// 引用已迁移/删除的路径 = plan 状态过时（文档腐化）。
// 复用 doc-reference-freshness 的 extractReferences（反引号引用提取）。
// =============================================================================

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic, Severity } from "../types.ts";
import type { CheckConfig } from "../config.ts";
import { extractReferences } from "./doc-reference-freshness.ts";

/** plan 状态行：> 状态：已完成（可带注释如（2026-08-01）） */
const STATUS_DONE_RE = /^>\s*状态[:：]\s*已完成/;
/** 相对路径链接（[text](path) 或 [text](path#anchor)） */
const MD_LINK_RE = /\]\(([^)]+)\)/g;
/** 删除清单代码块：删除[:：] 标记（加粗或普通）后的 ``` 代码块（删除目标是 plan 承诺删除的，实现后不存在属预期） */
// 反引号用 \x60 转义（源码避免反引号字面量——raw-text-loader 对反引号敏感）
const DELETE_SECTION_RE = /\*{0,2}删除[:：]\*{0,2}\s*\n+\x60{3}[\s\S]*?\x60{3}/g;
/** 删除步骤行：以 "删/删除/移除" 开头（可带 `- **` 前缀）、含"删除"语义的操作说明（如 `文件：x（删除）`）、或 "grep …无…残留" 验证删除完成的列表项 */
const DELETE_LINE_RE = /^[>\s\-*\u3000]*(?:删(?:除)?|移除)[^\n]*$|^[>\s\-*\u3000]*文件[:：][^\n]*删除[^\n]*$|^[^\n]*grep[^\n]*无[^\n]*残留[^\n]*$/gm;

/**
 * 挖掉删除区块（删除清单代码块/列表项 + 删除步骤行），返回剩余内容。
 * 语义：plan 承诺"删除"的路径在实现后不存在是预期，不是资源引用，不应触发 PLAN_STATUS_STALE。
 */
export function stripDeletionSections(content: string): string {
  // 1. 删除清单代码块（删除：后 ``` 代码块）——先处理，避免列表项逻辑误伤
  let out = content.replace(DELETE_SECTION_RE, "");
  // 2. 删除清单列表项（删除：/ **删除：** 标记后的 - `path` 列表）——逐行跳过
  const lines = out.split("\n");
  const kept: string[] = [];
  let inDeletionList = false;
  for (const line of lines) {
    if (/^\*{0,2}删除[:：]\*{0,2}\s*$/.test(line)) {
      inDeletionList = true;
      kept.push(line); // 保留标记行（文档结构），后续列表项跳过
      continue;
    }
    if (inDeletionList && /^-\s*/.test(line)) {
      continue; // 删除清单列表项跳过
    }
    if (inDeletionList && line.trim() !== "" && !/^-\s*/.test(line)) {
      inDeletionList = false; // 列表结束
    }
    kept.push(line);
  }
  // 3. 删除步骤行（删/删除/移除 开头，或 grep 无残留验证行）
  return kept.join("\n").replace(DELETE_LINE_RE, "");
}

/**
 * 解析 plan 文档：返回 { done: boolean, refs: string[] }。
 * done = 顶部状态行标记"已完成"；refs = 全部反引号引用 + markdown 链接路径（排除删除区块）。
 * 纯函数，可单测。
 */
export function parsePlan(
  content: string,
): { done: boolean; refs: string[] } {
  const lines = content.split("\n");
  const done = lines.some((l) => STATUS_DONE_RE.test(l));

  // 删除目标不算资源引用（检查器无法区分"引用资源"与"删除目标"，此处显式排除）
  const clean = stripDeletionSections(content);

  // 反引号引用（复用 doc-reference-freshness）
  const refs = extractReferences(clean);

  // markdown 链接路径（[x](path)，去锚点）
  let m: RegExpExecArray | null;
  MD_LINK_RE.lastIndex = 0;
  while ((m = MD_LINK_RE.exec(clean)) !== null) {
    const target = m[1].split("#")[0].trim();
    if (target) refs.push(target);
  }
  return { done, refs };
}

export const planStatusConsistencyChecker: Checker = {
  name: "plan-status-consistency",
  description: "已完成 plan 引用的路径必须真实存在",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.planStatusConsistency;
    const severity: Severity = cfg.severity === "warning" ? "warning" : "error";
    const ignore = cfg.ignorePatterns ?? [];
    const plansDir = join(rootDir, cfg.plansDir);

    let entries;
    try {
      entries = readdirSync(plansDir, { withFileTypes: true });
    } catch {
      return {
        name: "plan-status-consistency",
        passed: true,
        diagnostics: [{
          code: "PLANS_DIR_MISSING",
          severity: "warning",
          message: `plans 目录不存在: ${cfg.plansDir}`,
          sourcePath: plansDir,
          docRef: "check.config.json (planStatusConsistency)",
        }],
      };
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const filePath = join(plansDir, entry.name);
      let content: string;
      try {
        content = readFileSync(filePath, "utf-8");
      } catch {
        continue;
      }

      const { done, refs } = parsePlan(content);
      if (!done) continue; // 只检查"已完成"的 plan

      // baseline：历史 plan 因后续重构失效的引用 → 命中降级为单条 warning（只减不增）
      const baselineKey = `plan-status-consistency/PLAN_STATUS_STALE/${entry.name}`;
      const baselineReason = config.baseline[baselineKey];

      // 收集该 plan 全部缺失路径
      const missing: string[] = [];
      for (const ref of refs) {
        if (ignore.some((p) => ref.includes(p))) continue;
        if (/\s/.test(ref)) continue; // 含空格 = 非路径
        if (/^(https?|#)/.test(ref)) continue; // URL / 锚点
        const clean = ref.replace(/^\.\//, "");
        if (/[*?]/.test(clean)) continue; // 通配符引用（如 src/tools/*.ts）非真实路径
        // 只验证以 rootPrefixes 开头的路径引用
        if (!cfg.rootPrefixes.some((p) => clean === p || clean.startsWith(p + "/"))) continue;
        if (!existsSync(join(rootDir, clean))) missing.push(clean);
      }
      if (missing.length === 0) continue;

      if (baselineReason) {
        // 存量债：单条汇总 warning（列出前 5 个路径）
        const sample = missing.slice(0, 5).join("、") + (missing.length > 5 ? ` 等 ${missing.length} 个` : "");
        diagnostics.push({
          code: "PLAN_STATUS_STALE",
          severity: "warning",
          message: `plan 标"已完成"有 ${missing.length} 个引用路径不存在（${entry.name}）：${sample} — [baseline 已知存量] ${baselineReason}`,
          sourcePath: filePath,
          docRef: "维护流程/文档整理.md（状态更新）",
        });
      } else {
        // 新违规：逐条 error
        for (const m of missing) {
          diagnostics.push({
            code: "PLAN_STATUS_STALE",
            severity,
            message: `plan 标"已完成"但引用的路径不存在: ${m}（${entry.name}）— [新违规] 若属历史遗留，登记到 baseline（只减不增）`,
            sourcePath: filePath,
            docRef: "维护流程/文档整理.md（状态更新）",
          });
        }
      }
    }

    return {
      name: "plan-status-consistency",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

// =============================================================================
// 可移植 check: doc-flow-diagram — README 有流程描述但无 mermaid 图
// 语义：模块 README 描述"流程/管线/生命周期/发现流程"等流程语义，却没有 mermaid
//       图——文档腐化（有流程必有图，给人/agent 读的架构说明）。但"该不该补图"
//       是 agent 判断（流程简单可不补），因此产出 warning + hint 建议，非 error。
// 对齐 eve：等级（warning）与建议（hint）解耦——hint 是结构化 remediation。
// =============================================================================

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Checker, CheckResult, Diagnostic } from "../types.ts";
import type { CheckConfig } from "../config.ts";

/** 流程语义信号：README 标题行命中任一 → 判定"有流程描述" */
const FLOW_SIGNAL_RE = /(流程|管线|生命周期|发现流程|关键流程|数据流|事件流|接线|交互|架构)/;

/**
 * 展开 glob（支持单层 `*`，如 `src/{dir}/README.md` 目录模式）——零依赖，够用不引包。
 * 非 glob 路径原样返回；glob 目录不存在返回空。
 */
export function expandGlob(rootDir: string, pattern: string): string[] {
  const star = pattern.indexOf("*");
  if (star === -1) return [pattern];
  const prefix = pattern.slice(0, star); // 如 "src/"
  const suffix = pattern.slice(star + 1); // 如 "/README.md"
  const dir = join(rootDir, prefix);
  let entries: ReturnType<typeof readdirSync>;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => prefix + e.name + suffix);
}

/** 判定文档是否"有流程描述"（标题节含流程语义词） */
export function hasFlowDescription(content: string): boolean {
  for (const line of content.split("\n")) {
    // 标题行（## 关键流程 / ## 数据流 等）
    if (/^#{1,4}\s+/.test(line) && FLOW_SIGNAL_RE.test(line)) return true;
  }
  return false;
}

/** 判定文档是否含 mermaid 图 */
export function hasMermaid(content: string): boolean {
  // 用字符串包含而非正则（反引号是模板字符串定界符，且 raw-text-loader 对反引号敏感）；
  // 用 fromCharCode(96) 构造反引号，源码不含反引号字面量
  const bt = String.fromCharCode(96);
  return content.includes(bt + bt + bt + "mermaid");
}

export const docFlowDiagramChecker: Checker = {
  name: "doc-flow-diagram",
  description: "README 有流程描述但无 mermaid 图（有流程必有图）",

  async check(rootDir: string, config: CheckConfig): Promise<CheckResult> {
    const diagnostics: Diagnostic[] = [];
    const cfg = config.checks.docFlowDiagram;
    const severity = cfg.severity === "error" ? "error" : "warning";

    for (const pattern of cfg.files) {
      const isGlob = pattern.includes("*");
      for (const file of expandGlob(rootDir, pattern)) {
        const filePath = join(rootDir, file);
        let content: string;
        try {
          content = readFileSync(filePath, "utf-8");
        } catch {
          // glob 展开后文件不存在 = 正常（该模块无 README）；显式路径才报缺失
          if (!isGlob) {
            diagnostics.push({
              code: "FLOW_DOC_MISSING",
              severity,
              message: `文档不存在: ${file}`,
              sourcePath: filePath,
              docRef: "check.config.json (docFlowDiagram)",
            });
          }
          continue;
        }

        if (hasFlowDescription(content) && !hasMermaid(content)) {
          diagnostics.push({
            code: "FLOW_WITHOUT_DIAGRAM",
            severity,
            message: `README 有流程描述但无 mermaid 流程图: ${file} — 有流程必有图（给人/agent 读的架构说明）`,
            sourcePath: filePath,
            docRef: "AGENTS.md 文档原则（有流程必有图）",
            hint: `建议在 ${file} 补 mermaid 流程图（flowchart/sequenceDiagram 均可）——若流程极简（≤2 步且无分支）可忽略本提示`,
          });
        }
      }
    }

    return {
      name: "doc-flow-diagram",
      passed: diagnostics.every((d) => d.severity !== "error"),
      diagnostics,
    };
  },
};

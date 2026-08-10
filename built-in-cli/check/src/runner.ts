// =============================================================================
// 可移植 check: 检查调度器
// 加载配置 → 依次执行 checker → 输出
// =============================================================================

import type { CheckOptions, CheckResult } from "./types.ts";
import { loadConfig, type CheckConfig } from "./config.ts";
import { rootDirectoryChecker } from "./checkers/root-directory.ts";
import { moduleStructureChecker } from "./checkers/module-structure.ts";
import { hooksStructureChecker } from "./checkers/hooks-structure.ts";
import { toolNamingChecker } from "./checkers/tool-naming.ts";
import { docCompletenessChecker } from "./checkers/doc-completeness.ts";
import { workflowCompletenessChecker } from "./checkers/workflow-completeness.ts";
import { moduleBoundariesChecker } from "./checkers/module-boundaries.ts";
import { treeConsistencyChecker } from "./checkers/tree-consistency.ts";
import { docReferenceFreshnessChecker } from "./checkers/doc-reference-freshness.ts";
import { rulesChecker } from "./checkers/rules.ts";
import { planStatusConsistencyChecker } from "./checkers/plan-status-consistency.ts";
import { planTicketClosureChecker } from "./checkers/plan-ticket-closure.ts";
import { cliContractChecker } from "./checkers/cli-contract.ts";
import { docOrderChecker } from "./checkers/doc-order.ts";
import { linkAnchorChecker } from "./checkers/link-anchor.ts";
import { termConsistencyChecker } from "./checkers/term-consistency.ts";
import { enumDocCoverageChecker } from "./checkers/enum-doc-coverage.ts";
import { docFlowDiagramChecker } from "./checkers/doc-flow-diagram.ts";
import { removedSymbolsChecker } from "./checkers/removed-symbols.ts";
import { gitVersionedChecker } from "./checkers/git-versioned.ts";
import { computerUseHintChecker } from "./checkers/computer-use-hint.ts";
import { noUserPathChecker } from "./checkers/no-user-path.ts";
import { pitfallPreventionSplitChecker } from "./checkers/pitfall-prevention-split.ts";
import { analysisPendingChecker } from "./checkers/analysis-pending.ts";
import { projectNameConsistencyChecker } from "./checkers/project-name-consistency.ts";
import { noProcessTimestampChecker } from "./checkers/no-process-timestamp.ts";
import { agentMdRulesChecker } from "./checkers/agent-md-rules.ts";
import { formatText } from "./formats/text.ts";
import { formatJson } from "./formats/json.ts";

/** 所有已注册的 checker */
const CHECKERS: Array<{ name: string; check(rootDir: string, config: CheckConfig): Promise<CheckResult> }> = [
  rootDirectoryChecker,
  moduleStructureChecker,
  agentMdRulesChecker,
  hooksStructureChecker,
  toolNamingChecker,
  docCompletenessChecker,
  workflowCompletenessChecker,
  moduleBoundariesChecker,
  treeConsistencyChecker,
  docReferenceFreshnessChecker,
  rulesChecker,
  planStatusConsistencyChecker,
  planTicketClosureChecker,
  cliContractChecker,
  docOrderChecker,
  linkAnchorChecker,
  termConsistencyChecker,
  enumDocCoverageChecker,
  docFlowDiagramChecker,
  removedSymbolsChecker,
  gitVersionedChecker,
  computerUseHintChecker,
  noUserPathChecker,
  pitfallPreventionSplitChecker,
  analysisPendingChecker,
  projectNameConsistencyChecker,
  noProcessTimestampChecker,
];

/**
 * 运行全部项目规范检查。
 * 默认输出终端文本格式。
 * 返回 true 表示全部通过（无 error），false 表示有 error。
 */
export async function runChecks(options: CheckOptions = {}): Promise<boolean> {
  const config = loadConfig({ root: options.root, config: options.config });
  const rootDir = options.root ?? config.projectRoot;
  const results: CheckResult[] = [];

  for (const checker of CHECKERS) {
    // 检查项开关：从 config.checks 读 enabled（按 checker name 映射）
    const checkName = checker.name;
    const enabled = isCheckEnabled(config, checkName);
    if (!enabled) continue;

    // --checks 过滤：只运行指定的检查项
    if (options.checks && options.checks.length > 0 && !options.checks.includes(checkName)) {
      continue;
    }

    try {
      const result = await checker.check(rootDir, config);
      results.push(result);
    } catch (err) {
      results.push({
        name: checker.name,
        passed: false,
        diagnostics: [{
          code: "CHECKER_CRASHED",
          severity: "error",
          message: `检查器 "${checker.name}" 执行异常: ${(err as Error).message}`,
        }],
      });
    }
  }

  if (options.json) {
    formatJson(results, config.warningThreshold);
  } else {
    formatText(results, config.warningThreshold);
  }

  const hasErrors = results.some((r) => r.diagnostics.some((d) => d.severity === "error"));

  if (hasErrors && options.strict) {
    process.exit(1);
  }

  return !hasErrors;
}

/** 从 config.checks 判断检查项是否启用 */
function isCheckEnabled(config: CheckConfig, checkerName: string): boolean {
  const map: Record<string, keyof CheckConfig["checks"]> = {
    "root-directory-whitelist": "rootDirectory",
    "module-structure": "moduleStructure",
    "hooks-structure": "hooksStructure",
    "tool-naming": "toolNaming",
    "doc-completeness": "docCompleteness",
    "workflow-completeness": "workflowCompleteness",
    "module-boundaries": "moduleBoundaries",
    "tree-consistency": "treeConsistency",
    "doc-reference-freshness": "docReferenceFreshness",
    "rules": "rules",
    "plan-status-consistency": "planStatusConsistency",
    "plan-ticket-closure": "planTicketClosure",
    "cli-contract": "cliContract",
    "doc-order": "docOrder",
    "link-anchor": "linkAnchor",
    "term-consistency": "termConsistency",
    "enum-doc-coverage": "enumDocCoverage",
    "doc-flow-diagram": "docFlowDiagram",
    "removed-symbols": "removedSymbols",
    "git-versioned": "gitVersioned",
    "computer-use-hint": "computerUseHint",
    "no-user-path": "noUserPath",
    "pitfall-prevention-split": "pitfallPreventionSplit",
    "analysis-pending": "analysisPending",
    "project-name-consistency": "projectNameConsistency",
    "no-process-timestamp": "noProcessTimestamp",
    "agent-md-rules": "agentMdRules",
  };
  const key = map[checkerName];
  if (!key) return true;
  return config.checks[key].enabled;
}

/** 一个检查项的清单条目（供 `check list` 输出） */
export interface CheckItemInfo {
  name: string;
  description: string;
  enabled: boolean;
}

/**
 * 列出所有已注册检查项（名称 + 自述 + 启用状态）。
 * 供 `check list` 输出——agent/人通过 CLI 本身了解每个 check 是做什么的（代码是自述的单一事实源）。
 */
export function listChecks(options: CheckOptions = {}): CheckItemInfo[] {
  const config = loadConfig({ root: options.root, config: options.config });
  return CHECKERS.map((c) => ({
    name: c.name,
    description: c.description,
    enabled: isCheckEnabled(config, c.name),
  }));
}

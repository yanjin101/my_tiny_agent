// =============================================================================
// 可移植 check: public API
// =============================================================================

export { runChecks } from "./runner.ts";
export { loadConfig, type CheckConfig } from "./config.ts";
export type { CheckResult, CheckSummary, Checker, Diagnostic, Severity } from "./types.ts";

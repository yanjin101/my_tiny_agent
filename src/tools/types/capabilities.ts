/** 工具能力声明 — 让框架和 Agent 了解工具的约束 */
export interface ToolCapabilities {
  /** 只读工具不会修改任何外部状态 */
  readOnly?: boolean;
  /** 操作范围 */
  scope?: "filesystem" | "network" | "system" | "computation" | "data" | "code";
  /** 是否可与其他工具并行调用 */
  parallelSafe?: boolean;
  /** 预期延迟等级 */
  latency?: "fast" | "medium" | "slow";
  /** 是否需要用户显式确认（如 bash、write） */
  requiresConfirmation?: boolean;
}

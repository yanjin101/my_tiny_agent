import type { CapabilityDeclaration } from "../capability/types.ts";

// =============================================================================
// src/workflow/types.ts — 模块类型单一事实源
// 领域类型（WorkflowMeta/WorkflowStep/WorkflowDeclaration/StepResult/WorkflowResult/
// StepJudge/DeterministicJudge/DelegationResult/DelegateFn/错误码）取自 design §类型定义
// （原文落盘，改动须先改 design 再同步本文件）+ CLI 层类型（CLI Harness 标准：
// 注册表分发 + help --json 契约）
// =============================================================================

/** workflow 声明 meta（frontmatter——dsh meta：身份/展示，只 shape 校验永不求值） */
export interface WorkflowMeta {
  name: string;              // kebab-case 唯一标识
  description: string;       // 用途
}

/** 确定性判据表达式（可机检——文件/grep/命令退出码） */
export type DeterministicJudge =
  | { kind: "file"; path: string }                        // 文件存在
  | { kind: "grep"; pattern: string; path: string }       // grep 命中
  | { kind: "cmd"; command: string; timeoutMs?: number }; // 命令退出码 0 = pass（timeoutMs 可选——cmd 判据级超时，缺省 60s）

/** 判据：确定性 或 LLM judge（委派验证 capability） */
export type StepJudge =
  | DeterministicJudge
  | { kind: "judge"; capability: string };                // 委派验证 capability，结构化结论 ok/error

/** workflow 步骤类型（plan 48——self = 主 agent 步骤纯门禁 / delegate = 委派 capability） */
export type StepType = "self" | "delegate";

/** workflow 步骤（body——声明式控制流，非自由 JS） */
export interface WorkflowStep {
  id: string;                // 步骤名（如 orient/design/implement/test/verify）
  type?: StepType;           // plan 48：步骤类型（缺省 = delegate——向后兼容存量声明）
  capability?: string;       // 委派 capability 名（type=delegate 时必填；type=self 时不能出现）
  task: string;              // 任务书（子 agent 要执行的目标 + 边界；self 步骤 = 主 agent 的该阶段动作描述）
  inputs?: string[];         // plan 45：本步要读的业务文件路径列表（相对 cwd——声明式接线，执行器读内容/路径注入 task；缺文件 fail-loud）
  judge?: StepJudge;         // 判据（缺省 = 委派成功即 pass；self 步骤必须有 judge——纯门禁依赖判据，loader shape 校验强制）
  judgeTimeoutMs?: number;   // 判据级 cmd 超时（毫秒，可选——步骤声明级统一超时，所有 cmd 判据生效；缺省 60s）
  pass: "next" | "done";     // 判据通过 → 下一步 / 结束
  next?: string;             // pass=next 时指向的步骤 id
  fail?: { action: "retry" | "abort"; retries?: number };  // 失败 → 重试 N 次 / 终止
}

/** 委派结果（对齐 capability DelegationResult 形态——经 ctx.capabilities.delegate 产出，不 import 其代码） */
export interface DelegationResult {
  ok: boolean;
  output: string;
  sessionDir: string;
  exitCode: number;
  elapsedMs: number;
  error?: { code: string; message: string };
}

/** 委派函数（seam：默认同进程 capability 服务 delegate；测试注入假委派） */
export type DelegateFn = (capability: string, task: string, opts: { cwd: string }) => Promise<DelegationResult>;

/** capability 声明加载函数（plan 45：delegate 前能力断言用；默认同进程 capability 服务 ctx.capabilities.load，测试注入 mock） */
export type LoadCapabilityFn = (name: string) => CapabilityDeclaration | undefined;

/** workflow 声明（完整文件解析结果） */
export interface WorkflowDeclaration {
  meta: WorkflowMeta;
  steps: WorkflowStep[];     // 顺序 = 执行序（next 引用覆盖）
}

/** 单步骤执行结果 */
export interface StepResult {
  stepId: string;
  status: "pass" | "fail" | "skipped";
  delegation?: { ok: boolean; output: string; sessionDir: string; exitCode: number; elapsedMs: number };
  judge?: { kind: "file" | "grep" | "cmd" | "judge"; passed: boolean; detail: string };
  retryCount: number;
}

/** workflow 执行结果 */
export interface WorkflowResult {
  ok: boolean;
  meta: WorkflowMeta;
  steps: StepResult[];       // 全部已执行步骤（含失败/中止）
  stopReason: "completed" | "aborted" | "failed" | "timeout";  // 对齐 dsh WorkflowResult.stopReason
  error?: { code: string; message: string };
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const WORKFLOW_ERROR_CODES = {
  UNKNOWN_WORKFLOW: "ERR_WORKFLOW_UNKNOWN_WORKFLOW",     // 声明不存在
  INVALID_DECLARATION: "ERR_WORKFLOW_INVALID_DECLARATION", // 声明解析失败/步骤校验不过
  UNKNOWN_STEP: "ERR_WORKFLOW_UNKNOWN_STEP",             // --step 引用不存在
  JUDGE_FAILED: "ERR_WORKFLOW_JUDGE_FAILED",             // 判据执行异常（非 fail，是判据本身出错）
  ABORTED: "ERR_WORKFLOW_ABORTED",                       // 步骤 fail 且无 retry → abort
  INVALID_PARAMS: "ERR_WORKFLOW_INVALID_PARAMS",         // 参数校验失败
  TIMEOUT: "ERR_WORKFLOW_TIMEOUT",                       // 整体超时
  UNKNOWN_CMD: "ERR_WORKFLOW_UNKNOWN_CMD",               // 未知命令
  CAPABILITY_PREREQ: "ERR_WORKFLOW_CAPABILITY_PREREQ",   // plan 45：delegate 前 capability 能力前提断言失败（声明不存在 / judge 判据需 outputContract 缺失）——fail-loud 不进委派
  INPUTS_MISSING: "ERR_WORKFLOW_INPUTS_MISSING",         // plan 45：--instance 实例文件 / step inputs 声明的业务文件缺失——声明即契约，fail-loud 不静默跳过
} as const;
export type WorkflowErrorCode = (typeof WORKFLOW_ERROR_CODES)[keyof typeof WORKFLOW_ERROR_CODES];

/** registry 未注册命令 / 兜底错误码（不入 WORKFLOW_ERROR_CODES 表——表是设计原文） */
export const WORKFLOW_UNKNOWN_CMD = "ERR_WORKFLOW_UNKNOWN_CMD";
export const WORKFLOW_ERROR = "ERR_WORKFLOW";

// =============================================================================
// CLI 层（CLI Harness 标准：注册表分发 + help --json 契约 + err/ok 输出）
// =============================================================================

export interface CliOptions {
  /** workflow 声明目录（默认 src/workflow/workflows） */
  workflowDir?: string;
  /** 执行落盘根（默认 {cwd}/.mypi/workflow） */
  stateDir?: string;
  /** 项目根（help base_dir，默认 process.cwd()） */
  projectRoot?: string;
  /** 测试注入：委派函数（默认同进程 capability 服务 delegate） */
  delegate?: DelegateFn;
  /** plan 45 测试注入：capability 声明加载器（默认同进程 capability 服务 load——delegate 前能力断言用） */
  loadCapability?: LoadCapabilityFn;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

export interface CliResult {
  exitCode: number;
  out: string;
}

/** 命令执行结果（runCommand 纯函数返回值——CLI 与将来 HTTP 共享，零逻辑分叉） */
export type CommandResult =
  | { status: "ok"; data: unknown }
  | { status: "error"; code: string; message: string; sessionDir?: string; output?: string };

/** 命令定义（注册表项）——开闭原则：新增命令 = 注册表加一项，分发函数零改动 */
export interface CliCommand {
  name: string;
  description: string;
  /** JSON Schema（help --json 输出，properties 键不带 -- 前缀） */
  params: Record<string, unknown>;
  handler: (ctx: CliContext) => Promise<CliResult> | CliResult;
}

export interface CliContext {
  /** 位置参数（命令名之后、--flag 之前） */
  positionals: string[];
  /** 解析后的 flags（--flag value 与 --json 键合并，键不带 --） */
  flags: Record<string, string | undefined>;
  /** workflow 声明目录 */
  workflowDir: string;
  /** 执行落盘根 */
  stateDir: string;
  /** 委派函数（默认同进程 capability 服务 delegate） */
  delegate?: DelegateFn;
  /** plan 45：capability 声明加载器（默认同进程 capability 服务 load——delegate 前能力断言用，测试注入 mock） */
  loadCapability?: LoadCapabilityFn;
  log: (msg: string) => void;
}

/** help --json 顶层契约（对齐 src/cli-harness/types.ts CLIHelpResponse） */
export interface CliHelp {
  /** 协议版本（scanner 契约，非 CLI 版本号） */
  version: string;
  cli: string;
  description: string;
  /** 项目根（scanner 消费：CLIHelpResponse.base_dir 必填） */
  base_dir: string;
  commands: Array<{ name: string; description: string; params: Record<string, unknown> }>;
}

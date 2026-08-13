// =============================================================================
// src/agent-gateway/types.ts — 模块类型单一事实源
// 领域类型（CapabilityDeclaration/RunResult/DelegationProvider/RunOptions/错误码）
// 取自 design §类型定义（原文落盘，改动须先改 design 再同步本文件）
// + CLI 层类型（CLI Harness 标准，仿 openhands-mcp/types.ts：注册表分发 + help --json 契约）
// =============================================================================

/** capability 声明 = kimi Agent 文件 frontmatter 的超集（kimi 认的字段 + agent-gateway 扩展字段） */
export interface CapabilityDeclaration {
  /** kimi Agent 文件字段（kimi --agent-file 直接消费） */
  name: string;                 // kebab-case 唯一标识
  description: string;          // 用途（主 agent 挑选时可见）
  whenToUse?: string;
  tools?: string[];             // 工具面白名单（kimi 双重强制检查 = 确定性门控）
  disallowedTools?: string[];   // 禁用列表
  subagents?: string[];         // 允许委派的子 agent
  /** agent-gateway 扩展字段（kimi 忽略未知字段——官方文档明示） */
  timeoutMs?: number;           // 委派等待超时（默认配置值）
  outputContract?: string;      // 结论 JSON 格式要求（注入提示词）
  /** 原始 frontmatter（kimi 未知字段原样保留，防 kimi 新字段丢失） */
  rawFrontmatter: Record<string, unknown>;
  /** 正文（系统提示词模板，kimi 渲染 ${var} 占位符） */
  body: string;
}

/** 委派结果（结构化结论 JSON——对齐 headless TurnEndReason 思路） */
export interface RunResult {
  ok: boolean;
  output: string;               // 子 agent 最终输出（结论文本/JSON）
  sessionDir: string;           // 落盘目录
  exitCode: number;             // kimi 进程退出码（0 = completed）
  elapsedMs: number;
  error?: { code: string; message: string };
}

/** provider 接口（seam：Definition/Provider/Consumer，为 agent-core 预留） */
export interface DelegationProvider {
  readonly kind: "kimi" | "agent-core";   // 本期只实现 kimi
  run(decl: CapabilityDeclaration, task: string, opts: RunOptions): Promise<RunResult>;
  listCapabilities(): CapabilityDeclaration[];  // 从声明目录扫描
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
}

/** 错误码（CLI Harness 标准 ERR_XXX） */
export const GATEWAY_ERROR_CODES = {
  UNKNOWN_CAPABILITY: "ERR_GATEWAY_UNKNOWN_CAPABILITY",   // capability 声明不存在
  KIMI_UNAVAILABLE: "ERR_GATEWAY_KIMI_UNAVAILABLE",       // kimi CLI 不可执行
  TIMEOUT: "ERR_GATEWAY_TIMEOUT",                          // 委派超时
  DELEGATION_FAILED: "ERR_GATEWAY_DELEGATION_FAILED",      // kimi 非 0 退出
  INVALID_PARAMS: "ERR_GATEWAY_INVALID_PARAMS",            // 参数校验失败
} as const;
export type GatewayErrorCode = (typeof GATEWAY_ERROR_CODES)[keyof typeof GATEWAY_ERROR_CODES];

/** registry 未注册命令 / 兜底错误码（不入 GATEWAY_ERROR_CODES 表——表是设计原文） */
export const GATEWAY_UNKNOWN_CMD = "ERR_GATEWAY_UNKNOWN_CMD";
export const GATEWAY_ERROR = "ERR_GATEWAY";

// =============================================================================
// CLI 层（CLI Harness 标准：注册表分发 + help --json 契约 + err/ok 输出）
// =============================================================================

export interface CliOptions {
  /** capability 声明目录（默认 src/agent-gateway/capabilities） */
  capabilityDir?: string;
  /** 委派落盘根（默认 {cwd}/.mypi/agent-gateway） */
  stateDir?: string;
  /** 项目根（help base_dir，默认 process.cwd()） */
  projectRoot?: string;
  /** 测试注入：委派 provider（默认 KimiProvider） */
  provider?: DelegationProvider;
  /** 日志（stderr） */
  log?: (msg: string) => void;
}

export interface CliResult {
  exitCode: number;
  out: string;
}

/** 命令执行结果（runCommand 纯函数返回值——CLI 与 HTTP 共享，零逻辑分叉） */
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
  /** 委派 provider（默认 KimiProvider） */
  provider: DelegationProvider;
  /** capability 声明目录 */
  capabilityDir: string;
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

// =============================================================================
// project-check 核心类型定义
// 参考 eve 的 discover/diagnostics.ts 设计模式
// =============================================================================

/** 诊断严重度（低→高：info → warning → error；ok 仅表示通过占位） */
export type Severity = "ok" | "info" | "warning" | "error";

/** 一条诊断信息 */
export interface Diagnostic {
  /** 稳定机器可读代码，如 "ROOT_DIR_UNEXPECTED" */
  code: string;
  /** 严重度 */
  severity: Severity;
  /** 人类可读描述 */
  message: string;
  /** 关联的文件路径（可选） */
  sourcePath?: string;
  /** 规范来源文档引用（如 "AGENTS.md"） */
  docRef?: string;
  /**
   * 结构化修复建议（对齐 eve diagnostic-sink 的 hint 字段）——等级与建议解耦：
   * warning/error 描述"问题是什么"，hint 描述"建议怎么做"，由 agent/人判断是否采纳。
   */
  hint?: string;
}

/** 一个检查项的完整结果 */
export interface CheckResult {
  /** 英文短名，如 "root-directory-whitelist" */
  name: string;
  /** 是否通过（无 error 级别诊断） */
  passed: boolean;
  /** 该检查项产出的所有诊断 */
  diagnostics: Diagnostic[];
}

/** 全部检查的汇总 */
export interface CheckSummary {
  total: number;
  passed: number;
  warnings: number;
  errors: number;
  /** info 级诊断数（状态提示，不累计 warning、不阻断） */
  infos: number;
}

/** 每个 checker 实现的接口 */
export interface Checker {
  /** checker 名称 */
  name: string;
  /** 检查项自述（一行，供 `check list` 向 agent/人说明"检查什么"；代码是单一事实源） */
  description: string;
  /** 执行检查（rootDir = 项目根，config = 加载后的配置） */
  check(rootDir: string, config: unknown): Promise<CheckResult>;
}

/** runChecks 选项 */
export interface CheckOptions {
  /** 严格模式：有 error 时 process.exit(1) */
  strict?: boolean;
  /** JSON 输出模式 */
  json?: boolean;
  /** 项目根目录（默认 process.cwd()） */
  root?: string;
  /** 显式配置文件路径 */
  config?: string;
  /** 只运行指定的检查项（如 ["root-directory-whitelist", "doc-completeness"]） */
  checks?: string[];
}

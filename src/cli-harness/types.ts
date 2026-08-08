/**
 * CLI Harness 核心类型定义
 *
 * 遵循 cli-harness/README.md 规范。
 * 任何实现此接口的 CLI 都可被 mypi 扫描发现。
 */

/** CLI 命令参数 Schema（JSON Schema 子集） */
export interface ParamSchema {
  type: "string" | "number" | "boolean" | "object" | "array";
  description?: string;
  default?: unknown;
  required?: boolean;
}

/** 单个子命令的定义 */
export interface CLICommand {
  name: string;
  description: string;
  params?: Record<string, ParamSchema>;
}

/** help --json 的顶层响应 */
export interface CLIHelpResponse {
  version: string;
  cli: string;
  description: string;
  base_dir: string;
  commands: CLICommand[];
}

/** 调用成功响应 */
export interface CLIResponseOk<T = unknown> {
  status: "ok";
  data: T;
}

/** 调用失败响应 */
export interface CLIResponseError {
  status: "error";
  code: string;
  message: string;
}

/** CLI 输出联合类型 */
export type CLIResponse<T = unknown> = CLIResponseOk<T> | CLIResponseError;

/** 已发现的 CLI 实例 */
export interface ToolCLI {
  name: string;
  path: string;
  baseDir: string;
  commands: CLICommand[];
}

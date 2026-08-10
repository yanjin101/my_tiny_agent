// =============================================================================
// src/openhands-mcp/types.ts — openhands-mcp 模块类型单一事实源
// OpenHands 控制面 CLI（CLI Harness 标准）——主 agent（大脑）经命令行操控被管会话。
// 移植自参考源 openhand_service/cli.ts（参考源 = MYPI_REF），适配：
//   03 门面签名修正（无 allowPrefixes）/ spawn·mcp-config·readWorkflowVersion 裁剪 /
//   命令分发改注册表（开闭原则）/ help 契约对齐本项目 cli-harness scanner（base_dir + params 无 -- 键）。
// =============================================================================

import type { OpenHandsClient } from "../openhands-client/index.ts";

export interface CliOptions {
  /** 状态/Fact 落盘目录（call 级注入：每次命令新建 client，状态机从 engine.state 文件恢复） */
  stateDir: string;
  /** 项目根（OpenHandsTransport workspace.path / help base_dir） */
  projectRoot?: string;
  /** 默认 workflow 引用（run 未显式指定时用） */
  workflowRef?: string;
  /** 测试注入：client 工厂（默认 createOpenHandsClient） */
  clientFactory?: (opts: { dir: string; workflowRef: string | null }) => OpenHandsClient;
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
  | { status: "error"; code: string; message: string };

/** 命令定义（注册表项）——开闭原则：新增命令 = 注册表加一项，分发函数零改动 */
export interface CliCommand {
  name: string;
  description: string;
  /** JSON Schema（help --json 输出，properties 键不带 -- 前缀） */
  params: Record<string, unknown>;
  handler: (ctx: CliContext) => Promise<CliResult> | CliResult;
}

export interface CliContext {
  /** 位置参数（命令名之后、--flag 之前；如 goal 的 action、navigate 的 event_id） */
  positionals: string[];
  /** 解析后的 flags（--flag value 与 --json 键合并，键不带 --） */
  flags: Record<string, string | undefined>;
  client: OpenHandsClient;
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

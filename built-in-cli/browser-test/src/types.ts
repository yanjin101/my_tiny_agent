// =============================================================================
// browser-test CLI 类型单一事实源（先写 types 再写实现）
// Node 壳（src/cli.ts）与 Python 核心（python/browser_core.py）的 stdout JSON 契约
// 均以本文件的注释契约为准（python 侧独立实现，Node 侧按此断言）。
// =============================================================================

export type BrowserTestCommand = "open" | "read" | "assert" | "help" | "self-test";

export interface OpenArgs {
  /** 必填：要打开的 URL */
  url: string;
  /** 可选：goto 完成后再等待毫秒（SPA 渲染等待），正整数 */
  wait?: number;
}

export interface ReadArgs {
  /** 可选：目标 URL（缺省 about:blank） */
  url?: string;
  /** 可选：CSS 选择器（缺省 = 整页 body 文本） */
  selector?: string;
}

export interface AssertArgs {
  /** 可选：目标 URL（缺省 about:blank） */
  url?: string;
  /** 必填：CSS 选择器 */
  selector: string;
  /** 可选：期望文本子串（缺省 = 仅存在性断言） */
  expect?: string;
}

/** 命令成功时的 data 载荷（stdout 契约） */
export type BrowserTestResult =
  | { ok: true; kind: "open"; title: string; url: string }
  | { ok: true; kind: "read"; selector: string | null; text: string; count: number }
  | { ok: true; kind: "assert"; found: true; text?: string; matched?: boolean }
  | { ok: false; kind: "assert"; found: boolean; reason: string; matched?: boolean };

/** CLI Harness stdout 契约 */
export interface CliOk {
  status: "ok";
  data: BrowserTestResult;
}
export interface CliErr {
  status: "error";
  code: string;
  message: string;
}

/** 错误码常量（错误码 ERR_XXX 硬规则） */
export const ERR = {
  /** 参数错误（缺参/非法值/未知 flag） */
  INVALID_PARAMS: "ERR_BROWSER_INVALID_PARAMS",
  /** python 不可用（缺失/import 失败/浏览器不可驱动） */
  SPAWN: "ERR_BROWSER_SPAWN",
  /** 页面导航失败（goto 超时/网络错误） */
  NAVIGATE: "ERR_BROWSER_NAVIGATE",
  /** 超时（预留：渲染等待超时） */
  TIMEOUT: "ERR_BROWSER_TIMEOUT",
  /** 断言执行异常（预留：python 侧非预期异常） */
  ASSERT: "ERR_BROWSER_ASSERT",
  /** 未知命令 */
  UNKNOWN_COMMAND: "ERR_UNKNOWN_COMMAND",
} as const;

export type ErrCode = (typeof ERR)[keyof typeof ERR];

/** help --json 契约（CLI Harness，scanner 顶层 JSON.parse 直接消费——顶层无 status 包裹） */
export interface HelpParamSchema {
  type: string;
  description?: string;
}
export interface HelpCommandParams {
  type: "object";
  properties: Record<string, HelpParamSchema>;
  required: string[];
}
export interface HelpCommandDef {
  name: string;
  description: string;
  params: HelpCommandParams;
}
export interface HelpJson {
  version: string;
  cli: string;
  description: string;
  base_dir: string;
  commands: HelpCommandDef[];
}

// =============================================================================
// src/openhands-tools/types.ts — openhands-tools 模块类型单一事实源
// cu_*/e2e_* 工具面（MCP server 形态）：cu_*（大脑控制小脑，brain-link）
//   + e2e_*（主 agent 观测，e2e-mcp）。移植自参考源 openhand_service/tools/
//   （参考源 = MYPI_REF），screen 工具服务链路裁剪（computer-use 未注册拍板）。
// =============================================================================

import type { Readable, Writable } from "node:stream";

import type { ITransport, OpenHandsClient } from "../openhands-client/index.ts";
import type { ScreenToolSchema } from "../screen-tools/types.ts"; // plan 55：cu_act 描述注入的 schema 类型（描述与校验同源）

/** MCP 工具定义（tools/list 返回项） */
export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** brain-link：手写 stdio MCP server 入口（虚拟流注入测试） */
export interface BrainLinkServerOptions {
  /** stdio 输入（测试注入 PairIO） */
  input: Readable;
  /** stdio 输出（测试注入 PairIO；stdout 只走协议，日志走 stderr） */
  output: Writable;
  /** 单工具调用超时（默认 30s，长轮询除外） */
  toolTimeoutMs?: number;
  /** 测试注入：cerebellum transport（默认 makeTransport 连壳 REST/WS）——hook/事件加工单测 mock 注入点 */
  transport?: ITransport;
  /** 测试注入：state dir 基（默认 ENV.stateDir——per-target 独立 state dir 隔离；测试用临时目录防跨用例状态残留） */
  stateDir?: string;
  /** hook 注入大脑会话 id 的状态文件（默认 `${ENV.stateDir}/brain-session.json`——e2e-mcp spawn 写，brain-link hook 读；测试注入临时文件） */
  brainSessionFile?: string;
  /** Step 15：cu_act 直接调 screen-tools 的调用器（测试注入 mock；默认 http JSON-RPC 连 8123——确定性执行层） */
  screenTools?: ScreenToolsCaller;
}

// ---------------------------------------------------------------------------
// plan 53 Step 15：小脑确定性执行——cu_act 直接调 screen-tools（不经小脑 LLM 文本注入）
// ---------------------------------------------------------------------------

/** screen-tools 调用结果（成功/失败/超时三态——hook 信号源 = 直接调用结果） */
export interface ScreenToolCallResult {
  ok: boolean;
  /** 成功时的工具返回（JSON 文本解析后） */
  result?: unknown;
  /** 失败/超时错误信息（ok:false 时） */
  error?: string;
}

/** screen-tools 调用器（8123 MCP——brain-link 直连，程序调用保证工具必然执行；测试注入 mock） */
export interface ScreenToolsCaller {
  call(tool: string, args: Record<string, unknown>): Promise<ScreenToolCallResult>;
  /** 保留（plan 66 起描述自包含不再调用——工具描述定稿自包含，schema 校验走 getScreenToolSchema 镜像回退；
   *  接口保留供测试 mock 兼容/未来复用） */
  listTools?(): Promise<ScreenToolSchema[] | null>;
}

// ---------------------------------------------------------------------------
// plan 53：小脑输入输出化 + hook 事件驱动（大小脑架构重构）——类型先行（design §类型定义）
// plan 66：工具面收敛为 command 分发器（决策 2/5——对齐 SWE-bench 扁平 JSON：
//   输入 {command, ...扁平参数}（无嵌套 args 包裹层），简短动作名 → 引擎 screen_* tool + args 重组）
// ---------------------------------------------------------------------------

/** 统一调用形状（对齐 SWE-bench Bash `{command}` / StrReplaceEditor `{command, path, ...}`：
 *  command 标识操作 + 其余参数**平铺无嵌套**） */
export interface CuCommandArgs {
  command: string;
  [k: string]: unknown;
}

/** cu_act command → 引擎工具映射（brain-link 内部 command 分发器——简短动作名 + 扁平参数 → screen_* tool + args 重组，引擎零改动） */
export interface ActCommandMapping {
  tool: string; // 目标 screen_* 引擎工具（如 click → screen_click）
  /** 参数重组（扁平参数 → 引擎 args；缺省 = 原样透传——当前命令全为同形参数，保留扩展位） */
  remap?: (args: Record<string, unknown>) => Record<string, unknown>;
}

/** cu_act 动作命令映射（8 命令——design §类型定义；参数语义见工具描述，不自包含 schema） */
export const ACT_COMMAND_MAP: Readonly<Record<string, ActCommandMapping>> = {
  click:  { tool: "screen_click" },                    // {x, y, double?}
  type:   { tool: "screen_type" },                     // {hwnd, text, enter?, humanize?}
  hotkey: { tool: "screen_hotkey" },                   // {hwnd, keys}
  act:    { tool: "screen_act" },                      // {hwnd}（激活前台）
  back:   { tool: "screen_back" },                     // {hwnd}
  scroll: { tool: "screen_scroll_page" },              // {x, y, hwnd, direction?}
  layout: { tool: "screen_layout_windows" },           // {left_hwnd, mid_hwnd?, right_hwnd, norm_left?, norm_mid?}
  clear:  { tool: "screen_clear_obstacles" },          // {target_hwnd, target_keyword}
};

/** cu_observe 观察命令映射（感知白名单 7 命令——操作类不在此，经 cu_act 执行） */
export const OBSERVE_COMMAND_MAP: Readonly<Record<string, { tool: string }>> = {
  perceive:     { tool: "screen_perceive" },           // {target_hwnd?, roi?}
  region:       { tool: "screen_perceive_region" },    // {x, y, width, height}
  title:        { tool: "screen_window_title" },       // {hwnd}
  list:         { tool: "screen_windows_list" },       // {}
  size:         { tool: "screen_screen_size" },        // {}
  input_method: { tool: "screen_input_method" },       // {}
  icons:        { tool: "screen_icons" },              // {x?, y?, width?, height?}
};

/** cu_status 任务 phase（决策 3——确定性工程惰性验证维护，非大脑自报） */
export type TaskPhase = "环境准备" | "执行" | "复盘";

/** cu_status.status 任务状态（决策 3/4——无 step：小脑无状态，动作计数多余已去；stalled 基于注入摘要 noProgress） */
export interface CuStatusResult {
  ok: boolean;
  phase: TaskPhase;
  /** 环境就绪标志（phase=执行 时 true——三分屏 win API 惰性验证通过，非大脑自报） */
  ready: boolean;
  last_action: { tool: string; ok: boolean; error?: string; at: string } | null;
  stalled: boolean;
}

/** 完成信号（hook 判定：cu_act 直接调用结果——成功/失败/超时三态注入大脑，Step 15 起不再来自 WS 事件流） */
export interface HookCompleteSignal {
  seq: number;             // 事件缓冲 seq（Step 15 后与 WS 事件流解耦——保留字段供追溯缓冲位置）
  toolName: string;        // ∈ screen_* 白名单
  status: "completed" | "success" | "error"; // 成功（契约字面 "completed"/壳 ACP 实测 "success"）/ 失败（screen-tools 调用失败或超时）
  at: string;
  /** 工具输出（成功 = 结果 JSON 摘要；失败 = 错误信息；pending 节流合并时携带，供摘要化拼接） */
  rawOutput?: string;
}

/** 大脑注入消息（hook → agent-server sessionPrompt 会话注入，run=true 自动唤醒大脑决策） */
export interface BrainInjectionMessage {
  /** 完成的动作（screen_* 工具名——hook 信号源，替代旧 step 计数：小脑无状态，动作计数多余已去） */
  toolName: string;
  outputSummary: string;   // 事件加工后摘要（thought 归并 + tool_call 摘要）
  request: string;         // "请决策下一步动作（要不要做某件事/做什么）"
}

/** 事件加工（brain-link 侧确定性：thought 碎片归并 / tool_call 摘要 / 状态变化） */
export interface ProcessedEvent {
  seq: number;
  type: "thought_block" | "tool_call_summary" | "state_change" | "raw";
  content: string;         // 归并后思考块 / 工具调用摘要 / 状态
  at: string;
}

/** 全量回溯（cu_trace：封装壳事件搜索，游标增量 + 类型过滤，与 cu_get_events 衔接） */
export interface CuTraceArgs {
  after?: number;          // 游标（上次 next_after，跳过已消费）
  limit?: number;
  type?: "tool_call" | "agent_message" | "state_update" | "all";
}

export interface CuTraceResult {
  events: ProcessedEvent[];
  next_after: number;
}

/** e2e-mcp：客户端工厂（测试注入 mock；null = 用默认 createOpenHandsClient）。
 *  stateDir 由调用方传（plan 63：reuse 固定目录 / new 每 spawn 唯一——测试可断言 mode 路由；缺省 = reuse） */
export type ClientFactory = (workDir: string, stateDir?: string) => OpenHandsClient;

/** 环境变量（全注入，不硬编码——no-user-path） */
export const ENV = {
  /** 壳 base URL（默认 http://127.0.0.1:8000） */
  baseUrl: process.env.OH_BASE_URL ?? "http://127.0.0.1:8000",
  /** 项目根（默认 cwd） */
  projectRoot: process.env.OH_PROJECT_ROOT ?? process.cwd(),
  /** 状态/Fact 落盘目录（默认 <projectRoot>/.mypi/openhands——本项目约定，弃参考源 mcp_service 布局） */
  stateDir: process.env.OH_STATE_DIR ?? joinDefault(process.env.OH_PROJECT_ROOT ?? process.cwd(), ".mypi", "openhands"),
  /** 复盘写点根（默认 <projectRoot>/.mypi/goal_memory——brain-save/cu_save_* 用，env 覆盖） */
  goalMemoryRoot: process.env.GOAL_MEMORY_ROOT ?? joinDefault(process.env.OH_PROJECT_ROOT ?? process.cwd(), ".mypi", "goal_memory"),
  /** e2e_result 复盘确认 audits 目录（默认 <goalMemoryRoot>/audits——env 覆盖） */
  auditsDir: process.env.AUDITS_DIR ?? joinDefault(process.env.OH_PROJECT_ROOT ?? process.cwd(), ".mypi", "goal_memory", "audits"),
  /** 小脑会话 mcp_config JSON（screen-tools 挂载——service 托管注入（plan 34），screen-tools 8123，screen_* 白名单禁 bash；cu_act 建小脑会话用） */
  cerebellumMcpConfig: process.env.OH_CEREBELLUM_MCP_CONFIG,
  /** 大脑会话 mcp_config JSON（brain-link 挂载，e2e_spawn 用；service 托管注入（plan 34）） */
  brainMcpConfig: process.env.OH_BRAIN_MCP_CONFIG,
} as const;

function joinDefault(root: string, ...parts: string[]): string {
  return parts.reduce((acc, p) => `${acc.replace(/[\\/]+$/, "")}/${p}`, root.replace(/\\/g, "/"));
}

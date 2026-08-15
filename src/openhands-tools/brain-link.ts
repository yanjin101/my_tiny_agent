// =============================================================================
// src/openhands-tools/brain-link.ts — brain-link MCP server（cu_* 工具面）
// 形态（参考源 = MYPI_REF openhand_service/tools/ 工具面模块）：消费层
//   （openhands-client）包装成 MCP server 暴露给大脑——大脑经 cu_* 工具控制小脑。
//   分层：cerebellum（小脑控制，3 工具——plan 66：cu_act/cu_observe/cu_status）。
// 移植适配：
//   - 删残留 ApprovalPolicy import（未使用，无死代码）
//   - 硬编码路径全 env 注入（ENV.stateDir，弃参考源 mcp_service 布局）
//   - cu_review 已移除（plan 40 收尾——大脑文件写改 cu_save_* 独立 stdio MCP，复盘方法论封装为 review skill）
//   - cu_run 已删除（plan 53 Step 12——大脑工具面唯一下发通道 = cu_act 原子步骤，原 header 泛化适配随之移除）
//   - OH_CEREBELLUM_MCP_CONFIG service 托管注入（plan 34：小脑会话挂 screen-tools screen_* 白名单禁 bash）
//   - plan 53 Step 15（小脑确定性执行）：cu_act 不再文本注入小脑 LLM——**直接调 screen-tools（8123）**
//     （http JSON-RPC，零新依赖）；hook 信号源 = 直接调用结果（成功/失败/超时 → 注入大脑决策请求，
//     不再依赖小脑会话 WS 事件流检测 tool_call completed）；删 7 个生命周期工具（cu_pause/cu_interrupt/
//     cu_resume/cu_abort/cu_confirm/cu_finish/cu_cleanup——小脑无 LLM run 后失去控制对象）；
//     cu_status 语义改"上次执行结果/当前步骤状态"；小脑会话暂留不注入（engine.state/session 机制保留）
//   - plan 53 Step 16（共享注入底层）：injectBrain 构造内容后改调共享模块 injectBrainMessage(run=true)——
//     busy 保护（pit90）迁入 src/openhands-tools/brain-inject.ts（与 e2e_steer run=false 入队共用，
//     agent loop 注入统一入口）；HOOK_INJECT_BUSY/isBrainBusy 内联段删除
//   - plan 66（大脑工具面极简重构，兼容 dsh 极简模式）：工具面 7 → 3（cu_act/cu_observe/cu_status）
//     ——旧 cu_get_events/cu_trace 并入 cu_status 的 trace command、cu_input_method 并入 cu_observe
//     的 input_method command、cu_schema 移除（描述自包含）；输入 {command, ...扁平参数}（对齐 SWE-bench
//     扁平 JSON）、输出纯文本 body + 行尾 `[error: ...]`（数据非 isError）；command 分发器（简短动作名 →
//     ACT_COMMAND_MAP/OBSERVE_COMMAND_MAP → screen-tools 引擎 tool + args 重组，引擎零改动）；
//     cu_status.status 承担任务状态（phase=环境准备|执行|复盘 + ready + last_action + stalled，**无 step**——
//     小脑无状态，动作计数多余已去）——phase 由确定性工程惰性验证维护（三分屏 win API 检查，非大脑自报）；
//     ctx.hook.step 移除（hook 注入消息去"第 N 步"，stalled 检测保持 noProgress 注入摘要指纹）。
// 协议：手写 stdio JSON-RPC 2.0（零 SDK 依赖）；stdout 只走协议，日志走 stderr。
// 多会话：每 target 独立 OpenHandsClient 实例（独立 StateStore/EventBus），状态由壳统一管理。
// =============================================================================

import { createInterface } from "node:readline";
import { request as httpRequest } from "node:http";
import type { Readable, Writable } from "node:stream";

import { createOpenHandsClient } from "../openhands-client/index.ts";
import type { ITransport, OpenHandsClient } from "../openhands-client/index.ts";
import { OpenHandsTransport } from "../openhands-client/index.ts";
import type { EngineEvent, SignalEvent } from "../openhands-client/index.ts";
import { withTimeout } from "./timeout.ts";
import { injectBrainMessage } from "./brain-inject.ts";
import {
  ACT_COMMAND_MAP,
  ENV,
  OBSERVE_COMMAND_MAP,
  type BrainInjectionMessage,
  type BrainLinkServerOptions,
  type CuStatusResult,
  type CuTraceResult,
  type HookCompleteSignal,
  type ProcessedEvent,
  type ScreenToolCallResult,
  type ScreenToolsCaller,
  type TaskPhase,
  type ToolDef,
} from "./types.ts";
import { getScreenToolSchema } from "../screen-tools/types.ts";

/** 单工具调用超时（长轮询除外） */
const TOOL_TIMEOUT_MS = 30_000;

// ---- plan 53 Step 15：screen-tools 确定性执行层（cu_act 直调端点 + 超时）----
/** screen-tools http MCP 端点（service 托管 8123——确定性执行层；env 覆盖供测试/部署） */
const SCREEN_TOOLS_BASE = process.env.SCREEN_TOOLS_URL ?? "http://127.0.0.1:8123/mcp";
/** cu_act 直接调 screen-tools 单动作超时（screen_type 人类化输入 52 字符可 >5s 实证——Step 15 上限 30s） */
const SCREEN_TOOL_CALL_TIMEOUT_MS = 30_000;

// ---- plan 53：事件加工 + hook 检测参数（确定性，不临场判断）----
/** thought 碎片归并时间窗（连续 agent_thought 碎片间隔 ≤ 窗长 → 同一思考块；超窗/被非 thought 事件打断 → flush） */
const THOUGHT_MERGE_WINDOW_MS = 2_000;
/** tool_call 原始输出摘要上限（超长 → 截断；结构提取优先于截断） */
const TOOL_OUTPUT_SUMMARY_CHARS = 800;
/** 结构提取 top-N（如窗口列表只留前 N 候选——不给大脑塞原始全量 26 窗口） */
const TOOL_OUTPUT_TOP_N = 5;
/** hook 注入最小间隔（防风暴：同一瞬间多个完成事件只触发一次——一次注入 = 一个动作，动作间大脑决策；
 *  节流语义 = 降频 + 合并：窗口内后续完成信号并入最近一次注入（pending），不单独注入；窗口内最后一个且无后续信号的
 *  完成事件不补注（已知限制——大脑可 cu_status trace 全量回溯自查） */
const HOOK_INJECT_MIN_INTERVAL_MS = 1_000;
/** hook 无进展熔断阈值（连续 N 次完成信号的注入摘要无变化 → 停注入 + 记日志——防"小脑反复做同一动作"风暴；
 *  大脑 cu_act 下发新动作（resetHookStall）后恢复） */
const HOOK_STALL_LIMIT = 3;
/** cu_status trace 单次回溯最大页数（每页 limit 条；防全量翻页无限循环——超出停在与大脑可续调的位置） */
const TRACE_MAX_PAGES = 20;

/** 单动作纯文本摘要上限（决策 1 输出纯文本化——成功 body 直出；超长截断防大脑 token 爆炸） */
const PLAIN_TEXT_SUMMARY_CHARS = 800;

// ---------------------------------------------------------------------------
// plan 53 Step 15：screen-tools http JSON-RPC client（cu_act 确定性执行层——零新依赖 node:http）
// 协议：MCP streamable-http（8123 无状态模式——每请求独立 transport/McpServer，sessionIdGenerator:
//   undefined 无 session 校验；做完整握手 initialize → tools/call 保险，符合规范生命周期）。
// ---------------------------------------------------------------------------

/** http POST JSON-RPC（node:http 零依赖；2xx 成功；空 body（通知 202）→ text="" 容错） */
function httpPostJson(url: string, body: Record<string, unknown>, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = JSON.stringify(body);
    const req = httpRequest(
      {
        hostname: u.hostname,
        port: u.port === "" ? undefined : Number(u.port),
        path: u.pathname + u.search,
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      },
      (res) => {
        let data = "";
        res.setEncoding("utf-8");
        res.on("data", (c: string) => { data += c; });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: data }));
      },
    );
    req.on("error", (e) =>
      reject(new Error(`[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools http 请求失败: ${(e as Error).message}`)));
    req.setTimeout(timeoutMs, () => req.destroy(new Error("timeout")));
    req.write(payload);
    req.end();
  });
}

/** JSON-RPC 响应解析（容错：SSE 帧剥 `event:` 行 + 提取 `data:` 后的 JSON；空 body 容错返回 null） */
function parseJsonRpc(text: string): { result?: unknown; error?: { code?: number; message?: string } } | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  // SSE 帧形态：`event: message\ndata: {...}\n\n`——提取 data: 后的 JSON（不依赖以 data: 开头）
  const dataMatch = trimmed.match(/^data:\s*(\{.*)/m);
  const jsonText = dataMatch !== null ? dataMatch[1] : trimmed;
  try {
    return JSON.parse(jsonText) as { result?: unknown; error?: { code?: number; message?: string } };
  } catch {
    throw new Error(`[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools 响应非 JSON: ${trimmed.slice(0, 200)}`);
  }
}

/**
 * 调用 screen-tools 单动作（MCP tools/call）——成功/失败（isError）/超时三态，不抛错（hook 信号源）。
 * 返回 result = JSON 文本解析后的结构化对象（screen-tools http-mcp 的 content[0].text 为 JSON 字符串）。
 */
async function callScreenToolHttp(tool: string, args: Record<string, unknown>): Promise<ScreenToolCallResult> {
  try {
    // 完整握手（无状态模式每调用独立——initialize 建 transport 侧会话态，tools/call 同一请求序列）
    const init = await httpPostJson(
      SCREEN_TOOLS_BASE,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "mypi-brain-link", version: "0.1.0" } },
      },
      SCREEN_TOOL_CALL_TIMEOUT_MS,
    );
    if (init.status !== 200 && init.status !== 202) {
      return { ok: false, error: `[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools initialize 状态码 ${init.status}: ${init.text.slice(0, 200)}` };
    }
    const resp = await httpPostJson(
      SCREEN_TOOLS_BASE,
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: tool, arguments: args } },
      SCREEN_TOOL_CALL_TIMEOUT_MS,
    );
    if (resp.status !== 200 && resp.status !== 202) {
      return { ok: false, error: `[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools tools/call 状态码 ${resp.status}: ${resp.text.slice(0, 200)}` };
    }
    const parsed = parseJsonRpc(resp.text);
    if (parsed === null) return { ok: true, result: {} }; // 空响应（通知类）→ 空结果
    if (parsed.error !== undefined) {
      return { ok: false, error: `[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] JSON-RPC 错误（code=${parsed.error.code ?? "-"}）: ${parsed.error.message ?? ""}` };
    }
    const callResult = parsed.result as { content?: Array<{ text?: string }>; isError?: boolean } | undefined;
    const text = Array.isArray(callResult?.content)
      ? callResult!.content!.map((c) => c.text ?? "").join("")
      : "";
    let result: unknown = text;
    if (text.length > 0) {
      try { result = JSON.parse(text); } catch { /* 非 JSON → 原样文本 */ }
    }
    if (callResult?.isError === true) {
      return { ok: false, result, error: text || "screen-tools isError=true" };
    }
    return { ok: true, result };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/** 默认 screen-tools 调用器（http 无状态——单例安全共享；测试注入 mock 覆写） */
const defaultScreenToolsCaller: ScreenToolsCaller = {
  call: callScreenToolHttp,
};

// ---------------------------------------------------------------------------
// 工具面定义（MCP tools/list 返回；业务层工具面，消费层原语同构）
// plan 66：工具面 7 → 3（cu_act/cu_observe/cu_status）——旧 cu_get_events/cu_trace 并入
//   cu_status 的 trace command、cu_input_method 并入 cu_observe 的 input_method command、
//   cu_schema 移除（描述自包含——bash 原语风格，环境事实 + 用法指引，定稿后逐字固定）。
// ---------------------------------------------------------------------------

/** cu_status 工具定义（status = 任务状态 phase 惰性验证；trace = 小脑历史回溯——含旧 cu_get_events/cu_trace 语义） */
const CU_STATUS_TOOL: ToolDef = {
  name: "cu_status",
  description: `查询任务状态。命令 = status | trace。
- status —— 返回 {phase: 环境准备|执行|复盘, ready, last_action, stalled}；phase=环境准备 时先搭三分屏，就位后自动转执行
- trace {after?, limit?, type?} —— 回溯小脑历史事件（游标增量 + 类型过滤 tool_call/agent_message/state_update）`,
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", enum: ["status", "trace"] },
      after: { type: "number", description: "trace 游标（上次 next_after，跳过已消费——壳事件合并列表位置）" },
      limit: { type: "number", description: "trace 每页大小（默认 100）" },
      type: { type: "string", enum: ["tool_call", "agent_message", "state_update", "all"], description: "trace 类型过滤（默认 all）" },
    },
    required: ["command"],
  },
};

/** cu_act 工具定义（plan 66——输入 {command, ...扁平参数}；命令参数语义在描述内自包含，不逐命令写 schema） */
const CU_ACT_TOOL: ToolDef = {
  name: "cu_act",
  description: `执行屏幕动作。命令 = 简短动作名，参数扁平平铺（无嵌套）。
命令：
- click {x, y} —— 左键点击；x/y 是绝对像素（非归一化），取 screen_perceive targets 中心（x+w/2, y+h/2）（double: true = 双击）
- type {hwnd, text} —— 向窗口输入文本（enter: true = 输入后回车）；输入前查 input_method——zh 态下先 shift 切英文再输入（中文输入法拦截逐字符 SendInput → 吞字符/不上屏，pit84 实测）；输入后感知确认上屏
- hotkey {hwnd, keys} —— 发送组合快捷键（如 "ctrl,p"，逗号分隔小写）；keys 必须含主键（纯修饰键组合如 "ctrl,shift" 不支持）
- act {hwnd} —— 激活窗口至前台
- back {hwnd} —— 窗口后退
- scroll {x, y, hwnd} —— 滚动（direction: "up"|"down"）；x/y 是绝对像素（同 click）
- layout {left_hwnd, mid_hwnd, right_hwnd, norm_left, norm_mid} —— 窗口平铺：三列 = 传 mid_hwnd（左|中|右，norm_left/norm_mid 为 0-1 归一化宽度占比，右列 = 剩余）；不传 mid_hwnd = 二列近似（左|右）
- clear {target_hwnd, target_keyword} —— 移开遮挡窗口
操作前先观察确认目标窗口（cu_observe）。坐标用绝对像素（如 click x=100 y=200）。状态跨调用持久。避免产生大量输出。`,
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", enum: Object.keys(ACT_COMMAND_MAP) },
    },
    required: ["command"],
    additionalProperties: true,
  },
};

/** cu_observe 工具定义（plan 66——只读观察通道；input_method 命令并入，旧 cu_input_method 工具移除） */
const CU_OBSERVE_TOOL: ToolDef = {
  name: "cu_observe",
  description: `只读观察（不产生动作）。命令 = 简短感知名，参数扁平平铺。
命令：
- list —— 枚举窗口（布局/几何判定首选：win API 精确，谁在哪/多大/重叠）
- title {hwnd} —— 窗口标题
- size —— 屏幕尺寸（归一化→绝对像素换算基准）
- perceive {target_hwnd?} —— 全屏 OCR 文本感知；特殊字符/短行可能读不出（OCR 盲区，返回空）——需交叉验证
- region {x, y, width, height} —— 区域 OCR；x/y/width/height 是屏幕绝对坐标；返回 targets 是 region 相对坐标（屏幕绝对 = region 起点 + target）
- icons {x?, y?, width?, height?} —— YOLO 图标/图形定位
- input_method —— 输入法状态（en/zh；输入文本前必查）
操作类命令（click/type/hotkey/act/scroll/layout）不在此工具——经 cu_act 执行。布局/几何判断用 list（确定性 win API），勿用视觉通道猜布局。`,
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", enum: Object.keys(OBSERVE_COMMAND_MAP) },
    },
    required: ["command"],
    additionalProperties: true,
  },
};

// ---------------------------------------------------------------------------
// 每 target 的 client 实例
// ---------------------------------------------------------------------------
interface TargetCtx {
  /** target 名（仅 cerebellum——brain_* 监督工具已删，主 agent 监督入口统一 e2e） */
  name: "cerebellum";
  client: OpenHandsClient;
  transport: ITransport;
  /** 本地 state dir（run 前清 engine.facts——壳才是权威，本地是镜像） */
  stateDir: string;
  /** Step 15：cu_act 直接调 screen-tools 的调用器（默认 http JSON-RPC 连 8123；测试注入 mock） */
  screenTools: ScreenToolsCaller;
  /** 上次 cu_act 执行结果（cu_status 语义——当前步骤状态；null = 尚未执行过） */
  lastAction: { tool: string; ok: boolean; error?: string; at: string } | null;
  /** 事件缓冲（环形 200）——thought 归并 + 注入摘要上下文（plan 66：cu_get_events 长轮询已并入 trace，缓冲保留供注入 thought 块） */
  events: Array<{ seq: number; ev: EngineEvent | SignalEvent | null; processed: ProcessedEvent }>;
  seq: number;
  /** 事件加工：thought 碎片归并 pending（未 flush 的流式思考碎片——flush 后以 thought_block 进缓冲） */
  thoughtPending: { text: string; at: string } | null;
  /** hook 状态（完成信号触发计数 + 上次注入时间 + 节流 pending + 无进展熔断——防风暴） */
  hook: {
    lastInjectedAt: number;
    /** 节流窗口内到达的完成信号（并入最近一次注入——连续动作不丢关键完成事件） */
    pending: Array<{ signal: HookCompleteSignal; rawOutput: string | undefined }>;
    /** 连续无进展次数（注入摘要与上次相同则 +1；变化归零；≥HOOK_STALL_LIMIT → stalled） */
    noProgress: number;
    /** 上次注入摘要（无进展判定的指纹——去时间戳的注入消息正文） */
    lastSummary: string | null;
    /** 无进展熔断（停注入——小脑反复做同一动作风暴；cu_act 新下发 resetHookStall 恢复） */
    stalled: boolean;
  };
  /** hook 注入大脑会话 id 的状态文件（跨服务共享——e2e-mcp spawn 写，brain-link 读；测试可注入） */
  brainSessionFile: string;
}

function makeTransport(workDir: string, mcpConfigJson: string | undefined): OpenHandsTransport {
  let mcpConfig: Record<string, unknown> | undefined;
  if (mcpConfigJson !== undefined && mcpConfigJson.length > 0) {
    try {
      mcpConfig = JSON.parse(mcpConfigJson) as Record<string, unknown>;
    } catch {
      process.stderr.write(`[brain-link] 忽略非法 mcpConfig: ${mcpConfigJson}\n`);
    }
  }
  return new OpenHandsTransport({
    baseUrl: ENV.baseUrl,
    workspacePath: workDir,
    acpCommand: ["kimi", "acp"],
    ...(mcpConfig !== undefined ? { mcpConfig } : {}),
  });
}

// ---------------------------------------------------------------------------
// 事件加工（plan 53 Step 1——brain-link 侧确定性，不给大脑拼图/塞原始数据）
// ---------------------------------------------------------------------------

/** 文本摘要化：结构提取（JSON 数组 top-N）优先，超长截断兜底 */
function summarizeText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= TOOL_OUTPUT_SUMMARY_CHARS) return trimmed;
  // 结构提取：JSON 数组（如窗口列表）→ 只留 top-N 候选 + 总数（不给大脑塞原始全量）
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      const shown = parsed.slice(0, TOOL_OUTPUT_TOP_N);
      return `${JSON.stringify(shown)}（共 ${parsed.length} 项，仅展示前 ${TOOL_OUTPUT_TOP_N}）`;
    }
  } catch { /* 非 JSON → 直接截断 */ }
  return `${trimmed.slice(0, TOOL_OUTPUT_SUMMARY_CHARS)}…[截断，原始 ${trimmed.length} 字符]`;
}

/** tool_call 摘要化（工具名 + 状态 + 摘要输出） */
function summarizeToolCall(toolName: string, status: string, rawOutput: string | undefined): string {
  const head = `${toolName}（status=${status}）`;
  if (rawOutput === undefined || rawOutput.length === 0) return head;
  return `${head} 输出摘要: ${summarizeText(rawOutput)}`;
}

/** EngineEvent/SignalEvent → ProcessedEvent（流式管线加工——thought 归并单独走 pending，此处不含） */
function toProcessedEvent(ev: EngineEvent | SignalEvent, seq: number, at: string): ProcessedEvent {
  switch (ev.type) {
    case "engine.tool_call":
      return { seq, type: "tool_call_summary", content: summarizeToolCall(ev.tool_name, ev.status, ev.raw_output), at };
    case "engine.state":
      return { seq, type: "state_change", content: `state ${ev.from} → ${ev.to}`, at };
    case "engine.state_update":
      return { seq, type: "state_change", content: `state_update: ${ev.status}`, at };
    case "engine.agent_message":
      return { seq, type: "raw", content: ev.text, at };
    default:
      return { seq, type: "raw", content: JSON.stringify(ev), at };
  }
}

/** 事件缓冲（target 独立）——subscribe 时挂 client.onEngine/onSignal（plan 66：缓冲供 thought 归并 +
 *  注入摘要上下文；cu_get_events 长轮询已删，waiters 机制随之移除） */
function attachEventSink(ctx: TargetCtx): void {
  const pushProcessed = (processed: ProcessedEvent, ev: EngineEvent | SignalEvent | null) => {
    ctx.events.push({ seq: ++ctx.seq, ev, processed });
    if (ctx.events.length > 200) ctx.events.shift();
  };
  /** flush pending thought 碎片 → thought_block（碎片本身不进缓冲——防大脑看到逐字碎片） */
  const flushThought = () => {
    if (ctx.thoughtPending === null) return;
    const t = ctx.thoughtPending;
    ctx.thoughtPending = null;
    pushProcessed({ seq: ctx.seq + 1, type: "thought_block", content: t.text, at: t.at }, null);
  };
  const record = (ev: EngineEvent | SignalEvent) => {
    const now = new Date().toISOString();
    // agent_thought 流式碎片 → 时间窗归并（连续碎片合并成完整思考块；碎片不单独进缓冲）
    if (ev.type === "engine.agent_thought") {
      const t = ctx.thoughtPending;
      if (t !== null && Date.parse(now) - Date.parse(t.at) <= THOUGHT_MERGE_WINDOW_MS) {
        ctx.thoughtPending = { text: t.text + ev.text, at: now };
        return;
      }
      flushThought();
      ctx.thoughtPending = { text: ev.text, at: now };
      return;
    }
    flushThought();
    pushProcessed(toProcessedEvent(ev, ctx.seq + 1, now), ev);
    // Step 15：hook 信号源 = cu_act 直接调用结果（成功/失败/超时 → 注入大脑），不再依赖
    // 小脑会话 WS 事件流检测完成信号——小脑改确定性执行后无 LLM run，事件流无新 tool_call
    // completed（事件流仅服务注入 thought 块上下文 / cu_status trace 历史回溯）
  };
  ctx.client.onEngine((ev) => record(ev));
  ctx.client.onSignal((ev) => record(ev));
}

// ---------------------------------------------------------------------------
// brain-session.json 状态文件（phase 惰性验证载体——e2e-mcp spawn 写初始态，brain-link 读 + 推进）
// plan 66：{sessionId, at, phase: 环境准备|执行|复盘, ready}——phase 由确定性工程维护，非大脑自报
// ---------------------------------------------------------------------------

/** brain-session.json 内容（phase/ready 扩展——决策 3/6） */
interface BrainSessionState {
  sessionId: string;
  at: string;
  phase: TaskPhase;
  ready: boolean;
}

/** 大脑会话状态读取（跨服务共享状态文件——e2e-mcp spawn 写 `${stateDir}/brain-session.json`；
 *  brain-link target 只有 cerebellum、无大脑引用，经共享文件解耦；读失败/缺 sessionId → null） */
async function readBrainSessionFile(filePath: string): Promise<BrainSessionState | null> {
  try {
    const { readFileSync } = await import("node:fs");
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as Record<string, unknown>;
    if (typeof parsed.sessionId !== "string" || parsed.sessionId.length === 0) return null;
    return {
      sessionId: parsed.sessionId,
      at: typeof parsed.at === "string" ? parsed.at : "",
      // phase 容错：仅认执行/复盘（确定性工程写入）；其余（含缺省）→ 环境准备
      phase: parsed.phase === "执行" || parsed.phase === "复盘" ? parsed.phase : "环境准备",
      ready: parsed.ready === true,
    };
  } catch {
    return null;
  }
}

/** 大脑会话状态写回（phase 推进——环境准备 → 执行；失败静默，下次 cu_status 重试） */
async function writeBrainSessionFile(filePath: string, state: BrainSessionState): Promise<void> {
  try {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const { dirname } = await import("node:path");
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(state), "utf-8");
  } catch { /* 写失败不阻断（phase 推进失败 → 下次 cu_status 重试验证） */ }
}

// ---------------------------------------------------------------------------
// hook 检测 + 注入大脑（plan 53 Step 2——确定性：cu_act 直接调用结果触发）
// ---------------------------------------------------------------------------

/**
 * hook 触发注入（Step 15：信号源 = cu_act 直接调用结果——fire-and-forget，同步段完成全部状态机
 * 操作——节流检查/置位原子化，防同 tick 并发双注入）。
 * ① 熔断检查（无进展 ≥HOOK_STALL_LIMIT 步 → 停注入）；
 * ② 节流：窗口内完成信号 → 挂 pending 并入最近一次注入（不丢关键完成事件）；
 * ③ 窗口外 → 同步置位 lastInjectedAt → fire-and-forget injectBrain。
 * 返回是否触发本次注入（false = 熔断停注入 / 节流并入 pending——信号已消费不丢，并入最近注入）。
 */
function maybeInjectBrain(ctx: TargetCtx, signal: HookCompleteSignal): boolean {
  // ① 熔断：无进展停注入（大脑可 cu_status trace / cu_act 干预）
  if (ctx.hook.stalled) return false;
  const nowMs = Date.now();
  // ② 节流窗口内 → 挂 pending（并入最近一次注入；防风暴 + 不丢连续动作完成事件）
  if (ctx.hook.lastInjectedAt > 0 && nowMs - ctx.hook.lastInjectedAt < HOOK_INJECT_MIN_INTERVAL_MS) {
    ctx.hook.pending.push({ signal, rawOutput: signal.rawOutput });
    return false;
  }
  // ③ 检查/置位同一同步段（原子——await readBrainSession 完成后才置位会产生竞态窗口，同 tick 双注入）
  ctx.hook.lastInjectedAt = nowMs;
  void injectBrain(ctx, signal, nowMs);
  return true;
}

/** 注入大脑决策请求（agent-server 会话注入，run=true 自动唤醒大脑 LLM 决策）；
 *  outputSummary = thought 归并块（最近思考，design 契约）+ tool_call 摘要（含节流合并 pending）。
 *  plan 66 去 step：注入消息不再带"第 N 步"（小脑无状态，动作计数多余）；stalled 检测基于摘要 noProgress 不变。 */
async function injectBrain(
  ctx: TargetCtx,
  signal: HookCompleteSignal,
  nowMs: number,
): Promise<void> {
  try {
    const brainSession = await readBrainSessionFile(ctx.brainSessionFile);
    if (brainSession === null) return; // 无大脑会话（未 spawn 或已清）→ 不注入
    // 节流合并：pending（窗口内到达的完成信号）并入本次注入（不丢关键完成事件）
    const pending = [...ctx.hook.pending];
    ctx.hook.pending = [];
    // thought 归并块（design 契约：outputSummary = thought 归并 + tool_call 摘要）——取缓冲中最近思考块
    let thoughtText: string | null = null;
    for (let i = ctx.events.length - 1; i >= 0; i--) {
      if (ctx.events[i].processed.type === "thought_block") {
        thoughtText = ctx.events[i].processed.content;
        break;
      }
    }
    const toolSummary = summarizeToolCall(signal.toolName, signal.status, signal.rawOutput);
    const pendingSummaries = pending.map((p) =>
      summarizeToolCall(p.signal.toolName, p.signal.status, p.rawOutput ?? undefined));
    const summaryParts = [
      ...(thoughtText !== null ? [`思考：${thoughtText}`] : []),
      `工具：${toolSummary}`,
      ...(pendingSummaries.length > 0 ? [`另完成 ${pendingSummaries.length} 个动作（节流合并）：${pendingSummaries.join("；")}`] : []),
    ];
    const msg: BrainInjectionMessage = {
      toolName: signal.toolName,
      outputSummary: summaryParts.join("\n"),
      request: "请决策下一步动作（要不要做某件事/做什么）",
    };
    const content = `小脑动作完成（${msg.toolName}）。输出摘要:\n${msg.outputSummary}\n${msg.request}`;
    // 无进展熔断：注入摘要与上次相同（连续动作输出无变化）→ 停注入 + 记日志
    const fingerprint = msg.outputSummary;
    if (ctx.hook.lastSummary !== null && fingerprint === ctx.hook.lastSummary) {
      ctx.hook.noProgress++;
      if (ctx.hook.noProgress >= HOOK_STALL_LIMIT) {
        ctx.hook.stalled = true;
        process.stderr.write(
          `[brain-link] hook 熔断：连续 ${HOOK_STALL_LIMIT} 步无进展（注入摘要无变化）——停注入防风暴；大脑可 cu_status trace 回溯 / cu_act 下发新动作恢复\n`,
        );
        return; // 熔断不注入（大脑仍在会话，可 cu_status/cu_act 主动查）
      }
    } else {
      ctx.hook.noProgress = 0;
    }
    ctx.hook.lastSummary = fingerprint;
    // 共享底层注入（plan 53 Step 16）：injectBrainMessage(run=true)——busy 保护（pit90：查 agent-server
    //   实时状态，RUNNING 延迟重试 ≤10s 放弃不打断）+ sendMessage 唤醒 agent loop（agent loop 注入统一入口，
    //   与 e2e_steer 的 run=false 入队共享同一底层；节流/熔断/thought 归并专属小脑完成信号，保留在本模块不共享）
    await injectBrainMessage(ctx.client, brainSession.sessionId, content);
    // 方案 C（plan 53 Step 8）：注入即唤醒（sendMessage run=true——running 打断 / finished 启动新 run）；
    // 普通会话无 goal loop，无需 goal/resume 恢复（删 steer 机制的 goalResumeAny 恢复块）
  } catch (e) {
    process.stderr.write(`[brain-link] hook 注入大脑失败: ${(e as Error)?.message ?? String(e)}\n`);
  }
}

/** 熔断恢复（cu_act 新动作下发后调用——stalled 停注入后大脑下发新动作 = 新进展信号，恢复注入） */
function resetHookStall(ctx: TargetCtx): void {
  ctx.hook.noProgress = 0;
  ctx.hook.lastSummary = null;
  ctx.hook.stalled = false;
}

// ---------------------------------------------------------------------------
// plan 66：纯文本返回组装（决策 1——成功零开销 body 直出；失败行尾 `[error: 描述]` 数据非 isError）
// ---------------------------------------------------------------------------

/** 工具结果 → 纯文本摘要（成功 body——数组 top-N 行、对象 JSON 紧凑、超长截断） */
function summarizePlain(r: unknown, max = PLAIN_TEXT_SUMMARY_CHARS): string {
  if (r === undefined || r === null) return "";
  if (Array.isArray(r)) {
    const shown = r.slice(0, TOOL_OUTPUT_TOP_N);
    const lines = shown.map((x) => JSON.stringify(x));
    return r.length > shown.length
      ? `${lines.join("\n")}\n…（共 ${r.length} 项，仅展示前 ${shown.length}）`
      : lines.join("\n");
  }
  if (typeof r === "string") return r.length > max ? `${r.slice(0, max)}…<clipped>` : r;
  if (typeof r === "number" || typeof r === "boolean") return String(r);
  let json: string;
  try { json = JSON.stringify(r); } catch { return String(r); }
  if (json === undefined) return String(r);
  return json.length > max ? `${json.slice(0, max)}…<clipped>` : json;
}

/** 成功 body 组装：`{command} ok` + 结果摘要（无结果零开销不加） */
function formatPlainResult(command: string, exec: ScreenToolCallResult): string {
  if (!exec.ok) return `[error: ${exec.error ?? "screen-tools 调用失败"}]`;
  const body = summarizePlain(exec.result);
  return body.length === 0 ? `${command} ok` : `${command} ok ${body}`;
}

// ---------------------------------------------------------------------------
// cu_act / cu_observe 执行（command 分发器——plan 66 决策 5：简短 command + 扁平参数 → screen_* tool + args 重组，引擎零改动）
// ---------------------------------------------------------------------------

/**
 * phase 门禁（plan 68——用户拍板：三分屏确定性验收是环境搭建 phase 的一环，完成才进下一 phase）：
 *   phase=环境准备 时 cu_act 只允许搭屏 command（三分屏搭建最小集），非搭屏 command 拒绝；
 *   phase=执行/复盘 或 无 brain-session.json → null（全放行，行为不变）。
 *   返回 { allow, diagnosis }——diagnosis 复用三分屏验收诊断（pit90：缺哪屏），给大脑明确下一步。
 */
async function phaseGateForCuAct(ctx: TargetCtx): Promise<{ allow: readonly string[]; diagnosis: string } | null> {
  const session = await readBrainSessionFile(ctx.brainSessionFile);
  if (session === null || session.phase !== "环境准备") return null; // 执行/复盘/无状态 → 全放行
  // 搭屏白名单：三分屏搭建最小集（act 激活 / click 点图标 / hotkey 贴屏+开观测页 / layout 排布 / type 输入观测页 URL）
  //   ——list/perceive/region/title/size 观察类走 cu_observe（本函数只管 cu_act 动作面）
  const allow = ["act", "click", "hotkey", "layout", "type"] as const;
  // 诊断：复用三分屏验收（缺哪屏）——非搭屏动作被拒时告诉大脑差什么
  const check = await checkThreeScreenReady(ctx);
  return { allow, diagnosis: check.diagnosis ?? "三分屏未就位（可先 cu_status status 看诊断）" };
}

/**
 * cu_act 单动作执行（plan 66 command 分发器 + 决策 1 纯文本返回）：
 *   command ∈ ACT_COMMAND_MAP（简短动作名）→ 映射 screen_* 引擎工具 + 扁平参数重组 →
 *   必填字段校验（getScreenToolSchema——单一事实源引擎 schema 投影/镜像）→ 直接调 screen-tools（8123）。
 *   执行结果（成功/失败/超时）直接注入大脑决策请求（hook 信号源）；失败返回 `[error: ...]` 文本（数据非 isError）。
 * 返回纯文本 body（成功 `click ok ...`；失败 `[error: ERR_OPENHANDS_TOOLS_CU_ACT ...]`）。
 */
async function dispatchSingleAction(ctx: TargetCtx, args: Record<string, unknown>): Promise<string> {
  try {
    const command = typeof args.command === "string" ? args.command : "";
    const mapping = ACT_COMMAND_MAP[command];
    if (mapping === undefined) {
      throw new Error(
        `[ERR_OPENHANDS_TOOLS_CU_ACT] cu_act: command 非法（${command === "" ? "空" : command}）——合法命令: ${Object.keys(ACT_COMMAND_MAP).join(", ")}`,
      );
    }
    // phase 门禁（plan 68——用户拍板：三分屏确定性验收是环境搭建 phase 的一环，完成才进下一 phase）：
    //   phase=环境准备 时 cu_act 只允许搭屏 command（三分屏搭建最小集），非搭屏 command 拒绝——
    //   防大脑"三分屏未就位就打开文件/乱点/重搭布局"（e2e 第 3 轮实测：验收门禁形同虚设，cu_act 不查 phase）。
    //   phase=执行/复盘 或 无状态文件 → 全放行（行为不变）。
    const phaseGate = await phaseGateForCuAct(ctx);
    if (phaseGate !== null && !phaseGate.allow.includes(command)) {
      return `[error: ERR_OPENHANDS_TOOLS_PHASE_GATE cu_act: 环境准备阶段只允许搭屏动作（command 白名单: ${phaseGate.allow.join("/")}），${command} 被拒——三分屏就位（cu_status ready=true）后 phase 自动转执行，才允许打开文件/阅读。诊断: ${phaseGate.diagnosis}]`;
    }
    const tool = mapping.tool;
    // 扁平参数重组：剥 command 键（非引擎参数），其余透传；remap 存在按需重组（当前命令全为同形参数）
    const { command: _command, ...rest } = args;
    const toolArgs = mapping.remap !== undefined ? mapping.remap(rest) : rest;
    // 必填字段校验（schema = getScreenToolSchema——描述与校验同源；缺参不静默走引擎默认值）
    const schema = getScreenToolSchema(tool);
    const required = schema?.inputSchema.required ?? [];
    const missing = required.filter((f) => !(f in toolArgs));
    if (missing.length > 0) {
      throw new Error(`[ERR_OPENHANDS_TOOLS_CU_ACT] cu_act: ${command}（→${tool}）缺必填参数: ${missing.join(", ")}（schema 必填: ${required.join(", ") || "无"}）`);
    }
    // Step 15：直接调 screen-tools（程序调用，工具必然执行）——失败/超时不抛错（hook 信号源三态）
    const exec = await withTimeout(ctx.screenTools.call(tool, toolArgs), SCREEN_TOOL_CALL_TIMEOUT_MS, `screen-tools.${tool}`)
      .catch((e) => ({ ok: false, result: undefined, error: String((e as Error)?.message ?? e) } as ScreenToolCallResult));
    // 上次执行结果（cu_status 语义——当前步骤状态）
    // 注意：stalled 恢复判断必须基于**本次执行前**的 lastAction（prevAction）——先更新再判断会
    // 使 `prevAction.tool !== tool` 恒 false（本次动作覆盖旧值），熔断永远不恢复
    const prevAction = ctx.lastAction;
    ctx.lastAction = { tool, ok: exec.ok, ...(exec.error !== undefined ? { error: exec.error } : {}), at: new Date().toISOString() };
    // hook 信号源 = 直接调用结果（Step 15）——构造完成信号 → 注入大脑决策请求（节流/熔断/大脑状态检查管线复用）
    const signal: HookCompleteSignal = {
      seq: ctx.seq,
      toolName: tool,
      status: exec.ok ? "completed" : "error",
      at: new Date().toISOString(),
      rawOutput: exec.ok ? JSON.stringify(exec.result) : exec.error,
    };
    // stalled 恢复（Step 15）：大脑下发与上次**不同**的动作 = 干预信号 → 恢复注入
    // （同动作重复 = 风暴延续不恢复——防"同动作反复熔断-恢复"抖动；熔断触发后大脑可 cu_status
    //  看 stalled 标志，下发新动作即恢复）
    if (ctx.hook.stalled && prevAction !== null && prevAction.tool !== tool) {
      resetHookStall(ctx);
    }
    maybeInjectBrain(ctx, signal);
    return formatPlainResult(command, exec);
  } catch (e) {
    return `[error: ${(e as Error)?.message ?? String(e)}]`;
  }
}

/**
 * cu_observe 只读观察（plan 66 command 分发器——大脑眼睛）：command ∈ OBSERVE_COMMAND_MAP（感知白名单）
 *   → 直接调 screen-tools，**同步返回纯文本**（不经 cu_act→hook 注入异步链路——大脑这一轮内直接拿结果决策）；
 *   操作类命令（click/type/hotkey/act/scroll/layout）不在白名单 → 拒绝（ERR_OPENHANDS_TOOLS_OBSERVE——大脑只决策不下手）。
 *   **只读保证**：白名单全是感知类（读）；本通道不触发注入（观察不打断大脑）。
 */
async function dispatchObserve(ctx: TargetCtx, args: Record<string, unknown>): Promise<string> {
  try {
    const command = typeof args.command === "string" ? args.command : "";
    const mapping = OBSERVE_COMMAND_MAP[command];
    if (mapping === undefined) {
      throw new Error(
        `[ERR_OPENHANDS_TOOLS_OBSERVE] cu_observe: command 非法（${command === "" ? "空" : command}）——cu_observe 是只读观察通道，仅感知类命令（${Object.keys(OBSERVE_COMMAND_MAP).join(", ")}）；操作类（click/type/hotkey/act/scroll/layout）经 cu_act 小脑执行`,
      );
    }
    const tool = mapping.tool;
    const { command: _command, ...rest } = args;
    const toolArgs = rest;
    // 必填参数校验与 cu_act 同源（getScreenToolSchema）——缺参不静默走引擎默认值
    const schema = getScreenToolSchema(tool);
    const required = schema?.inputSchema.required ?? [];
    const missing = required.filter((f) => !(f in toolArgs));
    if (missing.length > 0) {
      throw new Error(`[ERR_OPENHANDS_TOOLS_OBSERVE] cu_observe: ${command}（→${tool}）缺必填参数: ${missing.join(", ")}（schema 必填: ${required.join(", ") || "无"}）`);
    }
    // 同步请求-响应（观察不注入大脑——大脑决策通道，与 cu_act 行动通道并行）
    const exec = await withTimeout(ctx.screenTools.call(tool, toolArgs), SCREEN_TOOL_CALL_TIMEOUT_MS, `screen-tools.${tool}`)
      .catch((e) => ({ ok: false, result: undefined, error: String((e as Error)?.message ?? e) } as ScreenToolCallResult));
    return formatPlainResult(command, exec);
  } catch (e) {
    return `[error: ${(e as Error)?.message ?? String(e)}]`;
  }
}

// ---------------------------------------------------------------------------
// cu_status trace 全量回溯（plan 53 Step 4——壳事件搜索封装 + 事件加工 + 游标/类型过滤；
// plan 66：cu_trace/cu_get_events 并入 cu_status 的 trace command）
// ---------------------------------------------------------------------------

/** 原始壳事件类型（OpenHands ConversationEvent.type 投影——与 transport parseWsEvent 同源字段） */
function rawEventType(raw: unknown): string {
  if (typeof raw === "object" && raw !== null) {
    const t = (raw as Record<string, unknown>).type;
    if (typeof t === "string") return t;
  }
  return "";
}

/** 类型过滤（trace type 参数——tool_call/agent_message/state_update/all） */
function matchesTraceType(raw: unknown, type: string): boolean {
  const t = rawEventType(raw);
  switch (type) {
    case "tool_call": return t === "acp_tool_call" || t === "ACPToolCallEvent";
    case "agent_message": return t === "agent_message_chunk" || t === "MessageEvent" || t === "message";
    case "state_update": return t === "conversation_state_update" || t === "ConversationStateUpdateEvent";
    default: return true;
  }
}

/** 原始壳事件 → ProcessedEvent（trace 加工——与流式管线共享摘要函数；回溯无流式归并） */
function processRawShellEvent(raw: unknown, seq: number): ProcessedEvent | null {
  if (typeof raw !== "object" || raw === null) return null;
  const ev = raw as Record<string, unknown>;
  const t = rawEventType(raw);
  const at = typeof ev.at === "string" ? ev.at : new Date().toISOString();
  if (t === "acp_tool_call" || t === "ACPToolCallEvent") {
    const name = String(ev.title ?? ev.tool_name ?? "");
    const status = String(ev.status ?? "");
    return {
      seq,
      type: "tool_call_summary",
      content: summarizeToolCall(name, status, typeof ev.raw_output === "string" ? ev.raw_output : undefined),
      at,
    };
  }
  if (t === "conversation_state_update" || t === "ConversationStateUpdateEvent") {
    const value = ev.value as Record<string, unknown> | undefined;
    return {
      seq,
      type: "state_change",
      content: `state_update: ${String(value?.execution_status ?? ev.status ?? "")}`,
      at,
    };
  }
  if (t === "agent_message_chunk" || t === "MessageEvent" || t === "message") {
    const content = ev.content;
    const text = Array.isArray(content)
      ? content.map((c) => (c as { text?: string }).text ?? "").join("")
      : String(ev.text ?? "");
    return text.length > 0 ? { seq, type: "raw", content: text, at } : null;
  }
  return { seq, type: "raw", content: summarizeText(JSON.stringify(ev)), at };
}

/** 游标 + 类型过滤 → CuTraceResult。游标语义（审查违规 2 修复登记）：
 *  seq = **壳事件合并列表中的位置 1-based（跨页连续，含被过滤条目占位）**——after 跳过已消费位置，
 *  next_after = 最后处理位置，增量衔接不重复。
 *  坐标独立性：本游标是"壳事件列表位置"，与旧 cu_get_events 的本地事件缓冲 seq（订阅期递增）**不互通**——
 *  只承担"已消费到哪"的增量衔接，不保证与本地序号一致（两坐标系各自自洽）。 */
function toTraceResult(rawEvents: unknown[], after: number, type: string): CuTraceResult {
  const events: ProcessedEvent[] = [];
  let nextAfter = after;
  let idx = 0;
  for (const raw of rawEvents) {
    idx++;
    if (idx <= after) continue; // 已消费位置跳过（游标增量）
    nextAfter = idx;
    const pe = processRawShellEvent(raw, idx);
    if (pe === null) continue;
    if (type !== "all" && !matchesTraceType(raw, type)) continue;
    events.push(pe);
  }
  return { events, next_after: nextAfter };
}

// ---------------------------------------------------------------------------
// cu_status status：phase 惰性验证（决策 6——三分屏 win API 确定性检查，非大脑自报）
// ---------------------------------------------------------------------------

/** 三分屏布局标准（plan 63 坐标——2560 屏宽基准，归一化 0.25/0.25/0.5）：
 *  终端左 x0/w640、观测中 640/w640、操作面右 1280/w1280 */
interface ThreeScreenPane {
  pane: "terminal" | "dashboard" | "vscode";
  x: number;
  width: number;
  titleHints: string[];
}

/**
 * 三分屏期望几何（决策 6——动态换算，与搭屏同源）：默认归一化 0.25/0.25/0.5（2560 屏 → 640/640/1280）；
 *  非 2560 屏或 env OH_THREE_SCREEN_NORM 覆盖时按实际屏宽 × 归一化换算（不赌固定像素——审查 🟡-3 修复）。
 *  返回归一化默认（调用方按 screen_screen_size 实际宽度换算绝对几何）。
 */
const THREE_SCREEN_NORM_DEFAULT = { left: 0.25, mid: 0.25, right: 0.5 };

/** 解析三分屏归一化（env OH_THREE_SCREEN_NORM 覆盖——与 computer-use-user-interact resolveThreeScreenNorm 同逻辑，brain-link 零 import 该文件） */
function resolveThreeScreenNormForPhase(): { left: number; mid: number; right: number } {
  const raw = process.env.OH_THREE_SCREEN_NORM;
  if (raw === undefined) return THREE_SCREEN_NORM_DEFAULT;
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 1)) {
    return THREE_SCREEN_NORM_DEFAULT;
  }
  return { left: parts[0], mid: parts[1], right: parts[2] };
}

/** screen_windows_list 原始返回 → 窗口数组（兼容数组 / {windows} / {data} 三种形状——与 screen-tools toWindows 同源） */
function normalizeWindows(raw: unknown): Array<Record<string, unknown>> {
  let arr: unknown = raw;
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "object" && raw !== null) {
    const o = raw as Record<string, unknown>;
    const w = Array.isArray(o.windows) ? o.windows : Array.isArray(o.data) ? o.data : o.windows;
    arr = w ?? o.data;
  }
  if (!Array.isArray(arr)) return [];
  return arr.filter((w): w is Record<string, unknown> => typeof w === "object" && w !== null);
}

/** 窗口几何提取（兼容 {rect:{x,width}} / 扁平 {x,width} / rect:[x,y,w,h] 数组形态） */
function windowRect(w: Record<string, unknown>): { x: number; width: number } | null {
  const r = w.rect as unknown;
  if (Array.isArray(r) && r.length >= 4 && r.slice(0, 4).every((n) => typeof n === "number")) {
    return { x: Number(r[0]), width: Number(r[2]) };
  }
  if (typeof r === "object" && r !== null) {
    const o = r as Record<string, unknown>;
    if (typeof o.x === "number" && typeof o.width === "number") return { x: o.x, width: o.width };
    if (typeof o.left === "number" && typeof o.right === "number" && typeof o.top === "number" && typeof o.bottom === "number") {
      return { x: o.left, width: o.right - o.left };
    }
  }
  if (typeof w.x === "number" && typeof w.width === "number") return { x: w.x, width: w.width };
  return null;
}

/**
 * 三分屏就位判定（决策 6——phase=环境准备 时 cu_status.status 调用触发；win API 毫秒级确定性，非 OCR）：
 *   ① screen_screen_size 取实际屏宽 → 归一化（默认 0.25/0.25/0.5，env OH_THREE_SCREEN_NORM 覆盖）换算
 *     三窗期望几何（终端 x0/w1、观测 w1/w2、操作面 w1+w2/w3，与搭屏同源——审查 🟡-3 修复，不赌固定 2560 像素）；
 *   ② screen_windows_list → 三窗口（终端/观测/操作面）标题匹配 + 几何就位（±容差）；全就位 = true。
 *   失败/不可达 → false（phase 保持环境准备，下次重试）。
 *   返回 {ok, diagnosis}——ok=false 时 diagnosis 说明"哪一屏缺/哪一窗不匹配 + 实际 vs 期望几何"
 *   （坑 90：大脑盲目重搭布局根因 = 验收只返回布尔，大脑不知道"缺观测页"vs"布局比例不对"）。
 */
async function checkThreeScreenReady(ctx: TargetCtx): Promise<{ ok: boolean; diagnosis?: string }> {
  // ① 实际屏宽（screen_screen_size——{width, height}；失败/不可达 → 无法换算期望几何 → 未就绪）
  const sizeExec = await withTimeout(ctx.screenTools.call("screen_screen_size", {}), SCREEN_TOOL_CALL_TIMEOUT_MS, "screen-tools.screen_screen_size")
    .catch((e) => ({ ok: false, result: undefined, error: String((e as Error)?.message ?? e) } as ScreenToolCallResult));
  if (!sizeExec.ok) return { ok: false, diagnosis: `无法获取屏幕尺寸（screen_screen_size 失败：${sizeExec.error ?? "未知"}）——无法验证三分屏` };
  const screenWidth = Number((sizeExec.result as Record<string, unknown> | undefined)?.width);
  if (!Number.isFinite(screenWidth) || screenWidth <= 0) return { ok: false, diagnosis: `屏幕宽度非法（${screenWidth}）——无法验证三分屏` };
  // 归一化 → 绝对像素期望几何（与搭屏 workflow 同源换算：w1=left×width, w2=mid×width, w3=余量）
  const norm = resolveThreeScreenNormForPhase();
  const w1 = Math.round(norm.left * screenWidth);
  const w2 = Math.round(norm.mid * screenWidth);
  const expected: ThreeScreenPane[] = [
    { pane: "terminal", x: 0, width: w1, titleHints: ["kimi", "terminal", "终端", "user"] },
    { pane: "dashboard", x: w1, width: w2, titleHints: ["dashboard", "8124", "观测"] },
    { pane: "vscode", x: w1 + w2, width: screenWidth - w1 - w2, titleHints: ["visual studio code", "vscode", "vs code"] },
  ];
  // ② 窗口几何 + 标题匹配
  const exec = await withTimeout(ctx.screenTools.call("screen_windows_list", {}), SCREEN_TOOL_CALL_TIMEOUT_MS, "screen-tools.screen_windows_list")
    .catch((e) => ({ ok: false, result: undefined, error: String((e as Error)?.message ?? e) } as ScreenToolCallResult));
  if (!exec.ok) return { ok: false, diagnosis: `无法枚举窗口（screen_windows_list 失败：${exec.error ?? "未知"}）——无法验证三分屏` };
  const windows = normalizeWindows(exec.result);
  const missing: string[] = [];
  for (const pane of expected) {
    const match = windows.find((w) => {
      const rect = windowRect(w);
      if (rect === null) return false;
      const title = String(w.title ?? "");
      const geoHit = Math.abs(rect.x - pane.x) <= 40 && Math.abs(rect.width - pane.width) <= 80;
      // terminal：纯位置定位（kimi 终端标题随内部视图变——/mcp-config 等硬编码标题不可靠，坑 95）；
      //   只要 x=0 最左列 + 宽度≈w1 即命中（三分屏 layout 后屏1 必然在 x=0，标题不参与判断）
      if (pane.pane === "terminal") {
        return rect.x <= 40 && Math.abs(rect.width - pane.width) <= 80;
      }
      const titleHit = pane.titleHints.some((h) => title.toLowerCase().includes(h));
      return titleHit && geoHit;
    });
    if (match === undefined) {
      // terminal 缺失诊断 = 位置问题（最左列 x=0 无窗口/宽度不符）；dashboard/vscode = 标题+几何
      if (pane.pane === "terminal") {
        const atLeft = windows.find((w) => {
          const rect = windowRect(w);
          return rect !== null && rect.x <= 40;
        });
        missing.push(
          atLeft === undefined
            ? `屏「terminal」（最左列 x=0，w≈${pane.width}）未找到——左列无窗口（可能未打开终端或 layout 未排到左列，用 cu_act layout 将终端摆到 left_hwnd）`
            : `屏「terminal」（最左列 x=0，w≈${pane.width}）几何不符——左列窗口实际 x=${windowRect(atLeft)?.x ?? "?"} w=${windowRect(atLeft)?.width ?? "?"}（kimi 终端标题随视图变不参与判定，只需位置在左列）`,
        );
      } else {
        // 诊断：该窗是否完全缺失（无标题匹配）还是几何不匹配（标题匹配但位置/宽度不符）
        const byTitle = windows.find((w) => pane.titleHints.some((h) => String(w.title ?? "").toLowerCase().includes(h)));
        if (byTitle === undefined) {
          missing.push(`屏「${pane.pane}」（${pane.titleHints.join("/")}）未找到——期望 x=${pane.x} w=${pane.width}，可能未打开或窗口标题不符`);
        } else {
          const rect = windowRect(byTitle);
          missing.push(
            `屏「${pane.pane}」（${pane.titleHints.join("/")}）几何不符——实际 x=${rect?.x ?? "?"} w=${rect?.width ?? "?"}，期望 x=${pane.x}±40 w=${pane.width}±80（用 cu_act layout 重排到正确位置）`,
          );
        }
      }
    }
  }
  if (missing.length > 0) {
    return { ok: false, diagnosis: `三分屏未就位（缺 ${missing.length} 屏）：${missing.join("；")}` };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 目标路由：cu_* → cerebellum
// ---------------------------------------------------------------------------
class BrainLinkServer {
  private readonly targets = new Map<string, TargetCtx>();
  private closed = false;
  private readonly stateDirBase: string;
  private readonly brainSessionFile: string;
  private readonly screenToolsCaller: ScreenToolsCaller;

  constructor(
    private readonly input: Readable,
    private readonly output: Writable,
    private readonly injectedTransport?: ITransport,
    options: { stateDir?: string; brainSessionFile?: string; screenTools?: ScreenToolsCaller } = {},
  ) {
    this.stateDirBase = options.stateDir ?? ENV.stateDir;
    // 测试接缝自洽（小问题 9）：只注入 stateDir 时 brain-session.json 跟随（不指向真实 ENV.stateDir）
    this.brainSessionFile = options.brainSessionFile ?? `${this.stateDirBase}/brain-session.json`;
    // Step 15：cu_act 直调 screen-tools 的调用器（测试注入 mock；默认 http JSON-RPC 连 8123）
    this.screenToolsCaller = options.screenTools ?? defaultScreenToolsCaller;
  }

  private targetFor(name: string): TargetCtx | null {
    return this.targets.get(name) ?? null;
  }

  private async ensureCerebellum(): Promise<TargetCtx> {
    const existing = this.targetFor("cerebellum");
    if (existing !== null) return existing;
    return this.createTarget();
  }

  private async createTarget(): Promise<TargetCtx> {
    // 每个 target 独立 client + 独立 transport（状态由壳统一管理，不落本地）。
    // per-target 独立 state dir 隔离（坑 50：共享目录会被残留 running 状态污染）。
    const name: "cerebellum" = "cerebellum";
    const mcpConfigJson = ENV.cerebellumMcpConfig;
    const workDir = process.env.OH_WORKDIR ?? ENV.projectRoot;
    // 测试接缝：injectedTransport 注入（hook/事件加工/cu_trace 单测 mock）——真实 = makeTransport 连壳
    const transport = this.injectedTransport ?? makeTransport(workDir, mcpConfigJson);
    const stateDir = `${this.stateDirBase}/brain-link-${name}`; // per-target 独立 state dir
    const client = createOpenHandsClient({
      dir: stateDir,
      transport,
    });
    const ctx: TargetCtx = {
      name,
      client,
      transport,
      stateDir,
      screenTools: this.screenToolsCaller,
      lastAction: null,
      events: [],
      seq: 0,
      thoughtPending: null,
      hook: { lastInjectedAt: 0, pending: [], noProgress: 0, lastSummary: null, stalled: false },
      brainSessionFile: this.brainSessionFile,
    };
    this.targets.set(name, ctx);
    attachEventSink(ctx);
    return ctx;
  }

  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    // plan 66：工具面 7 → 3（cu_act/cu_observe/cu_status——旧 cu_get_events/cu_trace 并入 cu_status trace、
    //   cu_input_method 并入 cu_observe input_method、cu_schema 移除）；command 分发器在 callCerebellum 内
    if (name === "cu_status" || name === "cu_act" || name === "cu_observe") {
      const ctx = await this.ensureCerebellum();
      return this.callCerebellum(ctx, name, args);
    }
    throw new Error(`unknown tool: ${name}`);
  }

  private async callCerebellum(ctx: TargetCtx, name: string, args: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case "cu_status": {
        // plan 66：command 分发（status = 任务状态 phase 惰性验证；trace = 历史回溯——含旧 cu_trace/cu_get_events 语义）
        const command = typeof args.command === "string" ? args.command : "";
        if (command === "status") return this.cuStatus(ctx);
        if (command === "trace") return this.cuTrace(ctx, args);
        return `[error: ERR_OPENHANDS_TOOLS_CU_STATUS cu_status: command 非法（${command === "" ? "空" : command}）——合法命令: status/trace]`;
      }
      case "cu_act":
        // plan 66：{command, ...扁平参数} → command 分发器（简短动作名 → 引擎 screen_* tool + args 重组）
        return dispatchSingleAction(ctx, args);
      case "cu_observe":
        // plan 66：只读观察（感知白名单 command → 引擎工具同步返回）
        return dispatchObserve(ctx, args);
      default:
        throw new Error(`unknown cerebellum tool: ${name}`);
    }
  }

  /** cu_status.status——任务状态（决策 3：phase + ready + last_action + stalled，**无 step**）；
   *  phase 惰性验证（决策 6）：phase=环境准备 → screen_windows_list 检查三分屏 → 就位写 phase=执行/ready=true；
   *  无会话状态文件 → 默认环境准备未就绪（不验证——无会话上下文）。 */
  private async cuStatus(ctx: TargetCtx): Promise<string> {
    const session = await readBrainSessionFile(ctx.brainSessionFile);
    let phase: TaskPhase = "环境准备";
    let ready = false;
    let screenDiag: string | undefined; // 坑 90：三分屏验收失败诊断（缺哪屏/哪窗几何不符）
    if (session !== null) {
      phase = session.phase;
      ready = session.ready;
      if (phase === "环境准备") {
        const check = await checkThreeScreenReady(ctx);
        if (check.ok) {
          phase = "执行";
          ready = true;
          await writeBrainSessionFile(ctx.brainSessionFile, { ...session, phase, ready });
        } else {
          // 坑 90：验收失败带诊断——大脑知道"缺哪一屏/哪窗几何不符"，不再盲目重搭布局
          screenDiag = check.diagnosis;
        }
      }
    }
    const status: CuStatusResult = { ok: true, phase, ready, last_action: ctx.lastAction, stalled: ctx.hook.stalled };
    const la = status.last_action === null
      ? "null"
      : `${status.last_action.tool}(${status.last_action.ok ? "ok" : "error"})`;
    return screenDiag !== undefined
      ? `ok phase=${status.phase} ready=${status.ready} stalled=${status.stalled} last_action=${la} 三分屏诊断: ${screenDiag}`
      : `ok phase=${status.phase} ready=${status.ready} stalled=${status.stalled} last_action=${la}`;
  }

  /** cu_status trace——小脑全量事件历史回溯（旧 cu_trace + cu_get_events 并入；壳事件搜索 + 翻页 + 游标/类型过滤） */
  private async cuTrace(ctx: TargetCtx, args: Record<string, unknown>): Promise<string> {
    try {
      const c = ctx.client;
      const snapshot = c.status();
      if (snapshot.session_id === null) {
        throw new Error("[ERR_OPENHANDS_TOOLS_CU_TRACE] cu_status trace: 无小脑会话（无历史事件可回溯——小脑会话暂留不执行，无会话则壳无事件可查）");
      }
      const limit = typeof args.limit === "number" ? args.limit : 100;
      const type = typeof args.type === "string" ? args.type : "all";
      const after = typeof args.after === "number" ? args.after : 0;
      // 循环翻页（审查违规 2 修复）：next_page_id 透传取后续页（历史事件可达），合并全部页；
      // 翻页上限 TRACE_MAX_PAGES 防无限（超大会话——位置游标自洽，大脑可多次调用续回溯）
      const rawEvents: unknown[] = [];
      let pageId: string | undefined;
      for (let page = 0; page < TRACE_MAX_PAGES; page++) {
        const pageResult = await c.sessionOps.eventsPaged(snapshot.session_id, limit, pageId);
        rawEvents.push(...pageResult.items);
        if (pageResult.next_page_id === null) break;
        pageId = pageResult.next_page_id;
      }
      const result = toTraceResult(rawEvents, after, type);
      if (result.events.length === 0) return `trace ok（无事件，after=${after}）`;
      const lines = result.events.map((e) => `[${e.seq}] ${e.type} ${e.content}`);
      return `trace ok（${result.events.length} 条，next_after=${result.next_after}）\n${lines.join("\n")}`;
    } catch (e) {
      return `[error: ${(e as Error)?.message ?? String(e)}]`;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
  }

  /** 完整工具面（plan 66：cu_act/cu_observe/cu_status 3 工具——描述自包含静态，无运行时 schema 拉取） */
  buildToolsList(): ToolDef[] {
    return [CU_ACT_TOOL, CU_OBSERVE_TOOL, CU_STATUS_TOOL];
  }
}

// ---------------------------------------------------------------------------
// MCP stdio 协议分发
// ---------------------------------------------------------------------------
export function startBrainLinkServer(options: Partial<BrainLinkServerOptions> = {}): { close(): void } {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const toolTimeoutMs = options.toolTimeoutMs ?? TOOL_TIMEOUT_MS;
  const server = new BrainLinkServer(input, output, options.transport, {
    stateDir: options.stateDir,
    brainSessionFile: options.brainSessionFile,
    screenTools: options.screenTools,
  });

  const respond = (msg: Record<string, unknown>) => {
    if (server === null) return;
    output.write(JSON.stringify(msg) + "\n");
  };

  const handle = async (raw: string) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return; // 非 JSON 行（协议外）
    }
    const { id, method, params } = msg;

    if (method === "initialize") {
      respond({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "mypi-brain-link", version: "0.1.0" },
        },
      });
      return;
    }
    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return; // 通知无响应
    }
    if (method === "ping") {
      respond({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (method === "tools/list") {
      const tools = server.buildToolsList();
      respond({ jsonrpc: "2.0", id, result: { tools } });
      return;
    }
    if (method === "tools/call") {
      const p = params as { name?: unknown; arguments?: Record<string, unknown> } | undefined;
      const name = String(p?.name ?? "");
      try {
        const result = await withTimeout(server.call(name, p?.arguments ?? {}), toolTimeoutMs, name);
        // plan 66：cu_* 返回纯文本（决策 1）——字符串直出不二次 JSON.stringify（防引号包裹）；对象仍 JSON
        const text = typeof result === "string" ? result : JSON.stringify(result);
        respond({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } });
      } catch (e) {
        respond({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: String((e as Error)?.message ?? e) }) }],
            isError: true,
          },
        });
      }
      return;
    }
    respond({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
  };

  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (trimmed.length > 0) void handle(trimmed);
  });

  return {
    close() {
      server.close();
      rl.close();
    },
  };
}

// ---- 进程入口（作为主模块 spawn 时）----
// 由壳 mcpServers spawn；stdout 只走协议。
if (import.meta.main) {
  // 支持 --http 模式（http 长驻，service 管理；替代 stdio 入口防孤儿进程）
  const httpFlag = process.argv.includes("--http");
  if (httpFlag) {
    const portArg = process.argv.indexOf("--port");
    const port = portArg !== -1 ? Number(process.argv[portArg + 1]) : 8125;
    const { startHttpMcpServer } = await import("./http-mcp.ts");
    // 单例（每请求新建会丢 targets/events cursor——跨请求必须共享同一 BrainLinkServer 实例；
    // http 长驻进程内一次创建）
    const bs = new BrainLinkServer(process.stdin, process.stdout);
    const server = await startHttpMcpServer({
      port,
      name: "brain-link",
      tools: () => bs.buildToolsList(),
      // 单工具调用超时（对齐 stdio 30s——http 模式无 stdio 的 withTimeout 包装，防壳 REST 卡死挂起）
      callTool: (name, args) => withTimeout(bs.call(name, args), TOOL_TIMEOUT_MS, name),
    });
    console.error(`[brain-link-http] 启动 OK port=${server.port}（service 管理生命周期）`);
    process.on("SIGINT", async () => {
      await server.close();
      process.exit(0);
    });
    process.on("SIGTERM", async () => {
      await server.close();
      process.exit(0);
    });
    process.on("uncaughtException", (e) => {
      process.stderr.write(`[brain-link-http] uncaught: ${e?.stack ?? String(e)}\n`);
    });
  } else {
    const server = startBrainLinkServer({});
    process.on("SIGINT", () => {
      server.close();
      process.exit(0);
    });
    process.on("SIGTERM", () => {
      server.close();
      process.exit(0);
    });
    process.on("uncaughtException", (e) => {
      process.stderr.write(`[brain-link] uncaught: ${e?.stack ?? String(e)}\n`);
    });
  }
}

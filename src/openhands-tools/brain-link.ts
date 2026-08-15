// =============================================================================
// src/openhands-tools/brain-link.ts — brain-link MCP server（cu_* 工具面）
// 形态（参考源 = MYPI_REF openhand_service/tools/ 工具面模块）：消费层
//   （openhands-client）包装成 MCP server 暴露给大脑——大脑经 cu_* 工具控制小脑。
//   分层：cerebellum（小脑控制，11 工具）。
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
  ENV,
  type BrainInjectionMessage,
  type BrainLinkServerOptions,
  type CuTraceResult,
  type HookCompleteSignal,
  type ProcessedEvent,
  type ScreenToolCallResult,
  type ScreenToolsCaller,
  type ToolDef,
} from "./types.ts";
import { EXPOSED_TOOL_NAMES, OBSERVE_TOOL_NAMES, getScreenToolSchema, cacheScreenToolSchemas, type ScreenToolSchema } from "../screen-tools/types.ts";

/** 单工具调用超时（长轮询除外） */
const TOOL_TIMEOUT_MS = 30_000;
/** 长轮询事件超时（默认 10s，看门狗兜底 30s） */
const EVENT_TIMEOUT_MS = 10_000;
const EVENT_WATCHDOG_MS = 30_000;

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
 *  完成事件不补注（已知限制——大脑可 cu_trace 全量回溯自查） */
const HOOK_INJECT_MIN_INTERVAL_MS = 1_000;
/** hook 无进展熔断阈值（连续 N 次完成信号的注入摘要无变化 → 停注入 + 记日志——防"小脑反复做同一动作"风暴；
 *  大脑 cu_act 下发新动作（resetHookStall）后恢复） */
const HOOK_STALL_LIMIT = 3;
/** cu_trace 单次回溯最大页数（每页 limit 条；防全量翻页无限循环——超出停在与大脑可续调的位置） */
const TRACE_MAX_PAGES = 20;

/**
 * screen_* 白名单判定（前缀匹配——14 暴露工具 + screen_window_move 内部原语；新增 screen_* 自动涵盖）。
 * 兼容两种形态（plan 53 端到端复测第二轮根因）：壳事件流里小脑 MCP 工具名 = kimi ACP 完整格式
 * `mcp__screen_tools__screen_windows_list`（transport 从 ACPToolCallEvent.title 原样解析），
 * 旧判定 `startsWith("screen_")` 直接 miss → hook 检测不到完成信号 → 不注入大脑。取最后一段
 * `split("__").pop()`：对裸名 `screen_windows_list`（无 `__`）返回自身，`startsWith("screen_")` 仍 true。
 */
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

/** tools/list 返回项防御性过滤（白名单 + 形状校验——screen-tools 8123 已过滤，防御性再过滤防配置漂移） */
function isScreenToolSchema(t: unknown): t is ScreenToolSchema {
  if (typeof t !== "object" || t === null) return false;
  const o = t as Record<string, unknown>;
  return typeof o.name === "string" && EXPOSED_TOOL_NAMES.includes(o.name) && typeof o.description === "string";
}

/**
 * 拉取 screen-tools 工具面 schema（tools/list——cu_act 工具描述注入，plan 55）。
 * 复用 callScreenToolHttp 的 http JSON-RPC client（httpPostJson + parseJsonRpc）：initialize → tools/list，
 * 返回白名单 15 工具完整 schema（含 description——引擎 SCREEN_TOOLS 是单一事实源，运行时拉取不静态镜像）；
 * 失败 → null + stderr 日志（`[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS]` 前缀沿用）——降级纯枚举名，不阻断 cu_act。
 */
async function fetchScreenToolSchemasHttp(): Promise<ScreenToolSchema[] | null> {
  try {
    // 完整握手（无状态模式每请求独立——对齐 callScreenToolHttp 的 initialize → tools/call 序列）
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
      process.stderr.write(`[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools initialize 状态码 ${init.status}: ${init.text.slice(0, 200)}\n`);
      return null;
    }
    const resp = await httpPostJson(SCREEN_TOOLS_BASE, { jsonrpc: "2.0", id: 2, method: "tools/list" }, SCREEN_TOOL_CALL_TIMEOUT_MS);
    if (resp.status !== 200 && resp.status !== 202) {
      process.stderr.write(`[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools tools/list 状态码 ${resp.status}: ${resp.text.slice(0, 200)}\n`);
      return null;
    }
    const parsed = parseJsonRpc(resp.text);
    if (parsed === null) return null; // 空响应
    if (parsed.error !== undefined) {
      process.stderr.write(`[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] tools/list JSON-RPC 错误（code=${parsed.error.code ?? "-"}）: ${parsed.error.message ?? ""}\n`);
      return null;
    }
    const tools = (parsed.result as { tools?: unknown } | undefined)?.tools;
    if (!Array.isArray(tools)) {
      process.stderr.write("[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools tools/list 响应缺 tools 数组\n");
      return null;
    }
    const schemas = tools.filter(isScreenToolSchema);
    if (schemas.length === 0) {
      process.stderr.write("[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools tools/list 无白名单工具 schema（过滤后空）\n");
      return null;
    }
    return schemas;
  } catch (e) {
    process.stderr.write(`[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS] screen-tools tools/list 拉取失败: ${(e as Error)?.message ?? String(e)}\n`);
    return null;
  }
}

/** 拉取 screen-tools 工具 schema（test 注入优先：caller.listTools（mock）→ 默认 http JSON-RPC 拉取；无实现 → null 降级） */
async function fetchScreenToolSchemas(caller: ScreenToolsCaller): Promise<ScreenToolSchema[] | null> {
  if (caller.listTools !== undefined) return caller.listTools();
  return fetchScreenToolSchemasHttp();
}

/**
 * 拼装 cu_act 的 tool 参数描述（**索引层，渐进式设计（plan 55 v2）**）：
 * 只列 15 个工具名 + 首句一句话语义（≈500 字符，不塞全量 4.4KB description）——
 * 详细 schema（参数名/坐标基准/必填/坑提示）经 `cu_schema {tool}` 按需查询（类似 CLI `subcommand --help`）。
 * schemas null/空（screen-tools 不可达/拉取失败）→ 降级纯枚举名表述（功能不阻断——描述是增强非必需）。
 */
function buildCuActToolDescription(schemas: ScreenToolSchema[] | null): string {
  if (schemas === null || schemas.length === 0) {
    return `小脑执行的 screen_* 工具（白名单——直接调 screen-tools 执行；screen-tools 工具面不可达，描述缺失）：${EXPOSED_TOOL_NAMES.join("/")}`;
  }
  return [
    "小脑执行的 screen_* 工具（白名单——直接调 screen-tools 执行）。",
    "工具索引（渐进式：详细参数/坐标/坑提示用 cu_schema {tool} 按需查询——类似 CLI subcommand --help）：",
    ...schemas.map((s) => `- ${s.name}：${firstSentence(s.description)}`),
  ].join("\n");
}

/** 提取 description 首句（渐进式索引层用——一句话语义；无句号则整段截断 80 字符） */
function firstSentence(description: string): string {
  const trimmed = description.trim();
  const dot = trimmed.search(/[。.!！]/);
  if (dot > 0) return trimmed.slice(0, dot + 1);
  return trimmed.length > 80 ? `${trimmed.slice(0, 80)}…` : trimmed;
}

/**
 * 拼装 cu_observe 的 tool 参数描述（plan 56——**只列 OBSERVE_TOOL_NAMES 观察白名单子集**，
 * 复用 plan 55 schema 缓存/拉取链：schemas 是全部白名单 schema，过滤出观察子集做索引层；
 * schemas null/空（screen-tools 不可达/拉取失败）→ 降级纯枚举名（功能不阻断）。
 */
function buildCuObserveToolDescription(schemas: ScreenToolSchema[] | null): string {
  if (schemas === null || schemas.length === 0) {
    return `大脑只读观察的 screen_* 感知类工具（白名单——直接调 screen-tools，同步返回，不经 hook 注入）：${OBSERVE_TOOL_NAMES.join("/")}`;
  }
  const observeSchemas = schemas.filter((s) => OBSERVE_TOOL_NAMES.includes(s.name));
  return [
    "大脑只读观察的 screen_* 感知类工具（白名单——直接调 screen-tools，同步返回，不经 hook 注入）。",
    "工具索引（渐进式：详细参数/坐标用 cu_schema {tool} 按需查询）：",
    ...observeSchemas.map((s) => `- ${s.name}：${firstSentence(s.description)}`),
  ].join("\n");
}

/** 拼装单工具完整 schema 详情（cu_schema {tool} 返回——参数名/必填/坑提示全量；渐进式详情层） */
function buildToolSchemaDetail(schema: ScreenToolSchema): string {
  const props = schema.inputSchema?.properties ?? {};
  const required = schema.inputSchema?.required ?? [];
  const paramLines = Object.entries(props).map(([k, v]) => {
    const req = required.includes(k) ? "（必填）" : "";
    const desc = typeof v?.description === "string" && v.description.length > 0 ? `：${v.description}` : "";
    return `  - ${k}${req}${desc}`;
  });
  return [
    `工具 ${schema.name}：${schema.description}`,
    paramLines.length > 0 ? `参数：\n${paramLines.join("\n")}` : "参数：无",
  ].join("\n");
}

/** 默认 screen-tools 调用器（http 无状态——单例安全共享；测试注入 mock 覆写） */
const defaultScreenToolsCaller: ScreenToolsCaller = {
  call: callScreenToolHttp,
  listTools: fetchScreenToolSchemasHttp,
};

// ---------------------------------------------------------------------------
// 工具面定义（MCP tools/list 返回；业务层工具面，消费层原语同构）
// ---------------------------------------------------------------------------

const STATIC_TOOLS: ToolDef[] = [
  // ---- cerebellum（大脑 → 小脑控制）----
  // Step 15：删 7 个生命周期工具（cu_pause/cu_interrupt/cu_resume/cu_abort/cu_confirm/cu_finish/
  //   cu_cleanup——小脑改确定性执行后无 LLM run，8 态控制失去对象，用户三拍板删除）
  // plan 55：cu_act 不在此静态数组——其 tool 参数 description 需动态拼装引擎 schema（见 CU_ACT_BASE + buildCuActTool）
  {
    name: "cu_status",
    description:
      "当前步骤状态（Step 15 语义：小脑无 LLM run——返回上次 cu_act 执行结果 + 累计步数，不再依赖小脑会话状态机）。无参数。返回 {ok, last_action, step, stalled}。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cu_get_events",
    description:
      "小脑事件长轮询（增量，事件加工后返回）：after=上次游标，阻塞 ≤10s（看门狗 30s 兜底），有事件即返/超时兜底返回空。返回 {events, next_seq}（thought 碎片归并成思考块 + 工具输出摘要化——非逐字碎片/原始全量）。",
    inputSchema: {
      type: "object",
      properties: { after: { type: "number" } },
    },
  },
  // plan 55：cu_act 移出静态数组——tool 参数 description 动态拼装引擎 schema（首次 tools/list 拉取 + 缓存，
  // 失败降级纯枚举名）。静态部分（工具描述/args 参数）见下方 CU_ACT_BASE。
  {
    name: "cu_trace",
    description:
      "小脑全量事件历史回溯（plan 53）：封装壳事件搜索（/api/conversations/{id}/events/search，与 e2e_events 同源）→ **循环翻页（next_page_id 透传）合并全部页，历史事件可达** → 事件加工（工具输出摘要化）→ ProcessedEvent[]。参数：after（游标，上次 next_after 跳过已消费；**语义 = 壳事件合并列表位置，与 cu_get_events 的本地 seq 不互通**）、limit（每页大小，默认 100）、type（过滤：tool_call/agent_message/state_update/all，默认 all）。返回 {events, next_after}。",
    inputSchema: {
      type: "object",
      properties: {
        after: { type: "number", description: "游标（上次 next_after，跳过已消费事件——壳事件合并列表位置）" },
        limit: { type: "number" },
        type: { type: "string", enum: ["tool_call", "agent_message", "state_update", "all"] },
      },
    },
  },
];

/**
 * cu_act 静态部分（工具描述 + args 参数——plan 55：tool 参数 description 动态拼装引擎 schema，
 * 见 BrainLinkServer.buildCuActTool；设计意图 = 大脑 tools/list 直接看到每个 screen_* 工具的
 * 参数语义/坐标基准/坑提示，从源头消除"猜参数"）。
 */
const CU_ACT_BASE = {
  name: "cu_act",
  description:
    "小脑单动作执行（plan 53 Step 15，**确定性执行**）：**brain-link 直接调 screen-tools（8123）**执行该原子 screen_* 工具——不经小脑 LLM 文本注入，工具必然执行（程序调用，无\"未执行即停\"）；执行结果（成功/失败/超时）**直接注入大脑决策请求**（hook 信号源 = 直接调用结果，不再依赖小脑会话 WS 事件流检测完成信号）。**结构化 {tool, args}（用户拍板，Step 9）**：tool ∈ screen_* 白名单（如 screen_perceive），args 为工具参数 JSON（如 {target_hwnd: 1182174}，按 screen-tools schema 校验必填字段）。参数：tool（必填，白名单 + 完整工具语义见 inputSchema description）、args（可选——部分工具无参）。返回 {ok, tool, result|error, step}。",
  argsSchema: {
    type: "object",
    additionalProperties: true,
    description: "工具参数 JSON（按 screen-tools schema 校验必填字段；部分工具无参可省）",
  },
} as const;

/** cu_schema 工具定义（渐进式详情层——plan 55 v2：大脑按需查单工具完整 schema，不塞 cu_act 全量） */
const CU_SCHEMA_TOOL = {
  name: "cu_schema",
  description:
    "查询 screen_* 工具完整 schema（渐进式详情层——类似 CLI `subcommand --help`）：返回指定工具的**完整描述**（参数名/必填/坐标基准/坑提示）。cu_act 的 tool 索引只给一句话语义，**决定用哪个工具后先 cu_schema {tool} 查详情再下发 cu_act**——避免猜参数（plan 55 v2 渐进式，替代全量内联）。参数：tool（必填，∈ screen_* 白名单）。返回 {tool, schema, ok}。",
  inputSchema: {
    type: "object",
    properties: {
      tool: { type: "string", description: "要查询详情的 screen_* 工具（如 screen_click）——白名单 15 个之一" },
    },
    required: ["tool"],
  },
} as const;

/**
 * cu_observe 静态部分（plan 56——大脑只读观察通道（眼睛））：工具描述 + args 参数；
 * tool 参数 description 动态拼装观察白名单 schema（buildCuObserveTool——只列 OBSERVE_TOOL_NAMES 子集）。
 */
const CU_OBSERVE_BASE = {
  name: "cu_observe",
  description:
    "只读观察通道（plan 56，大脑眼睛）：**直接调 screen-tools 感知类工具，同步返回**（不经 cu_act→hook 注入异步链路）——决策前看屏幕/窗口/输入法状态，边看边做。**只读白名单**（tool ∈ OBSERVE_TOOL_NAMES——perceive/region/title/list/size/input_method 感知类全集，与 cu_act 同源引擎）；**操作类（click/type/hotkey/act/scroll/layout）经此通道不可达**——大脑只决策不下手，操作一律 cu_act 小脑执行。参数：tool（必填，∈ 观察白名单，完整语义见 inputSchema description）、args（可选——部分工具无参）。返回 {ok, tool, result|error}。布局/几何判断用 screen_windows_list（确定性 win API），勿用视觉通道（YOLO/OCR）猜布局。",
  argsSchema: {
    type: "object",
    additionalProperties: true,
    description: "工具参数 JSON（透传 screen-tools；部分工具无参可省）",
  },
} as const;

/** cu_input_method 工具定义（plan 56——输入法检测，毫秒级零 OCR，无参数） */
const CU_INPUT_METHOD_TOOL = {
  name: "cu_input_method",
  description:
    "输入法检测（plan 56，毫秒级零 OCR——Win32 GetKeyboardLayout 确定性）：返回当前**前台窗口**输入法状态 {ok, input_method: en|zh|null, hwnd, window_title}——**输入前先查状态**（确认已切英文再 type），根治盲切输入法（input_method=null = 无前台窗口/无法判定）。无参数。",
  inputSchema: { type: "object", properties: {} },
} as const;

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
  /** 事件缓冲（环形 200）+ 长轮询 waiters */
  events: Array<{ seq: number; ev: EngineEvent | SignalEvent | null; processed: ProcessedEvent }>;
  seq: number;
  waiters: Set<() => void>;
  /** 事件加工：thought 碎片归并 pending（未 flush 的流式思考碎片——flush 后以 thought_block 进缓冲） */
  thoughtPending: { text: string; at: string } | null;
  /** hook 状态（完成信号触发计数 + 上次注入时间 + 节流 pending + 无进展熔断——step 计数 + 防风暴） */
  hook: {
    step: number;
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

/** 事件缓冲（target 独立）——subscribe 时挂 client.onEngine/onSignal */
function attachEventSink(ctx: TargetCtx): void {
  const pushProcessed = (processed: ProcessedEvent, ev: EngineEvent | SignalEvent | null) => {
    ctx.events.push({ seq: ++ctx.seq, ev, processed });
    if (ctx.events.length > 200) ctx.events.shift();
    for (const w of [...ctx.waiters]) w();
    ctx.waiters.clear();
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
    // completed（事件流仅服务 cu_get_events/cu_trace 历史回溯）
  };
  ctx.client.onEngine((ev) => record(ev));
  ctx.client.onSignal((ev) => record(ev));
}

// ---------------------------------------------------------------------------
// hook 检测 + 注入大脑（plan 53 Step 2——确定性：screen_* tool_call completed 触发）
// ---------------------------------------------------------------------------

/** 大脑会话 id 读取（跨服务共享状态文件——e2e-mcp spawn 写 `${stateDir}/brain-session.json`{sessionId, at}；
 *  brain-link target 只有 cerebellum、无大脑引用，经共享文件解耦；读失败/缺 sessionId → 不注入） */
async function readBrainSession(filePath: string): Promise<{ sessionId: string; at: string } | null> {
  try {
    const { readFileSync } = await import("node:fs");
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as { sessionId?: unknown; at?: unknown };
    if (typeof parsed.sessionId !== "string" || parsed.sessionId.length === 0) return null;
    return { sessionId: parsed.sessionId, at: typeof parsed.at === "string" ? parsed.at : "" };
  } catch {
    return null;
  }
}

/**
 * hook 触发注入（Step 15：信号源 = cu_act 直接调用结果——fire-and-forget，同步段完成全部状态机
 * 操作——节流检查/置位原子化，防同 tick 并发双注入）。
 * ① 熔断检查（无进展 ≥HOOK_STALL_LIMIT 步 → 停注入）；
 * ② 节流：窗口内完成信号 → 挂 pending 并入最近一次注入（不丢关键完成事件）；
 * ③ 窗口外 → 同步置位 lastInjectedAt → fire-and-forget injectBrain。
 * 返回是否触发本次注入（false = 熔断停注入 / 节流并入 pending——信号已消费不丢，并入最近注入）。
 */
function maybeInjectBrain(ctx: TargetCtx, signal: HookCompleteSignal): boolean {
  // ① 熔断：无进展停注入（大脑可 cu_trace/cu_act 干预）
  if (ctx.hook.stalled) return false;
  const nowMs = Date.now();
  // ② 节流窗口内 → 挂 pending（并入最近一次注入；防风暴 + 不丢连续动作完成事件）
  if (ctx.hook.step > 0 && nowMs - ctx.hook.lastInjectedAt < HOOK_INJECT_MIN_INTERVAL_MS) {
    ctx.hook.pending.push({ signal, rawOutput: signal.rawOutput });
    return false;
  }
  // ③ 检查/置位同一同步段（原子——await readBrainSession 完成后才置位会产生竞态窗口，同 tick 双注入）
  ctx.hook.lastInjectedAt = nowMs;
  void injectBrain(ctx, signal, nowMs);
  return true;
}

/** 注入大脑决策请求（agent-server 会话注入，run=true 自动唤醒大脑 LLM 决策）；
 *  outputSummary = thought 归并块（最近思考，design 契约）+ tool_call 摘要（含节流合并 pending） */
async function injectBrain(
  ctx: TargetCtx,
  signal: HookCompleteSignal,
  nowMs: number,
): Promise<void> {
  try {
    const brainSession = await readBrainSession(ctx.brainSessionFile);
    if (brainSession === null) return; // 无大脑会话（未 spawn 或已清）→ 不注入
    // 节流合并：pending（窗口内到达的完成信号）并入本次注入（不丢关键完成事件）
    const pending = [...ctx.hook.pending];
    ctx.hook.pending = [];
    const step = ctx.hook.step + 1;
    ctx.hook.step = step;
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
      step,
      outputSummary: summaryParts.join("\n"),
      request: "请决策下一步动作（要不要做某件事/做什么）",
    };
    const content = `小脑第 ${msg.step} 步完成。输出摘要:\n${msg.outputSummary}\n${msg.request}`;
    // 无进展熔断：注入摘要与上次相同（连续动作输出无变化）→ 停注入 + 记日志
    const fingerprint = msg.outputSummary;
    if (ctx.hook.lastSummary !== null && fingerprint === ctx.hook.lastSummary) {
      ctx.hook.noProgress++;
      if (ctx.hook.noProgress >= HOOK_STALL_LIMIT) {
        ctx.hook.stalled = true;
        process.stderr.write(
          `[brain-link] hook 熔断：连续 ${HOOK_STALL_LIMIT} 步无进展（注入摘要无变化）——停注入防风暴；大脑可 cu_trace 回溯 / cu_act 下发新动作恢复\n`,
        );
        return; // 熔断不注入（大脑仍在会话，可 cu_trace/cu_status 主动查）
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

/** 熔断恢复（cu_act 新动作下发后调用——stalled 停注入后大脑下发新动作 = 新进展信号，恢复注入；
 *  step 单调递增不归零（Step 15 无 run/resume 目标语义——会话期累计执行步数，注入消息"第 N 步"连续）） */
function resetHookStall(ctx: TargetCtx): void {
  ctx.hook.noProgress = 0;
  ctx.hook.lastSummary = null;
  ctx.hook.stalled = false;
}

/**
 * cu_act 单动作执行（plan 53 Step 15——小脑确定性执行，用户三拍板）：
 *   **直接调 screen-tools（8123）**执行该原子 screen_* 工具——不经小脑 LLM 文本注入，
 *   工具必然执行（程序调用，消除 LLM"未执行工具即停"的不可控）；执行结果（成功/失败/超时）
 *   **直接注入大脑决策请求**（hook 信号源 = 直接调用结果，不再依赖小脑会话 WS 事件流检测
 *   tool_call completed）；小脑会话暂留不注入（engine.state/session 机制保留但不再 run）。
 * 入参（用户拍板结构化 {tool, args}——Step 9）：tool 必填 + ∈ EXPOSED_TOOL_NAMES（非法 → 抛
 *   ERR_OPENHANDS_TOOLS_CU_ACT 注明合法枚举）；args 按 getScreenToolSchema 校验必填字段（schema 可得时）。
 * 返回 {ok, tool, result|error, step}——step = 累计执行步数（注入成功递增；失败同样注入错误摘要）。
 */
async function dispatchSingleAction(ctx: TargetCtx, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  // 入参校验：tool ∈ screen_* 白名单（单一事实源 EXPOSED_TOOL_NAMES）+ args 必填字段
  // （schema = getScreenToolSchema——plan 55 起完整投影优先，未缓存回退必填字段镜像）
  const schema = getScreenToolSchema(tool);
  if (!EXPOSED_TOOL_NAMES.includes(tool) || schema === null) {
    throw new Error(`[ERR_OPENHANDS_TOOLS_CU_ACT] cu_act: tool 非法（${tool}）——合法枚举: ${EXPOSED_TOOL_NAMES.join(", ")}`);
  }
  const required = schema.inputSchema.required ?? [];
  const missing = required.filter((f) => !(f in args));
  if (missing.length > 0) {
    throw new Error(`[ERR_OPENHANDS_TOOLS_CU_ACT] cu_act: ${tool} 缺必填参数: ${missing.join(", ")}（schema 必填: ${required.join(", ") || "无"}）`);
  }
  // Step 15：直接调 screen-tools（程序调用，工具必然执行）——失败/超时不抛错（hook 信号源三态）
  const exec = await withTimeout(ctx.screenTools.call(tool, args), SCREEN_TOOL_CALL_TIMEOUT_MS, `screen-tools.${tool}`)
    .catch((e) => ({ ok: false, result: undefined, error: String((e as Error)?.message ?? e) } as ScreenToolCallResult));
  // 上次执行结果（cu_status 语义——当前步骤状态，不再依赖小脑会话状态机）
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
  return {
    ok: exec.ok,
    tool,
    ...(exec.ok ? { result: exec.result } : { error: exec.error }),
    step: ctx.hook.step,
  };
}

/**
 * cu_observe 只读观察（plan 56——大脑眼睛）：tool ∈ OBSERVE_TOOL_NAMES（感知类白名单）→
 *   直接调 screen-tools（复用 callScreenToolHttp 链路），**同步返回感知结果**（不经 cu_act→hook
 *   注入异步链路——大脑这一轮内直接拿结果决策）；tool 不在白名单（操作类 click/type/hotkey/act/
 *   scroll/layout 或未知）→ 拒绝（ERR_OPENHANDS_TOOLS_OBSERVE——大脑只决策不下手）。
 *   **只读保证**：白名单全是感知类（读）；本通道不递增 hook step、不触发注入（观察不打断大脑）。
 */
async function dispatchObserve(ctx: TargetCtx, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!OBSERVE_TOOL_NAMES.includes(tool)) {
    throw new Error(
      `[ERR_OPENHANDS_TOOLS_OBSERVE] cu_observe: tool 非法（${tool}）——cu_observe 是只读观察通道，仅感知类工具（${OBSERVE_TOOL_NAMES.join(", ")}）；操作类（click/type/hotkey/act/scroll/layout）经 cu_act 小脑执行`,
    );
  }
  // 🟡-3 修复（plan 56 审查）：必填参数校验与 cu_act 同源（getScreenToolSchema）——
  // 缺参不静默走引擎默认值（如 perceive_region 缺参返回 100×100@(0,0) 区域，大脑拿非预期感知）
  const schema = getScreenToolSchema(tool);
  const required = schema?.inputSchema.required ?? [];
  const missing = required.filter((f) => !(f in args));
  if (missing.length > 0) {
    throw new Error(`[ERR_OPENHANDS_TOOLS_OBSERVE] cu_observe: ${tool} 缺必填参数: ${missing.join(", ")}（schema 必填: ${required.join(", ") || "无"}）`);
  }
  // 同步请求-响应（观察不注入大脑、不递增 step——大脑决策通道，与 cu_act 行动通道并行）
  const exec = await withTimeout(ctx.screenTools.call(tool, args), SCREEN_TOOL_CALL_TIMEOUT_MS, `screen-tools.${tool}`)
    .catch((e) => ({ ok: false, result: undefined, error: String((e as Error)?.message ?? e) } as ScreenToolCallResult));
  if (!exec.ok) {
    return { ok: false, tool, error: exec.error };
  }
  return { ok: true, tool, result: exec.result };
}

/**
 * cu_input_method 输入法检测（plan 56——大脑自己看，毫秒级零 OCR）：调 screen-tools
 *   screen_input_method（复用 http 链路——brain-link 不 import src/screen-mcp/，经 8123 tools/call）。
 *   返回 {ok, input_method: en|zh|null, hwnd, window_title}——输入前查状态，根治盲切输入法。
 */
async function dispatchInputMethod(ctx: TargetCtx): Promise<Record<string, unknown>> {
  const exec = await withTimeout(ctx.screenTools.call("screen_input_method", {}), SCREEN_TOOL_CALL_TIMEOUT_MS, "screen-tools.screen_input_method")
    .catch((e) => ({ ok: false, result: undefined, error: String((e as Error)?.message ?? e) } as ScreenToolCallResult));
  if (!exec.ok) {
    return { ok: false, error: exec.error };
  }
  // 归一化契约（screen-mcp 返回 {ok, input_method, hwnd, window_title}——容错缺字段）
  const r = exec.result as Record<string, unknown> | undefined;
  return {
    ok: true,
    input_method: (r?.input_method === "en" || r?.input_method === "zh" ? r.input_method : null),
    ...(typeof r?.hwnd === "number" ? { hwnd: r.hwnd } : {}),
    ...(typeof r?.window_title === "string" ? { window_title: r.window_title } : {}),
  };
}

// ---------------------------------------------------------------------------
// cu_trace 全量回溯（plan 53 Step 4——壳事件搜索封装 + 事件加工 + 游标/类型过滤）
// ---------------------------------------------------------------------------

/** 原始壳事件类型（OpenHands ConversationEvent.type 投影——与 transport parseWsEvent 同源字段） */
function rawEventType(raw: unknown): string {
  if (typeof raw === "object" && raw !== null) {
    const t = (raw as Record<string, unknown>).type;
    if (typeof t === "string") return t;
  }
  return "";
}

/** 类型过滤（cu_trace type 参数——tool_call/agent_message/state_update/all） */
function matchesTraceType(raw: unknown, type: string): boolean {
  const t = rawEventType(raw);
  switch (type) {
    case "tool_call": return t === "acp_tool_call" || t === "ACPToolCallEvent";
    case "agent_message": return t === "agent_message_chunk" || t === "MessageEvent" || t === "message";
    case "state_update": return t === "conversation_state_update" || t === "ConversationStateUpdateEvent";
    default: return true;
  }
}

/** 原始壳事件 → ProcessedEvent（cu_trace 加工——与流式管线共享摘要函数；回溯无流式归并） */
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
 *  坐标独立性：本游标是"壳事件列表位置"，与 cu_get_events 的本地事件缓冲 seq（订阅期递增）**不互通**——
 *  只承担"已消费到哪"的增量衔接，不保证与 cu_get_events 序号一致（两坐标系各自自洽）。 */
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

/** 长轮询读取：after 增量 + 看门狗兜底（返回加工后事件——thought 归并/摘要） */
async function longPollEvents(ctx: TargetCtx, after: number, timeoutMs: number): Promise<{ events: ProcessedEvent[]; next_seq: number }> {
  const drain = () => ctx.events.filter((e) => e.seq > after).map((e) => e.processed);
  let newer = drain();
  if (newer.length === 0) {
    const waitMs = Math.min(timeoutMs, EVENT_WATCHDOG_MS);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        ctx.waiters.delete(onEvent);
        resolve();
      }, waitMs);
      const onEvent = () => {
        clearTimeout(timer);
        resolve();
      };
      ctx.waiters.add(onEvent);
    });
    newer = drain();
  }
  return { events: newer, next_seq: ctx.seq };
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
  /** plan 55：screen-tools 工具 schema 实例级惰性缓存（undefined = 未拉取；数组 = 成功缓存；null = 拉取失败下次重试） */
  private screenToolSchemas: ScreenToolSchema[] | null | undefined;
  /** in-flight 拉取（并发 tools/list 防重复拉取） */
  private screenToolSchemasInflight: Promise<ScreenToolSchema[] | null> | null = null;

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
      waiters: new Set(),
      thoughtPending: null,
      hook: { step: 0, lastInjectedAt: 0, pending: [], noProgress: 0, lastSummary: null, stalled: false },
      brainSessionFile: this.brainSessionFile,
    };
    this.targets.set(name, ctx);
    attachEventSink(ctx);
    return ctx;
  }

  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    // Step 15：工具面 11 → 4（cu_act/cu_status/cu_get_events/cu_trace——7 个生命周期工具已删：
    // 小脑确定性执行后无 LLM run，8 态控制失去对象）；plan 55 v2：+cu_schema（渐进式详情层，纯查询不走 cerebellum）
    if (name === "cu_schema") {
      const tool = typeof args.tool === "string" ? args.tool : "";
      if (tool.length === 0) throw new Error("[ERR_OPENHANDS_TOOLS_CU_SCHEMA] cu_schema: tool 必填");
      return this.buildCuSchemaResult(tool);
    }
    if (name === "cu_status" || name === "cu_get_events" ||
        name === "cu_act" || name === "cu_trace" ||
        name === "cu_observe" || name === "cu_input_method") { // plan 56：只读观察通道（大脑眼睛）
      const ctx = await this.ensureCerebellum();
      return this.callCerebellum(ctx, name, args);
    }
    throw new Error(`unknown tool: ${name}`);
  }

  private async callCerebellum(ctx: TargetCtx, name: string, args: Record<string, unknown>): Promise<unknown> {
    const c = ctx.client;
    switch (name) {
      case "cu_status":
        // Step 15：语义改"上次执行结果/当前步骤状态"（小脑无 LLM run，无 8 态会话状态机可查）
        return {
          ok: ctx.lastAction === null || ctx.lastAction.ok,
          last_action: ctx.lastAction,
          step: ctx.hook.step,
          stalled: ctx.hook.stalled,
        };
      case "cu_get_events":
        return longPollEvents(ctx, Number(args.after ?? 0), EVENT_TIMEOUT_MS);
      case "cu_act": {
        // plan 53 + Step 9（用户拍板）：结构化 {tool, args} 单动作执行——
        // 大脑指定工具+参数（决策），brain-link 直接调 screen-tools 执行（Step 15，不经小脑 LLM）。
        // 校验在 dispatchSingleAction（tool 白名单 + args 必填字段 schema 校验，非法抛 ERR_OPENHANDS_TOOLS_CU_ACT）
        const tool = typeof args.tool === "string" ? args.tool : "";
        // args 可空（部分工具无参 → 默认 {}）；传了但非对象 → 拒绝（防错型参数静默吞）
        const rawArgs = args.args;
        let toolArgs: Record<string, unknown>;
        if (rawArgs === undefined) {
          toolArgs = {};
        } else if (typeof rawArgs === "object" && rawArgs !== null && !Array.isArray(rawArgs)) {
          toolArgs = rawArgs as Record<string, unknown>;
        } else {
          throw new Error("[ERR_OPENHANDS_TOOLS_CU_ACT] cu_act: args 必须是对象（工具参数 JSON）");
        }
        return dispatchSingleAction(ctx, tool, toolArgs);
      }
      case "cu_trace": {
        // plan 53：全量回溯（审查违规 2 修复）——壳事件搜索（与 e2e_events 同源端点
        // /api/conversations/{id}/events/search），**循环翻页（next_page_id 透传）合并全部页**——
        // 壳只回最近 limit 条，next_page_id 被丢则历史事件不可达；游标 + 类型过滤，
        // 返回加工后 ProcessedEvent[]。Step 15：cu_act 不再建小脑会话——无会话（镜像
        // session_id null）→ 无历史事件可回溯（报错提示）
        const snapshot = c.status();
        if (snapshot.session_id === null) {
          throw new Error("[ERR_OPENHANDS_TOOLS_CU_TRACE] cu_trace: 无小脑会话（无历史事件可回溯——小脑会话暂留不执行，无会话则壳无事件可查）");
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
        return toTraceResult(rawEvents, after, type);
      }
      case "cu_observe": {
        // plan 56：只读观察通道（大脑眼睛）——tool ∈ OBSERVE_TOOL_NAMES 白名单，
        // 直接调 screen-tools 同步返回（不经 cu_act→hook 注入）；操作类 → 拒绝（ERR_OPENHANDS_TOOLS_OBSERVE）
        const tool = typeof args.tool === "string" ? args.tool : "";
        const rawArgs = args.args;
        let toolArgs: Record<string, unknown>;
        if (rawArgs === undefined) {
          toolArgs = {};
        } else if (typeof rawArgs === "object" && rawArgs !== null && !Array.isArray(rawArgs)) {
          toolArgs = rawArgs as Record<string, unknown>;
        } else {
          throw new Error("[ERR_OPENHANDS_TOOLS_OBSERVE] cu_observe: args 必须是对象（工具参数 JSON）");
        }
        return dispatchObserve(ctx, tool, toolArgs);
      }
      case "cu_input_method":
        // plan 56：输入法检测（毫秒级零 OCR——大脑自己看，经 screen-tools 8123，不 import screen-mcp）
        return dispatchInputMethod(ctx);
      default:
        throw new Error(`unknown cerebellum tool: ${name}`);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const ctx of this.targets.values()) {
      ctx.waiters.clear();
    }
  }

  /** plan 55：确保工具 schema 缓存就绪（惰性拉取——成功缓存复用；失败/空 → 下次重试不永久降级；in-flight 防并发重拉）。
   *  拉取成功同时喂共享投影缓存（cacheScreenToolSchemas——同进程 getScreenToolSchema 校验与描述同源，
   *  不维护两份 schema 投影，spec 决策 5） */
  private ensureScreenToolSchemas(): Promise<ScreenToolSchema[] | null> {
    if (this.screenToolSchemas !== undefined) return Promise.resolve(this.screenToolSchemas);
    if (this.screenToolSchemasInflight !== null) return this.screenToolSchemasInflight;
    this.screenToolSchemasInflight = fetchScreenToolSchemas(this.screenToolsCaller).then((schemas) => {
      this.screenToolSchemasInflight = null;
      if (schemas !== null && schemas.length > 0) {
        this.screenToolSchemas = schemas; // 成功缓存；失败/空 → 下次重试
        cacheScreenToolSchemas(schemas); // 🔴-1 修复：喂共享投影缓存——getScreenToolSchema 校验走完整 schema（同源，不维护两份投影）
      }
      return schemas;
    });
    return this.screenToolSchemasInflight;
  }

  /**
   * 构建 cu_act 工具定义（plan 55：tool 参数 description 动态拼装引擎 schema——首次调用拉取 + 缓存，
   * 失败降级纯枚举名；enum 去除（design §类型定义），description 即完整白名单 + 工具语义）。
   */
  async buildCuActTool(): Promise<ToolDef> {
    const schemas = await this.ensureScreenToolSchemas();
    return {
      name: CU_ACT_BASE.name,
      description: CU_ACT_BASE.description,
      inputSchema: {
        type: "object",
        properties: {
          // plan 55：tool 从"纯枚举名"改为"string + description 内联全量工具语义"（描述 = 拼装结果）；
          // 参数校验仍在 dispatchSingleAction 按 EXPOSED_TOOL_NAMES + getScreenToolSchema（描述与校验同源）
          tool: { type: "string", description: buildCuActToolDescription(schemas) },
          args: CU_ACT_BASE.argsSchema,
        },
        required: ["tool"],
      },
    };
  }

  /**
   * 构建 cu_observe 工具定义（plan 56：tool 参数 description 动态拼装观察白名单 schema——
   * 复用 plan 55 schema 缓存/拉取链，只列 OBSERVE_TOOL_NAMES 子集；失败降级纯枚举名）。
   */
  async buildCuObserveTool(): Promise<ToolDef> {
    const schemas = await this.ensureScreenToolSchemas();
    return {
      name: CU_OBSERVE_BASE.name,
      description: CU_OBSERVE_BASE.description,
      inputSchema: {
        type: "object",
        properties: {
          tool: { type: "string", description: buildCuObserveToolDescription(schemas) },
          args: CU_OBSERVE_BASE.argsSchema,
        },
        required: ["tool"],
      },
    };
  }

  /** 完整工具面（cu_status/cu_get_events/cu_act/cu_schema/cu_trace + plan 56 cu_observe/cu_input_method——
   *  cu_act/cu_observe 描述动态拼装索引层；stdio/http 两模式共用） */
  async buildToolsList(): Promise<ToolDef[]> {
    return [
      STATIC_TOOLS[0]!,
      STATIC_TOOLS[1]!,
      await this.buildCuActTool(),
      await this.buildCuObserveTool(), // plan 56：大脑只读观察通道（眼睛）
      CU_INPUT_METHOD_TOOL, // plan 56：输入法检测（毫秒级零 OCR）
      CU_SCHEMA_TOOL,
      STATIC_TOOLS[2]!,
    ];
  }

  /** 查询单工具完整 schema（渐进式详情层——plan 55 v2：tool ∈ 白名单，返回完整描述含参数/坐标/坑） */
  async buildCuSchemaResult(tool: string): Promise<Record<string, unknown>> {
    const schemas = await this.ensureScreenToolSchemas();
    const schema = schemas?.find((s) => s.name === tool);
    if (schema === undefined) {
      // 白名单校验（含拉取失败降级：无缓存时按 EXPOSED_TOOL_NAMES 校验工具名合法性）
      if (!EXPOSED_TOOL_NAMES.includes(tool)) {
        throw new Error(`[ERR_OPENHANDS_TOOLS_CU_SCHEMA] cu_schema: tool 非法（${tool}）——合法枚举: ${EXPOSED_TOOL_NAMES.join(", ")}`);
      }
      return {
        ok: false,
        tool,
        error: `screen-tools 工具面不可达，schema 缺失——工具名合法但详情不可用（降级：参数见 cu_act 索引）`,
        // 降级给工具名 + 白名单（至少大脑知道工具存在）
        available: EXPOSED_TOOL_NAMES,
      };
    }
    return { ok: true, tool, schema: buildToolSchemaDetail(schema) };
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
      // plan 55：cu_act 描述动态拼装（首次拉取 screen-tools schema + 缓存；失败降级纯枚举名——功能不阻断）
      const tools = await server.buildToolsList();
      respond({ jsonrpc: "2.0", id, result: { tools } });
      return;
    }
    if (method === "tools/call") {
      const p = params as { name?: unknown; arguments?: Record<string, unknown> } | undefined;
      const name = String(p?.name ?? "");
      try {
        const result = await withTimeout(server.call(name, p?.arguments ?? {}), toolTimeoutMs, name);
        respond({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } });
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
    // 单例（每请求新建会丢 targets/events cursor——长轮询 cu_get_events 跨请求
    // 必须共享同一 BrainLinkServer 实例；http 长驻进程内一次创建）
    const bs = new BrainLinkServer(process.stdin, process.stdout);
    // plan 55：http tools/list 走**惰性 provider**（每次请求动态求值 buildToolsList——
    //   buildCuActTool 内部 ensureScreenToolSchemas 惰性拉取 + 实例缓存 + 失败下次重试；
    //   不做启动预热——无启动时序依赖（spec 决策 3：惰性加载，不阻塞启动，失败不永久降级））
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

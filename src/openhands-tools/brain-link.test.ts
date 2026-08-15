// =============================================================================
// 测试：brain-link MCP server（协议分发 + 工具面 + target 路由 + plan 53 hook/事件加工 + plan 66 重构）
// 覆盖（plan 66 验收标准 + plan 53 hook 管线保留）：
//   1 MCP 协议：initialize / tools/list / tools/call / ping
//   2 工具面：cu_*（cerebellum）3 件套（cu_act/cu_observe/cu_status——plan 66 决策 2 工具数 7→3：
//     旧 cu_get_events/cu_trace 并入 cu_status 的 trace command、cu_input_method 并入 cu_observe 的
//     input_method command、cu_schema 移除（描述自包含））；**无 7 个生命周期工具（Step 15 删）**；
//     无 brain_*——监督入口统一 e2e；无 cu_review——plan 40；无 cu_run——Step 12
//   3 cu_act（plan 66 决策 2/5）：{command, ...扁平参数} → command 分发器（简短动作名 → screen_*
//     引擎 tool + args 重组，引擎零改动）——**直接调 screen-tools（mock 断言 tool+args 透传，不经小脑
//     LLM 文本注入）**；**纯文本返回**（决策 1：成功 `{command} ok {body}`、失败行尾 `[error: ...]` 数据非
//     isError）；非法 command / 缺必填参数 → `[error: ERR_OPENHANDS_TOOLS_CU_ACT]`（错误码）
//   4 cu_observe（plan 66）：感知白名单 command 同步返回纯文本（不经 cu_act→hook 注入）+ 操作类拒绝
//     （ERR_OPENHANDS_TOOLS_OBSERVE）；input_method command = 旧 cu_input_method 语义
//   5 cu_status（plan 66 决策 3/4）：status = 任务状态（phase/ready/last_action/stalled，**无 step**）；
//     phase 惰性验证（决策 6：phase=环境准备 → screen_windows_list 三分屏检查 → 就位自动写 phase=执行，
//     非大脑自报——确定性工程维护）
//   6 hook 管线（节流/熔断/大脑状态检查保留）：节流窗口内连续 cu_act 并入最近注入；连续 N 步
//     同动作无进展熔断（不同动作下发恢复）；大脑 IDLE 立即注入 / busy 延迟 / 持续 busy 放弃
//   7 事件加工（plan 53 Step 1）：agent_thought 碎片归并成 thought_block（经 hook 注入展示）；
//     tool_call 输出摘要化（top-N——经 cu_status trace 断言）
//   8 cu_status trace（旧 cu_trace/cu_get_events 并入）：mock 壳事件搜索 → 游标/类型过滤断言；
//     多页翻页合并（next_page_id 透传）
// 真实壳集成（REST/WS）/ 真实 screen-tools（8123）不在单测覆盖——由 e2e 阶段验证。
// 测试执行串行（{name, fn} 注册 + 末尾逐测试 await——沿用 computer-use 修复判定，防全局状态竞态）。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";

import {
  startBrainLinkServer,
} from "./brain-link.ts";
import { BRAIN_INJECT_BUSY } from "./brain-inject.ts"; // busy 保护参数已迁入共享模块（plan 53 Step 16）
import type { ScreenToolsCaller, ScreenToolCallResult } from "./types.ts";
import type { ITransport, TransportEvent } from "../openhands-client/index.ts";
import { buildComputerUseGoalInstruction } from "./computer-use-user-interact.ts"; // plan 61：computer-use goal 模板选型节断言

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** mock ITransport（记录 sessionPrompt（大脑注入）/eventsSearch（cu_trace）；捕获 onEvent handler 供测试推送事件流） */
function makeMockTransport(): {
  transport: ITransport;
  handlers: Array<(ev: TransportEvent) => void>;
  calls: string[];
  sessionNewOpts: Array<Record<string, unknown>>;
  sessionPromptCalls: Array<{ sessionId: string; content: string }>;
  eventsSearchResult: unknown[];
  /** 大脑会话 execution_status（plan 53 Step 8 方案 C 回归：注入后不查状态不 resume——模拟壳中大脑会话存在与否；
   *  null = 不模拟（status 查无此会话），现有测试零改动） */
  brainStatus: string | null;
  /** cu_trace 多页翻页 mock（key: "0"=首页 / next_page_id 字符串=后续页；null=单页回退 eventsSearchResult） */
  pagedPages: Record<string, { items: unknown[]; next_page_id: string | null }> | null;
} {
  const handlers: Array<(ev: TransportEvent) => void> = [];
  const calls: string[] = [];
  const sessionPromptCalls: Array<{ sessionId: string; content: string }> = [];
  const sessionNewOpts: Array<Record<string, unknown>> = [];
  const state = { eventsSearchResult: [] as unknown[], pagedPages: null as Record<string, { items: unknown[]; next_page_id: string | null }> | null, brainStatus: null as string | null };
  const transport = {
    kind: "mock",
    sessionNew: async (opts?: { cwd?: string; maxIterations?: number }) => {
      calls.push("sessionNew");
      sessionNewOpts.push((opts ?? {}) as Record<string, unknown>);
      return { sessionId: "mock-cerebellum" };
    },
    sessionPrompt: async (opts: { sessionId: string; content: string }) => {
      calls.push("sessionPrompt");
      sessionPromptCalls.push({ sessionId: opts.sessionId, content: opts.content });
      return { ok: true };
    },
    sessionCancel: async () => { calls.push("sessionCancel"); return { ok: true }; },
    sessionResume: async () => { calls.push("sessionResume"); return { ok: true }; },
    sessionFork: async () => ({ sessionId: "forked" }),
    sessionNavigate: async () => ({ ok: true }),
    sessionList: async () => [],
    sessionListFull: async () => state.brainStatus === null ? [] : [{ sessionId: "brain-1", executionStatus: state.brainStatus, title: null }],
    sessionEventsSearch: async () => { calls.push("sessionEventsSearch"); return state.eventsSearchResult; },
    sessionEventsSearchPaged: async (opts: { sessionId: string; limit?: number; pageId?: string }) => {
      calls.push("sessionEventsSearchPaged");
      if (state.pagedPages === null) return { items: state.eventsSearchResult, next_page_id: null };
      const key = opts.pageId ?? "0"; // 首页 key "0"；后续页 key = 上一页返回的 next_page_id
      return state.pagedPages[key] ?? { items: [], next_page_id: null };
    },
    sessionGoalStart: async () => ({ ok: true }),
    sessionGoalStop: async () => ({ ok: true }),
    sessionGoalResume: async () => { calls.push("sessionGoalResume"); return { ok: true }; },
    sessionGet: async (sessionId: string) => ({ execution_status: "idle", session_id: sessionId }),
    sessionFinalResponse: async () => ({ response: "" }),
    approvePermission: async () => ({ ok: true }),
    onEvent: (h: (ev: TransportEvent) => void) => { handlers.push(h); },
    post: async () => ({}),
    close: async () => {},
  } as unknown as ITransport;
  return {
    transport,
    handlers,
    calls,
    sessionNewOpts,
    sessionPromptCalls,
    get eventsSearchResult() { return state.eventsSearchResult; },
    set eventsSearchResult(v: unknown[]) { state.eventsSearchResult = v; },
    get pagedPages() { return state.pagedPages; },
    set pagedPages(v: Record<string, { items: unknown[]; next_page_id: string | null }> | null) { state.pagedPages = v; },
    get brainStatus() { return state.brainStatus; },
    set brainStatus(v: string | null) { state.brainStatus = v; },
  };
}

/** screen-tools mock（Step 15：cu_act 直接调 screen-tools——测试注入断言 tool+args 透传 + 结果三态模拟） */
function makeMockScreenTools(
  impl?: (tool: string, args: Record<string, unknown>) => ScreenToolCallResult | Promise<ScreenToolCallResult>,
): { caller: ScreenToolsCaller; calls: Array<[string, Record<string, unknown>]> } {
  const calls: Array<[string, Record<string, unknown>]> = [];
  return {
    calls,
    caller: {
      call: async (tool, args) => {
        calls.push([tool, args]);
        return impl ? await impl(tool, args) : { ok: true, result: { cmd: tool } };
      },
    },
  };
}

/** 推送壳事件 → client.handleTransportEvent → engine 事件 → 事件缓冲（Step 15 起不再触发 hook 注入） */
function pushEvent(mock: ReturnType<typeof makeMockTransport>, ev: TransportEvent): void {
  for (const h of [...mock.handlers]) h(ev);
}

/** 轮询等待条件成立（hook 注入是 fire-and-forget async——异步断言需等待） */
async function waitFor(pred: () => boolean, timeoutMs = 2000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new Error("waitFor 超时（条件未成立）");
    await sleep(20);
  }
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push({ name, fn });
  };

  console.log("\n📦 brain-link");

  // ---- plan 61：computer-use goal 注入模板含「感知通道选型」节（3 通道表 + 组合模式不盲点）----
  test("plan 61：computer-use goal 模板含「感知通道选型」节（win API/YOLO/OCR 三通道 + 组合模式不盲点）", () => {
    const ins = buildComputerUseGoalInstruction("测试 goal", "errHits 非空");
    assert.ok(ins.includes("感知通道选型"), "模板含选型节标题");
    assert.ok(ins.includes("win API"), "模板含 win API 通道（确定性优先——窗口身份/布局/几何）");
    assert.ok(ins.includes("YOLO"), "模板含 YOLO 通道（图标/图形元素定位）");
    assert.ok(ins.includes("OCR"), "模板含 OCR 通道（文本内容读取）");
    assert.ok(ins.includes("组合模式"), "模板含组合模式引导（YOLO 定位→hover→OCR 确认→点击）");
    assert.ok(ins.includes("禁止盲点"), "模板含不盲点纪律（点击前必须确认目标身份）");
    assert.ok(ins.includes("errHits 非空"), "acceptance 占位符替换生效（<验收标准> 被替换，不留字面占位符）");
    assert.ok(!ins.includes("<acceptance>"), "无英文占位符残留（<acceptance> 不匹配 replace 目标——审查修复）");
  });

  // ---- 测试工具：虚拟 stdio 对（收集输出行 + 可注入输入）----
  class PairIO {
    input = new Readable({ read() {} });
    outputLines: string[] = [];
    output = new Writable({
      write: (chunk: Buffer, _enc, cb) => {
        this.outputLines.push(chunk.toString("utf-8").trim());
        cb();
      },
    });
    send(msg: unknown) {
      this.input.push(JSON.stringify(msg) + "\n");
    }
    waitResponse(pred: (line: string) => boolean, timeoutMs = 3000): Promise<string> {
      const t0 = Date.now();
      return new Promise((resolve, reject) => {
        const poll = () => {
          const hit = this.outputLines.find(pred);
          if (hit !== undefined) {
            resolve(hit);
            return;
          }
          if (Date.now() - t0 > timeoutMs) {
            reject(new Error(`超时未收到响应；已收到: ${this.outputLines.join(" | ")}`));
            return;
          }
          setTimeout(poll, 20);
        };
        poll();
      });
    }
  }

  /** 新建测试 server（注入 mock transport + 独立 state dir + brain-session 状态文件 + screen-tools mock）；
   *  返回 {close, stateDir}（stateDir 供 phase 惰性验证断言读回状态文件） */
  function makeServer(io: PairIO, mock: ReturnType<typeof makeMockTransport>, opts: {
    brainSessionId?: string;
    seedSessionId?: string;
    screenTools?: ScreenToolsCaller;
    stateDir?: string;
  } = {}): { close(): void; stateDir: string } {
    const stateDir = opts.stateDir ?? mkdtempSync(join(tmpdir(), "brain-link-test-"));
    // 大脑会话 id 状态文件（e2e-mcp spawn 写；brain-link hook 读——测试预写触发注入；
    //  phase/ready 初始态：未写 = 环境准备/未就绪，readBrainSessionFile 容错兜底）
    if (opts.brainSessionId !== undefined) {
      // plan 68：默认写 phase=执行（既有 cu_act 测试聚焦分发/注入，非 phase 门禁——门禁单独测；
      //   phase=环境准备 会让 phaseGateForCuAct 拦截非搭屏 command + 触发三分屏验证，污染 st.calls）
      writeFileSync(
        join(stateDir, "brain-session.json"),
        JSON.stringify({ sessionId: opts.brainSessionId, at: new Date().toISOString(), phase: "执行", ready: true }),
        "utf-8",
      );
    }
    // 小脑会话预置（cu_status trace 需 session_id——Step 15 后 cu_act 不再建小脑会话；镜像 engine.state 恢复）
    if (opts.seedSessionId !== undefined) {
      const engineStateDir = join(stateDir, "brain-link-cerebellum");
      mkdirSync(engineStateDir, { recursive: true }); // per-target state dir 未必存在（cu_act 不再建会话触发）
      writeFileSync(
        join(engineStateDir, "engine.state"),
        JSON.stringify({ session_id: opts.seedSessionId, execution_status: "idle", updated_at: "" }),
        "utf-8",
      );
    }
    const server = startBrainLinkServer({
      input: io.input,
      output: io.output,
      toolTimeoutMs: 3000,
      transport: mock.transport,
      stateDir,
      brainSessionFile: join(stateDir, "brain-session.json"),
      screenTools: opts.screenTools,
    });
    return { close: () => server.close(), stateDir };
  }

  /** 调用工具并等待响应（返回 result.content[0].text——plan 66 纯文本直出） */
  async function callTool(io: PairIO, id: number, name: string, args: Record<string, unknown>): Promise<string> {
    io.send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
    const resp = await io.waitResponse((l) => l.includes(`"id":${id}`));
    return (JSON.parse(resp).result as { content: [{ text: string }] }).content[0].text;
  }

  test("MCP initialize 返回 serverInfo + tools capability", async () => {
    const io = new PairIO();
    const server = startBrainLinkServer({ input: io.input, output: io.output, toolTimeoutMs: 1000 });
    io.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
    const resp = await io.waitResponse((l) => l.includes('"serverInfo"'));
    const parsed = JSON.parse(resp);
    assert.equal(parsed.result.serverInfo.name, "mypi-brain-link");
    assert.ok(parsed.result.capabilities.tools);
    server.close();
  });

  test("tools/list 暴露 cu_* 三件套（cu_act/cu_observe/cu_status——plan 66 决策 2 工具数 7→3；旧 4 工具消失，一次性替换无双轨）", async () => {
    const io = new PairIO();
    const server = makeServer(io, makeMockTransport(), { screenTools: { call: async () => ({ ok: false, error: "mock" }) } });
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const resp = await io.waitResponse((l) => l.includes('"tools"'));
    const parsed = JSON.parse(resp);
    const names = (parsed.result.tools as Array<{ name: string }>).map((t) => t.name);
    assert.deepEqual(names.sort(), ["cu_act", "cu_observe", "cu_status"].sort(), `工具面恰 3 个（实际 ${names.join(", ")}）`);
    // plan 66 决策 7（一次性替换）：旧 4 工具并入 command，不得残留
    for (const gone of ["cu_get_events", "cu_trace", "cu_input_method", "cu_schema"]) {
      assert.ok(!names.includes(gone), `不应再暴露 ${gone}（plan 66 并入 command）`);
    }
    // Step 15：删 7 个生命周期工具（小脑确定性执行后无 LLM run，8 态控制失去对象）
    for (const gone of ["cu_pause", "cu_interrupt", "cu_resume", "cu_abort", "cu_confirm", "cu_finish", "cu_cleanup"]) {
      assert.ok(!names.includes(gone), `不应再暴露 ${gone}（Step 15 删）`);
    }
    // brain_* 监督工具已删（主 agent 监督入口统一 e2e-mcp）
    for (const gone of ["brain_spawn", "brain_observe", "brain_intervene", "brain_get_events"]) {
      assert.ok(!names.includes(gone), `不应再暴露 ${gone}`);
    }
    // cu_review 已移除（plan 40 收尾：大脑文件写 → cu_save_* 独立 stdio MCP，复盘 → review skill）
    assert.ok(!names.includes("cu_review"), "cu_review 应已从 brain-link 移除");
    // cu_run 已删除（Step 12：大脑工具面唯一下发通道 = cu_act 原子步骤——抽象路径堵死）
    assert.ok(!names.includes("cu_run"), "cu_run 应已从 brain-link 移除（Step 12——唯一通道 cu_act）");
    server.close();
  });

  test("ping 返回空 result", async () => {
    const io = new PairIO();
    const server = startBrainLinkServer({ input: io.input, output: io.output, toolTimeoutMs: 1000 });
    io.send({ jsonrpc: "2.0", id: 3, method: "ping" });
    const resp = await io.waitResponse((l) => l.includes('"id":3'));
    assert.deepEqual(JSON.parse(resp).result, {});
    server.close();
  });

  test("未知工具返回 isError（不崩溃）", async () => {
    const io = new PairIO();
    const server = startBrainLinkServer({ input: io.input, output: io.output, toolTimeoutMs: 1000 });
    io.send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "cu_nonexistent", arguments: {} } });
    const resp = await io.waitResponse((l) => l.includes('"isError":true'));
    const parsed = JSON.parse(resp);
    assert.ok(String(parsed.result.content[0].text).includes("unknown tool"));
    server.close();
  });

  test("plan 66：cu_act/cu_observe/cu_status 描述自包含（bash 原语——command 一行一参数语义，无 cu_schema 指引）", async () => {
    const io = new PairIO();
    const server = makeServer(io, makeMockTransport());
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const resp = await io.waitResponse((l) => l.includes('"tools"'));
    const parsed = JSON.parse(resp);
    const tools = (parsed.result as { tools: Array<{ name: string; description: string }> }).tools;
    const cuAct = tools.find((t) => t.name === "cu_act");
    assert.ok(cuAct, "cu_act 存在");
    assert.ok(cuAct!.description.includes("click {x, y}"), "cu_act 描述含 click 命令参数语义（一行一命令）");
    assert.ok(cuAct!.description.includes("绝对像素"), "cu_act 描述含坐标原语（绝对像素）");
    assert.ok(!cuAct!.description.includes("cu_schema"), "cu_act 描述不引 cu_schema（plan 66 移除——描述自包含）");
    const cuObserve = tools.find((t) => t.name === "cu_observe");
    assert.ok(cuObserve, "cu_observe 存在");
    assert.ok(cuObserve!.description.includes("input_method"), "cu_observe 描述含 input_method 命令（旧 cu_input_method 并入）");
    assert.ok(!cuObserve!.description.includes("screen_"), "cu_observe 描述不露 screen_* 全名（简短感知名外露）");
    const cuStatus = tools.find((t) => t.name === "cu_status");
    assert.ok(cuStatus, "cu_status 存在");
    assert.ok(cuStatus!.description.includes("trace"), "cu_status 描述含 trace 命令（旧 cu_trace/cu_get_events 并入）");
    assert.ok(cuStatus!.description.includes("phase"), "cu_status 描述含任务状态 phase");
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 66：cu_act 确定性执行——{command, ...扁平参数} command 分发器 + 纯文本返回
  // -------------------------------------------------------------------------

  test("cu_act：{command, ...扁平参数} → command 分发器（click → screen_click，直接调 screen-tools）+ 纯文本返回 + 结果注入大脑", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    const text = await callTool(io, 10, "cu_act", { command: "click", x: 100, y: 200 });
    assert.ok(text.startsWith("click ok "), `成功纯文本 body（${text}）`);
    assert.ok(!text.includes("step"), "返回无 step（小脑无状态，动作计数多余已去）");
    // command 分发断言（简短动作名 → 引擎 screen_* 工具 + 扁平参数重组——剥 command 键，引擎零改动）
    assert.deepEqual(st.calls, [["screen_click", { x: 100, y: 200 }]], "click → screen_click（扁平参数透传）");
    assert.equal(mock.sessionNewOpts.length, 0, "不再建小脑会话（Step 15——不经小脑 LLM 文本注入）");
    // 结果注入大脑（hook 信号源 = 直接调用结果，非 WS 事件流检测）
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    const injected = mock.sessionPromptCalls[0];
    assert.equal(injected.sessionId, "brain-1", "注入大脑会话（状态文件读出的 id）");
    assert.ok(injected.content.includes("小脑动作完成（screen_click）"), "消息含工具名（plan 66 去'第 N 步'——小脑无状态）");
    assert.ok(injected.content.includes("screen_click（status=completed）"), "消息含工具结果摘要（status=completed）");
    assert.ok(injected.content.includes('"cmd":"screen_click"'), "消息含执行结果内容");
    assert.ok(injected.content.includes("请决策下一步动作"), "消息含决策请求");
    server.close();
  });

  test("cu_act：screen-tools 调用失败 → 行尾 [error: ...] 文本（数据非 isError）+ 错误摘要注入大脑（hook 信号源三态）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(() => ({ ok: false, error: "[ERR_SCREEN_MCP_TOOL_ERROR] screen-mcp 工具返回错误: boom" }));
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    const text = await callTool(io, 10, "cu_act", { command: "type", hwnd: 5, text: "x".repeat(52) });
    assert.ok(text.startsWith("[error: "), `失败 → 行尾 [error: ...] 文本（数据非 isError——决策 1）: ${text}`);
    assert.ok(text.includes("ERR_SCREEN_MCP_TOOL_ERROR"), "错误信息透传");
    // 失败也注入大脑（错误摘要——大脑据错误决策下一步）
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    const injected = mock.sessionPromptCalls[0].content;
    assert.ok(injected.includes("screen_type（status=error）"), "失败摘要注入（status=error）");
    assert.ok(injected.includes("ERR_SCREEN_MCP_TOOL_ERROR"), "错误信息注入大脑");
    server.close();
  });

  test("cu_act：screen-tools 调用超时 → [error: ...] + 超时错误注入大脑", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(() => ({ ok: false, error: "timeout:screen-tools.screen_type:30000ms" }));
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    const text = await callTool(io, 10, "cu_act", { command: "type", hwnd: 5, text: "x".repeat(52) });
    assert.ok(text.startsWith("[error: "), "超时三态 → [error: ...] 文本（数据非 isError）");
    assert.ok(text.includes("timeout"), "超时三态");
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    assert.ok(mock.sessionPromptCalls[0].content.includes("timeout"), "超时错误注入大脑");
    server.close();
  });

  test("cu_act：缺 command → [error: ERR_OPENHANDS_TOOLS_CU_ACT]（数据非 isError——协议层不置错误位）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    const text = await callTool(io, 10, "cu_act", {});
    assert.ok(text.includes("[error: [ERR_OPENHANDS_TOOLS_CU_ACT]"), "缺 command 拒绝（错误码）");
    assert.ok(text.includes("command 非法"), "缺 command 报错（合法枚举提示）");
    server.close();
  });

  test("cu_act：非法 command（非 ACT_COMMAND_MAP——如感知类 perceive）→ 拒绝并注明合法枚举（ERR_OPENHANDS_TOOLS_CU_ACT）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: st.caller });
    const text = await callTool(io, 10, "cu_act", { command: "perceive" }); // perceive 是观察类（cu_observe），非动作
    assert.ok(text.includes("[error: [ERR_OPENHANDS_TOOLS_CU_ACT]"), "非法 command 拒绝（错误码）");
    assert.ok(text.includes("click"), "错误信息注明合法枚举");
    assert.equal(st.calls.length, 0, "拒绝发生在调用前（command 分发器拦截——不调 screen-tools）");
    server.close();
  });

  test("cu_act：缺必填参数 → 拒绝（按 screen-tools schema 校验——缺参不静默走引擎默认值）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    const text = await callTool(io, 10, "cu_act", { command: "click" });
    assert.ok(text.includes("[error: [ERR_OPENHANDS_TOOLS_CU_ACT]"), "缺必填参数拒绝（错误码）");
    assert.ok(text.includes("缺必填参数"), "缺必填参数拒绝（x/y）");
    assert.ok(text.includes("x, y"), "错误信息含缺参字段 x,y");
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 66：cu_status.status 任务状态（决策 3/4——phase/ready/last_action/stalled，无 step）
  // -------------------------------------------------------------------------

  test("cu_status：{command:\"status\"} 返回任务状态（phase/ready/last_action/stalled——无 step，决策 3/4）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    // 显式写 phase=环境准备（plan 68：makeServer 默认 phase=执行——本测试聚焦 status 初始态）
    writeFileSync(
      join(server.stateDir, "brain-session.json"),
      JSON.stringify({ sessionId: "brain-1", at: new Date().toISOString(), phase: "环境准备", ready: false }),
      "utf-8",
    );
    // 未执行过 → last_action=null；phase=环境准备/未就绪
    const init = await callTool(io, 10, "cu_status", { command: "status" });
    assert.ok(init.includes("last_action=null"), "未执行过 → last_action=null");
    assert.ok(init.includes("phase=环境准备"), "初始 phase=环境准备");
    assert.ok(init.includes("stalled=false"), "初始未熔断");
    assert.ok(!init.includes("step="), "无 step 字段（小脑无状态，动作计数多余已去）");
    // 执行后 → 上次执行结果 + 状态
    await callTool(io, 11, "cu_act", { command: "click", x: 1, y: 2 });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    const stt = await callTool(io, 12, "cu_status", { command: "status" });
    assert.ok(stt.includes("last_action=screen_click(ok)"), "上次执行工具+状态");
    assert.ok(!stt.includes("step="), "执行后仍无 step 字段");
    server.close();
  });

  test("cu_status：phase 惰性验证（决策 6——三分屏就位 → 环境准备→执行，win API 确定性检查非大脑自报）+ 推进后零开销", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const stateDir = mkdtempSync(join(tmpdir(), "brain-link-phase-"));
    // e2e_spawn 初始态（plan 66：{sessionId, at, phase: 环境准备, ready: false}——确定性工程写）
    writeFileSync(
      join(stateDir, "brain-session.json"),
      JSON.stringify({ sessionId: "brain-1", at: new Date().toISOString(), phase: "环境准备", ready: false }),
      "utf-8",
    );
    // 三分屏就位 mock（screen_screen_size 2560 宽 → 默认归一化 0.25/0.25/0.5 换算 640/640/1280——plan 63 坐标标准；标题匹配）
    const st = makeMockScreenTools((tool) => {
      if (tool === "screen_screen_size") {
        return { ok: true, result: { width: 2560, height: 1440 } };
      }
      if (tool === "screen_windows_list") {
        return {
          ok: true,
          result: { windows: [
            { title: "kimi user@host - bash", rect: { x: 0, width: 640 } },
            { title: "brain-dashboard", rect: { x: 640, width: 640 } },
            { title: "myrepo - Visual Studio Code", rect: { x: 1280, width: 1280 } },
          ] },
        };
      }
      return { ok: true, result: { cmd: tool } };
    });
    const server = makeServer(io, mock, { screenTools: st.caller, stateDir });
    // 第一次 cu_status.status → 惰性验证三分屏 → 就位自动转执行（非大脑自报）
    const text = await callTool(io, 10, "cu_status", { command: "status" });
    assert.ok(text.includes("phase=执行"), "三分屏就位 → phase 自动转执行");
    assert.ok(text.includes("ready=true"), "环境就绪标志 ready=true");
    assert.ok(text.includes("stalled=false"), "未熔断");
    // 状态文件被确定性工程推进
    const file = JSON.parse(readFileSync(join(stateDir, "brain-session.json"), "utf-8")) as { phase: string; ready: boolean };
    assert.equal(file.phase, "执行", "brain-session.json phase 被推进为执行");
    assert.equal(file.ready, true, "brain-session.json ready=true");
    // 推进后零开销：phase=执行 不再验证（screen_windows_list 只调一次）
    await callTool(io, 11, "cu_status", { command: "status" });
    assert.equal(st.calls.filter(([t]) => t === "screen_windows_list").length, 1, "进入执行后不再惰性验证（零开销）");
    server.close();
  });

  test("cu_status：三分屏未就位 → phase 保持环境准备（ready=false——惰性验证失败不推进，下次重试）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const stateDir = mkdtempSync(join(tmpdir(), "brain-link-phase-"));
    writeFileSync(
      join(stateDir, "brain-session.json"),
      JSON.stringify({ sessionId: "brain-1", at: new Date().toISOString(), phase: "环境准备", ready: false }),
      "utf-8",
    );
    const st = makeMockScreenTools((tool) => {
      if (tool === "screen_screen_size") return { ok: true, result: { width: 2560, height: 1440 } };
      return { ok: true, result: { windows: [
        { title: "kimi - bash", rect: { x: 0, width: 640 } },
      ] } }; // 只有终端一窗 → 三分屏未就位
    });
    const server = makeServer(io, mock, { screenTools: st.caller, stateDir });
    const text = await callTool(io, 10, "cu_status", { command: "status" });
    assert.ok(text.includes("phase=环境准备"), "三分屏未就位 → phase 保持环境准备");
    assert.ok(text.includes("ready=false"), "ready=false");
    const file = JSON.parse(readFileSync(join(stateDir, "brain-session.json"), "utf-8")) as { phase: string; ready: boolean };
    assert.equal(file.phase, "环境准备", "状态文件不被推进（下次 cu_status 重试验证）");
    assert.equal(file.ready, false, "ready 保持 false");
    server.close();
  });

  test("cu_status：三分屏验收失败带诊断（坑 90——缺观测页/几何不符，大脑不再盲目重搭布局）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const stateDir = mkdtempSync(join(tmpdir(), "brain-link-phase-diag-"));
    writeFileSync(
      join(stateDir, "brain-session.json"),
      JSON.stringify({ sessionId: "brain-1", at: new Date().toISOString(), phase: "环境准备", ready: false }),
      "utf-8",
    );
    // 场景：只有终端 + VS Code（缺观测页——第 3 轮实测：大脑只搭二分屏没打开观测页）
    const st = makeMockScreenTools((tool) => {
      if (tool === "screen_screen_size") return { ok: true, result: { width: 2560, height: 1440 } };
      return { ok: true, result: { windows: [
        { title: "kimi - bash", rect: { x: 0, width: 640 } },
        { title: "myrepo - Visual Studio Code", rect: { x: 1280, width: 1280 } },
      ] } }; // 缺观测页（dashboard/8124 无窗口）
    });
    const server = makeServer(io, mock, { screenTools: st.caller, stateDir });
    const text = await callTool(io, 10, "cu_status", { command: "status" });
    assert.ok(text.includes("三分屏诊断"), "验收失败返回诊断信息");
    assert.ok(text.includes("未找到"), "诊断说明哪一屏缺失");
    assert.ok(text.includes("dashboard"), "诊断明确指出缺观测页（dashboard）——大脑知道要打开观测页而非重搭布局");
    assert.ok(!text.includes("phase=执行"), "未就位不转执行");
    server.close();
  });

  test("坑 95：terminal 纯位置定位——标题 /mcp-config（kimi 视图易变）位置对 → 命中；标题对但位置错 → 诊断报位置", async () => {
    // 场景 A：三屏全就位，terminal 标题是 /mcp-config（kimi 当前视图）→ 应命中（不看标题看位置）
    {
      const io = new PairIO();
      const mock = makeMockTransport();
      const stateDir = mkdtempSync(join(tmpdir(), "brain-link-t95-a-"));
      writeFileSync(
        join(stateDir, "brain-session.json"),
        JSON.stringify({ sessionId: "brain-1", at: new Date().toISOString(), phase: "环境准备", ready: false }),
        "utf-8",
      );
      const st = makeMockScreenTools((tool) => {
        if (tool === "screen_screen_size") return { ok: true, result: { width: 2560, height: 1440 } };
        return { ok: true, result: { windows: [
          { title: "/mcp-config", rect: { x: 0, width: 640 } },          // kimi 终端（标题是 /mcp-config）
          { title: "大脑观测面板 - Google Chrome", rect: { x: 640, width: 640 } },
          { title: "myrepo - Visual Studio Code", rect: { x: 1280, width: 1280 } },
        ] } };
      });
      const server = makeServer(io, mock, { screenTools: st.caller, stateDir });
      const text = await callTool(io, 10, "cu_status", { command: "status" });
      assert.ok(text.includes("phase=执行"), `坑95A：terminal 标题 /mcp-config 位置对 → 命中转执行（${text}）`);
      server.close();
    }
    // 场景 B：terminal 标题含 kimi 但位置不在左列 → 不命中 + 诊断报位置
    {
      const io = new PairIO();
      const mock = makeMockTransport();
      const stateDir = mkdtempSync(join(tmpdir(), "brain-link-t95-b-"));
      writeFileSync(
        join(stateDir, "brain-session.json"),
        JSON.stringify({ sessionId: "brain-1", at: new Date().toISOString(), phase: "环境准备", ready: false }),
        "utf-8",
      );
      const st = makeMockScreenTools((tool) => {
        if (tool === "screen_screen_size") return { ok: true, result: { width: 2560, height: 1440 } };
        return { ok: true, result: { windows: [
          { title: "kimi - bash", rect: { x: 700, width: 640 } },         // kimi 标题对但位置不在 x=0
          { title: "大脑观测面板 - Google Chrome", rect: { x: 640, width: 640 } },
          { title: "myrepo - Visual Studio Code", rect: { x: 1280, width: 1280 } },
        ] } };
      });
      const server = makeServer(io, mock, { screenTools: st.caller, stateDir });
      const text = await callTool(io, 10, "cu_status", { command: "status" });
      assert.ok(text.includes("phase=环境准备"), "坑95B：terminal 位置不在左列 → 不命中");
      assert.ok(text.includes("terminal") && text.includes("左列"), `坑95B：诊断报位置问题（左列）而非标题（${text}）`);
      server.close();
    }
  });

  test("plan 68 phase 门禁：环境准备阶段 cu_act 拒非搭屏 command（scroll 被拒 + 诊断）+ 放行搭屏 command（act/type）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const stateDir = mkdtempSync(join(tmpdir(), "brain-link-phase-gate-"));
    writeFileSync(
      join(stateDir, "brain-session.json"),
      JSON.stringify({ sessionId: "brain-1", at: new Date().toISOString(), phase: "环境准备", ready: false }),
      "utf-8",
    );
    // screen_screen_size 返回 2560（phaseGateForCuAct 触发三分屏验证拿诊断）；其余默认
    const st = makeMockScreenTools((tool) => {
      if (tool === "screen_screen_size") return { ok: true, result: { width: 2560, height: 1440 } };
      return { ok: true, result: { windows: [] } };
    });
    const server = makeServer(io, mock, { screenTools: st.caller, stateDir });
    // 非搭屏 command（scroll 阅读滚动——环境准备阶段不需要）→ 被 phase 门禁拒绝
    const rejected = await callTool(io, 10, "cu_act", { command: "scroll", x: 100, y: 200, hwnd: 5 });
    assert.ok(rejected.includes("ERR_OPENHANDS_TOOLS_PHASE_GATE"), "环境准备阶段非搭屏 command 被拒（phase 门禁）");
    assert.ok(rejected.includes("只允许搭屏动作"), "错误说明 phase 门禁语义");
    assert.ok(rejected.includes("scroll"), "明确指出被拒的 command");
    // 搭屏 command（act / type——type 输入观测页 URL 属搭屏）→ 放行（走 screen-tools）
    const allowed = await callTool(io, 11, "cu_act", { command: "act", hwnd: 657590 });
    assert.ok(allowed.startsWith("act ok "), `搭屏 command act 放行（${allowed}）`);
    const allowedType = await callTool(io, 12, "cu_act", { command: "type", hwnd: 657590, text: "http://127.0.0.1:8124" });
    assert.ok(allowedType.startsWith("type ok "), `搭屏 command type（观测页 URL）放行（${allowedType}）`);
    server.close();
  });

  test("plan 68 phase 门禁：执行阶段 cu_act 全放行（type/scroll 等非搭屏 command 不被拒）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const stateDir = mkdtempSync(join(tmpdir(), "brain-link-phase-gate-exec-"));
    writeFileSync(
      join(stateDir, "brain-session.json"),
      JSON.stringify({ sessionId: "brain-1", at: new Date().toISOString(), phase: "执行", ready: true }),
      "utf-8",
    );
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: st.caller, stateDir });
    const text = await callTool(io, 10, "cu_act", { command: "type", hwnd: 100, text: "hello" });
    assert.ok(text.startsWith("type ok "), `执行阶段 type 放行（${text}）`);
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 66：cu_observe 只读观察通道（感知白名单 command → 引擎工具同步纯文本返回）
  // -------------------------------------------------------------------------

  test("cu_observe：{command, ...扁平参数} → 感知类同步返回纯文本（直接调 screen-tools，不经 cu_act→hook 注入）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(() => ({
      ok: true,
      result: { ok: true, window_focus: "fullscreen", elements_count: 3, texts: ["File"], errHits: [], targets: [] },
    }));
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    const text = await callTool(io, 10, "cu_observe", { command: "perceive", target_hwnd: 1182174 });
    assert.ok(text.startsWith("perceive ok "), `观察成功纯文本 body（${text}）`);
    assert.ok(text.includes('"elements_count":3'), "同步拿到感知摘要（不经 cu_act→hook 注入异步链路）");
    assert.deepEqual(st.calls, [["screen_perceive", { target_hwnd: 1182174 }]], "perceive → screen_perceive（扁平参数透传）");
    await sleep(100);
    assert.equal(mock.sessionPromptCalls.length, 0, "观察不经注入（同步返回，不触发大脑决策请求）");
    server.close();
  });

  test("cu_observe：操作类拒绝（白名单约束——大脑只决策不下手，ERR_OPENHANDS_TOOLS_OBSERVE）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: st.caller });
    const text = await callTool(io, 10, "cu_observe", { command: "click", x: 1, y: 2 });
    assert.ok(text.includes("[error: [ERR_OPENHANDS_TOOLS_OBSERVE]"), "操作类拒绝（错误码）");
    assert.ok(text.includes("cu_act"), "注明操作类经 cu_act 小脑执行");
    assert.equal(st.calls.length, 0, "拒绝发生在调用前（白名单拦截——不调 screen-tools）");
    server.close();
  });

  test("cu_observe：缺必填参数 → [error: ERR_OPENHANDS_TOOLS_OBSERVE]（region 缺 x/y/width/height 拒绝）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: st.caller });
    const text = await callTool(io, 10, "cu_observe", { command: "region" });
    assert.ok(text.includes("[error: [ERR_OPENHANDS_TOOLS_OBSERVE]"), "缺必填参数拒绝（错误码）");
    assert.ok(text.includes("缺必填参数"), "缺必填参数拒绝（x/y/width/height）");
    assert.equal(st.calls.length, 0, "缺参不调 screen-tools");
    server.close();
  });

  test("cu_observe {command:\"input_method\"}：输入法状态（旧 cu_input_method 并入——mock screen_input_method，毫秒级零 OCR）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(() => ({
      ok: true,
      result: { ok: true, input_method: "en", hwnd: 42, window_title: "test.md - mypi - Visual Studio Code" },
    }));
    const server = makeServer(io, mock, { screenTools: st.caller });
    const text = await callTool(io, 10, "cu_observe", { command: "input_method" });
    assert.ok(text.startsWith("input_method ok "), "输入法状态纯文本返回");
    assert.ok(text.includes('"input_method":"en"'), "输入法状态透传（en/zh）");
    assert.deepEqual(st.calls, [["screen_input_method", {}]], "调 screen-tools screen_input_method（经 http 8123——不 import screen-mcp）");
    await sleep(100);
    assert.equal(mock.sessionPromptCalls.length, 0, "输入法查询纯查询（不触发注入）");
    server.close();
  });

  // -------------------------------------------------------------------------
  // Step 15：hook 信号源 = cu_act 直接调用结果（不再依赖 WS 事件流检测）
  // -------------------------------------------------------------------------

  test("hook：WS 事件流不再驱动注入（Step 15——信号源 = cu_act 直接结果；thought/state/工具事件仅服务事件缓冲）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock, { brainSessionId: "brain-1" });
    await callTool(io, 10, "cu_status", { command: "status" });
    // 旧信号源事件（thought/state_update/screen_* tool_call）→ 不触发注入
    pushEvent(mock, { kind: "thought_chunk", text: "思考中" });
    pushEvent(mock, { kind: "state_update", status: "running" });
    pushEvent(mock, { kind: "tool_call_terminal", tool_call_id: "t1", tool_name: "screen_perceive", status: "success", raw_output: "旧事件" });
    await sleep(100);
    assert.equal(mock.sessionPromptCalls.length, 0, "WS 事件不触发注入（事件流与 hook 解耦——小脑无 LLM run，无新完成信号）");
    server.close();
  });

  test("hook：cu_act 执行完成但无大脑会话状态文件 → 不注入（执行照常成功）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: st.caller }); // 无 brainSessionId（未 spawn 大脑）
    const text = await callTool(io, 10, "cu_act", { command: "click", x: 1, y: 2 });
    assert.ok(text.startsWith("click ok "), "执行照常成功（注入失败不影响执行）");
    await sleep(100);
    assert.equal(mock.sessionPromptCalls.length, 0, "无大脑会话文件 → 不注入");
    server.close();
  });

  test("hook：cu_act 结果注入含缓冲中最近归并 thought_block（历史思考保留展示——design 契约 outputSummary = thought 归并 + 工具摘要）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    await callTool(io, 10, "cu_status", { command: "status" });
    // 历史 thought 碎片（WS 流仍收——归并进缓冲供注入展示）
    pushEvent(mock, { kind: "thought_chunk", text: "我应该先看" });
    pushEvent(mock, { kind: "thought_chunk", text: "屏幕内容" });
    pushEvent(mock, { kind: "tool_call_terminal", tool_call_id: "t0", tool_name: "screen_perceive", status: "success", raw_output: "历史" });
    await sleep(50); // flush thought（非 thought 事件触发）
    // 新动作执行 → 结果注入（含最近归并 thought 块）
    await callTool(io, 11, "cu_act", { command: "click", x: 1, y: 2 });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    const content = mock.sessionPromptCalls[0].content;
    assert.ok(content.includes("思考：我应该先看屏幕内容"), "注入消息含最近归并 thought 块");
    assert.ok(content.includes("工具：screen_click"), "注入消息含工具摘要");
    server.close();
  });

  test("hook：节流窗口内连续 cu_act → 第二次信号挂 pending 并入最近注入（不丢连续动作完成事件——节流语义只降频）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    // 结果带参数（x 不同 → 摘要可区分）
    const st = makeMockScreenTools((tool, args) => ({ ok: true, result: { cmd: tool, ...args } }));
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    // 动作 1 → 注入（[0]）
    await callTool(io, 10, "cu_act", { command: "click", x: 100, y: 100 });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    // 动作 2（<1s 节流窗口内）→ 挂 pending，不单独注入
    await callTool(io, 11, "cu_act", { command: "click", x: 200, y: 200 });
    await sleep(50);
    assert.equal(mock.sessionPromptCalls.length, 1, "窗口内动作不单独注入（降频）");
    // 动作 3（>1s 后）→ 新注入（[1]），pending 中动作 2 并入（不丢）
    await sleep(1100);
    await callTool(io, 12, "cu_act", { command: "click", x: 300, y: 300 });
    await waitFor(() => mock.sessionPromptCalls.length === 2);
    const merged = mock.sessionPromptCalls[1].content;
    assert.ok(merged.includes("另完成 1 个动作（节流合并）"), "pending 并入最近注入");
    assert.ok(merged.includes("200"), "被节流动作摘要不丢（x=200 参数并入）");
    server.close();
  });

  test("hook：连续 N 步同动作无进展（摘要无变化）→ 熔断停注入；不同动作下发 → 恢复（Step 15 防风暴）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(); // 同动作结果相同（{cmd} 无参数）→ 摘要相同 → 无进展
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    // 4 次同动作（间隔 >1s 避开节流）：前 3 次注入（noProgress 1→2→stalled），第 4 次熔断
    for (let i = 1; i <= 4; i++) {
      if (i > 1) await sleep(1100);
      await callTool(io, 9 + i, "cu_act", { command: "click", x: 1, y: 2 });
    }
    await sleep(150);
    assert.equal(mock.sessionPromptCalls.length, 3, "第 4 步熔断（注入停在 3 次——连续 3 步摘要无变化）");
    // 熔断标志可见（cu_status.stalled——大脑可观测）
    const stt = await callTool(io, 20, "cu_status", { command: "status" });
    assert.ok(stt.includes("stalled=true"), "cu_status 暴露熔断标志");
    // 大脑下发不同动作 → 干预恢复注入
    await sleep(1100);
    await callTool(io, 21, "cu_act", { command: "type", hwnd: 1, text: "x" });
    await waitFor(() => mock.sessionPromptCalls.length === 4);
    assert.ok(mock.sessionPromptCalls[3].content.includes("screen_type"), "不同动作下发 → 熔断恢复注入");
    server.close();
  });

  test("hook：注入后大脑会话 finished → 不调 goalResumeAny（方案 C：普通会话无 goal loop，注入即唤醒）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    mock.brainStatus = "finished"; // 注入后会话 finished（普通会话无 goal loop，无需 resume）
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    await callTool(io, 10, "cu_act", { command: "click", x: 1, y: 2 });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    await sleep(100); // 给 fire-and-forget 后续留时间（应无 resume 调用）
    assert.ok(!mock.calls.includes("sessionGoalResume"), "注入后不调 goalResumeAny（普通会话无 goal loop）");
    server.close();
  });

  test("hook：注入前查大脑状态——大脑 IDLE → 立即注入（Step 13：IDLE 注入永远干净，busy 才延迟）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    mock.brainStatus = "idle"; // 大脑本轮 run() 已结束（IDLE 窗口）——注入干净路径，无打断
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    await callTool(io, 10, "cu_act", { command: "click", x: 1, y: 2 });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    assert.ok(mock.sessionPromptCalls[0].content.includes("小脑动作完成（screen_click）"), "IDLE → 立即注入决策请求");
    assert.ok(!mock.calls.includes("sessionGoalResume"), "IDLE 注入不 resume（方案 C 普通会话无 goal loop）");
    server.close();
  });

  test("hook：注入前查大脑状态——大脑 running（busy）→ 不立即注入，转 IDLE 后延迟注入（Step 13 防打断 kimi）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    mock.brainStatus = "running"; // 大脑 busy（下发后未结束本轮 run()）——busy 注入 = supersede 打断 = kimi 被 cancel
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    await callTool(io, 10, "cu_act", { command: "click", x: 1, y: 2 });
    await sleep(150); // 首次检查仍 running（500ms 重试窗口内）→ 不注入
    assert.equal(mock.sessionPromptCalls.length, 0, "busy 不立即注入（sendMessage 延迟——等待大脑转 IDLE）");
    assert.ok(!mock.calls.includes("sessionGoalResume"), "busy 不 resume（方案 C 普通会话无 goal loop）");
    // 大脑转 IDLE（本轮 run() 结束）→ 延迟重试命中 → 注入
    mock.brainStatus = "idle";
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    assert.ok(mock.sessionPromptCalls[0].content.includes("小脑动作完成（screen_click）"), "转 IDLE 后注入决策请求");
    server.close();
  });

  test("hook：注入前查大脑状态——持续 running 超时 → 放弃注入（busy 不 sendMessage，Step 13 兜底，busy 保护已迁共享模块）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    mock.brainStatus = "running"; // 大脑不听话（本轮 run() 持续不结束）——hook 侧兜底放弃，不打断 kimi
    const oldRetry = BRAIN_INJECT_BUSY.retryMs;
    const oldTimeout = BRAIN_INJECT_BUSY.timeoutMs;
    BRAIN_INJECT_BUSY.retryMs = 50;
    BRAIN_INJECT_BUSY.timeoutMs = 200; // 测试覆写（防 10s 超时拖慢用例）
    const st = makeMockScreenTools();
    let server: { close(): void };
    try {
      server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
      await callTool(io, 10, "cu_act", { command: "click", x: 1, y: 2 });
      await sleep(400); // 超时（50ms 重试 × ≤4 次）后放弃注入
      assert.equal(mock.sessionPromptCalls.length, 0, "持续 busy 超时 → 放弃注入（不得在 busy 时 sendMessage）");
      assert.ok(!mock.calls.includes("sessionCancel"), "放弃注入不打断任何会话（kimi 不被 cancel）");
    } finally {
      BRAIN_INJECT_BUSY.retryMs = oldRetry;
      BRAIN_INJECT_BUSY.timeoutMs = oldTimeout;
    }
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 53：cu_status trace（旧 cu_trace/cu_get_events 并入）——壳事件搜索 + 游标/类型过滤 + 摘要化
  // -------------------------------------------------------------------------

  test("cu_status trace：类型过滤（tool_call 只留工具调用）+ 游标增量（next_after 跳过已消费）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    mock.eventsSearchResult = [
      { type: "acp_tool_call", tool_call_id: "t1", title: "screen_perceive", status: "success", raw_output: "小输出", at: "2026-08-14T00:00:00Z" },
      { type: "agent_message_chunk", text: "阶段汇报", at: "2026-08-14T00:00:01Z" },
      { type: "conversation_state_update", value: { execution_status: "finished" }, at: "2026-08-14T00:00:02Z" },
      { type: "acp_tool_call", tool_call_id: "t2", title: "screen_click", status: "success", raw_output: '{"ok":true}', at: "2026-08-14T00:00:03Z" },
    ];
    // Step 15：cu_act 不再建小脑会话——cu_status trace 会话预置（镜像 engine.state 恢复）
    const server = makeServer(io, mock, { seedSessionId: "mock-cerebellum" });
    // 类型过滤 tool_call
    const filtered = await callTool(io, 11, "cu_status", { command: "trace", type: "tool_call" });
    assert.ok(filtered.includes("trace ok（2 条，next_after=4）"), "tool_call 过滤只留 2 条工具调用");
    assert.ok(filtered.includes("[1] tool_call_summary screen_perceive（status=success） 输出摘要: 小输出"), "第 1 条为工具调用摘要");
    assert.ok(filtered.includes("[4] tool_call_summary screen_click（status=success）"), "被过滤条目占位（seq 连续分配，增量衔接不重复）");
    // 游标增量：after=1 → 跳过已消费，返回剩余匹配
    const inc = await callTool(io, 12, "cu_status", { command: "trace", after: 1, type: "all" });
    assert.ok(inc.includes("trace ok（3 条，next_after=4）"), "after=1 跳过第 1 条，返回 3 条");
    assert.ok(inc.includes("[2] raw 阶段汇报"), "第 2 条为 raw 消息");
    assert.ok(inc.includes("[3] state_change state_update: finished"), "第 3 条为状态变化");
    // after=next_after → 无新事件
    const done = await callTool(io, 13, "cu_status", { command: "trace", after: 4 });
    assert.ok(done.includes("trace ok（无事件，after=4）"), "无新事件");
    server.close();
  });

  test("事件加工：tool_call 输出摘要化（top-N——26 窗口原始输出截成前 5 + 总数，经 cu_status trace 断言）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock, { seedSessionId: "mock-cerebellum" });
    // 26 窗口原始输出（tool_call 摘要化 → top-N）。条目带长描述字段（保证 JSON 总长 > TOOL_OUTPUT_SUMMARY_CHARS=800——
    // 触发结构提取而非截断）
    const windows = Array.from({ length: 26 }, (_, i) => ({
      title: `窗口${i}`,
      hwnd: i,
      desc: "窗口描述信息".repeat(8), // ~88 字符/条 → 总长 > 2000，远超 800 上限
    }));
    mock.eventsSearchResult = [
      { type: "acp_tool_call", tool_call_id: "t1", title: "screen_windows_list", status: "success", raw_output: JSON.stringify(windows), at: "2026-08-14T00:00:00Z" },
    ];
    const text = await callTool(io, 11, "cu_status", { command: "trace", type: "all" });
    assert.ok(text.includes("[1] tool_call_summary screen_windows_list（status=success）"), "trace 含工具调用摘要");
    assert.ok(text.includes("共 26 项"), "摘要含总数（非原始全量）");
    assert.ok(text.includes("仅展示前 5"), "摘要 top-N（窗口列表只留前 5 候选）");
    server.close();
  });

  test("cu_status trace：无小脑会话（未预置会话）→ [error: ...] 文本（数据非 isError——不置协议错误位）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    const text = await callTool(io, 10, "cu_status", { command: "trace" });
    assert.ok(text.includes("[error: [ERR_OPENHANDS_TOOLS_CU_TRACE]"), "无会话报错（错误码）");
    assert.ok(text.includes("无小脑会话"), "无会话报错（Step 15：cu_act 不再建会话——无历史事件可回溯）");
    server.close();
  });

  test("cu_status trace：多页翻页合并（next_page_id 透传——历史事件可达，审查违规 2 修复）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    // 两页：首页（key "0"）= 最近 2 条 + next_page_id="p1"；后续页（key "p1"）= 更早 2 条 + next_page_id=null
    mock.pagedPages = {
      "0": {
        items: [
          { type: "acp_tool_call", tool_call_id: "t3", title: "screen_perceive", status: "success", raw_output: "最近", at: "2026-08-14T00:00:03Z" },
          { type: "agent_message_chunk", text: "阶段汇报", at: "2026-08-14T00:00:02Z" },
        ],
        next_page_id: "p1",
      },
      "p1": {
        items: [
          { type: "acp_tool_call", tool_call_id: "t1", title: "screen_windows_list", status: "success", raw_output: "更早", at: "2026-08-14T00:00:01Z" },
          { type: "acp_tool_call", tool_call_id: "t2", title: "screen_click", status: "success", raw_output: "最早", at: "2026-08-14T00:00:00Z" },
        ],
        next_page_id: null,
      },
    };
    const server = makeServer(io, mock, { seedSessionId: "mock-cerebellum" });
    // 全量回溯：两页合并（历史事件不因"只回最近 limit 条"而不可达）
    const full = await callTool(io, 11, "cu_status", { command: "trace", type: "all" });
    assert.ok(full.includes("trace ok（4 条，next_after=4）"), "两页合并（4 条全量可达）");
    assert.ok(full.includes("[1] tool_call_summary"), "跨页第 1 条（更早页）可达");
    assert.ok(full.includes("[4] tool_call_summary"), "跨页位置连续（合并列表 1-based）");
    // 游标增量：after=2 → 跳过前 2 条（跨页衔接不重复）
    const inc = await callTool(io, 12, "cu_status", { command: "trace", after: 2 });
    assert.ok(inc.includes("trace ok（2 条，next_after=4）"), "after=2 跳过已消费，返回剩余 2 条");
    assert.ok(inc.includes("[3] tool_call_summary"), "跨页衔接不重复（第 3 条开始）");
    server.close();
  });

  test("cu_status：非法 command → [error: ERR_OPENHANDS_TOOLS_CU_STATUS]（status/trace 白名单）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    const text = await callTool(io, 10, "cu_status", { command: "bogus" });
    assert.ok(text.includes("[error: ERR_OPENHANDS_TOOLS_CU_STATUS"), "非法 command 拒绝（错误码）");
    assert.ok(text.includes("status/trace"), "注明合法命令");
    server.close();
  });

  // 顺序执行（真正串行——沿用 computer-use 修复判定：立即入队会交错，防全局状态竞态）
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
    } catch (e) {
      console.error(`  ❌ ${name}: ${(e as Error).message}`);
      failed++;
    }
  }

  console.log(`  ✅ ${passed} 通过, ${failed} 失败`);
  if (failed > 0) throw new Error(`brain-link 测试失败: ${failed}`);
}

// 主模块执行
if (import.meta.main) {
  run();
}

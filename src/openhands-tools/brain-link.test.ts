// =============================================================================
// 测试：brain-link MCP server（协议分发 + 工具面 + target 路由 + plan 53 hook/事件加工/cu_trace）
// 覆盖（plan 验收标准 + 2026-08-14 审查第二轮修复 + Step 15 确定性执行大改 + plan 56 只读观察）：
//   1 MCP 协议：initialize / tools/list / tools/call / ping
//   2 工具面：cu_*（cerebellum）七件套暴露（cu_act/cu_status/cu_get_events/cu_trace/cu_schema +
//     plan 56 cu_observe/cu_input_method）；
//     **无 7 个生命周期工具（Step 15 删：cu_pause/cu_interrupt/cu_resume/cu_abort/cu_confirm/
//       cu_finish/cu_cleanup——小脑确定性执行后无 LLM run，8 态控制失去对象）**；无 brain_*——
//     监督入口统一 e2e；无 cu_review——plan 40；无 cu_run——Step 12
//   3 cu_act（Step 15 确定性执行）：**直接调 screen-tools（mock screenTools 断言 tool+args 透传）**——
//     不经小脑 LLM 文本注入（不 sessionNew/不 sessionPrompt 小脑）；执行结果（成功/失败/超时）
//     **直接注入大脑决策请求**（sessionPrompt 断言——hook 信号源 = 直接调用结果，非 WS 事件流检测）；
//     **非法 tool/缺必填参数 → 拒绝（ERR_OPENHANDS_TOOLS_CU_ACT）**
//   3b plan 56 只读观察：cu_observe 感知类同步返回（不经 cu_act→hook 注入）+ 操作类拒绝
//     （ERR_OPENHANDS_TOOLS_OBSERVE——白名单约束）；cu_input_method 输入法状态返回
//   4 cu_status（Step 15 语义）：上次执行结果 + 累计步数（不再依赖小脑会话状态机）
//   5 hook 管线（节流/熔断/大脑状态检查保留）：节流窗口内连续 cu_act 并入最近注入；连续 N 步
//     同动作无进展熔断（不同动作下发恢复）；大脑 IDLE 立即注入 / busy 延迟 / 持续 busy 放弃
//   6 事件加工（plan 53 Step 1）：agent_thought 碎片归并成 thought_block；tool_call 输出摘要化（top-N）
//   7 cu_trace（plan 53 Step 4）：mock 壳事件搜索 → 游标/类型过滤断言；多页翻页合并（next_page_id 透传）
// 真实壳集成（REST/WS）/ 真实 screen-tools（8123）不在单测覆盖——由 e2e 阶段验证。
// 移植自参考源 openhand_service/tools/ 下原测试（参考源 = MYPI_REF），
//   测试执行改串行（{name, fn} 注册 + 末尾逐测试 await——沿用 computer-use 修复判定，防全局状态竞态）。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";

import {
  startBrainLinkServer,
} from "./brain-link.ts";
import { BRAIN_INJECT_BUSY } from "./brain-inject.ts"; // busy 保护参数已迁入共享模块（plan 53 Step 16）
import type { ScreenToolsCaller, ScreenToolCallResult } from "./types.ts";
import type { ITransport, TransportEvent } from "../openhands-client/index.ts";
import type { ScreenToolSchema } from "../screen-tools/types.ts"; // plan 55：mock listTools 返回的 schema 形状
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

  /** 新建测试 server（注入 mock transport + 独立 state dir + brain-session 状态文件 + screen-tools mock） */
  function makeServer(io: PairIO, mock: ReturnType<typeof makeMockTransport>, opts: {
    brainSessionId?: string;
    seedSessionId?: string;
    screenTools?: ScreenToolsCaller;
  } = {}): { close(): void } {
    const stateDir = mkdtempSync(join(tmpdir(), "brain-link-test-"));
    // 大脑会话 id 状态文件（e2e-mcp spawn 写；brain-link hook 读——测试预写触发注入）
    if (opts.brainSessionId !== undefined) {
      writeFileSync(
        join(stateDir, "brain-session.json"),
        JSON.stringify({ sessionId: opts.brainSessionId, at: new Date().toISOString() }),
        "utf-8",
      );
    }
    // 小脑会话预置（cu_trace 需 session_id——Step 15 后 cu_act 不再建小脑会话；镜像 engine.state 恢复）
    if (opts.seedSessionId !== undefined) {
      const engineStateDir = join(stateDir, "brain-link-cerebellum");
      mkdirSync(engineStateDir, { recursive: true }); // per-target state dir 未必存在（cu_act 不再建会话触发）
      writeFileSync(
        join(engineStateDir, "engine.state"),
        JSON.stringify({ session_id: opts.seedSessionId, execution_status: "idle", updated_at: "" }),
        "utf-8",
      );
    }
    return startBrainLinkServer({
      input: io.input,
      output: io.output,
      toolTimeoutMs: 3000,
      transport: mock.transport,
      stateDir,
      brainSessionFile: join(stateDir, "brain-session.json"),
      screenTools: opts.screenTools,
    });
  }

  /** 调用工具并等待响应（返回解析后的 result 文本） */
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

  test("tools/list 暴露 cu_* 七件套（cu_act/cu_status/cu_get_events/cu_schema/cu_trace + plan 56 cu_observe/cu_input_method；无 7 生命周期工具——Step 15）", async () => {
    const io = new PairIO();
    // 🟡-1 修复（plan 55 审查）：注入 listTools=null 的 screenTools mock——避免该用例直连真实 8123
    // （默认 caller 的 listTools = fetchScreenToolSchemasHttp 真实 HTTP；本用例只断言工具名，
    // 不依赖描述内容——降级纯枚举名足够，消除环境耦合）
    const server = makeServer(io, makeMockTransport(), { screenTools: { call: async () => ({ ok: false, error: "mock" }), listTools: async () => null } });
    io.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const resp = await io.waitResponse((l) => l.includes('"tools"'));
    const parsed = JSON.parse(resp);
    const names = (parsed.result.tools as Array<{ name: string }>).map((t) => t.name);
    for (const expected of [
      "cu_act", "cu_status", "cu_get_events", "cu_schema", "cu_trace", // Step 15 保留四件套 + plan 55 v2 cu_schema（渐进式详情层）
      "cu_observe", "cu_input_method", // plan 56：大脑只读观察通道（眼睛）+ 输入法检测
    ]) {
      assert.ok(names.includes(expected), `缺少工具 ${expected}`);
    }
    assert.equal(names.length, 7, `工具面恰 7 个（实际 ${names.length}——plan 56 5→7）`);
    // Step 15：删 7 个生命周期工具（小脑确定性执行后无 LLM run，8 态控制失去对象——用户三拍板）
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

  // -------------------------------------------------------------------------
  // Step 15：cu_act 确定性执行——直接调 screen-tools（不经小脑 LLM 文本注入）
  // -------------------------------------------------------------------------

  test("cu_act：直接调 screen-tools（tool+args 透传——不经小脑 LLM 文本注入，不建小脑会话）+ 结果注入大脑", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    const text = await callTool(io, 10, "cu_act", { tool: "screen_perceive", args: { target_hwnd: 1182174 } });
    const data = JSON.parse(text) as { ok: boolean; tool: string; result: { cmd: string }; step: number };
    assert.equal(data.ok, true, "执行成功");
    assert.equal(data.tool, "screen_perceive", "返回执行的工具名");
    assert.deepEqual(data.result, { cmd: "screen_perceive" }, "返回 screen-tools 执行结果");
    // 直接调 screen-tools 断言（确定性执行——不经小脑 LLM）
    assert.deepEqual(st.calls, [["screen_perceive", { target_hwnd: 1182174 }]], "直接调 screen-tools（tool + args 透传）");
    assert.equal(mock.sessionNewOpts.length, 0, "不再建小脑会话（小脑会话暂留不注入，Step 15）");
    // 结果注入大脑（hook 信号源 = 直接调用结果，非 WS 事件流检测）
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    const injected = mock.sessionPromptCalls[0];
    assert.equal(injected.sessionId, "brain-1", "注入大脑会话（状态文件读出的 id）");
    assert.ok(injected.content.includes("小脑第 1 步完成"), "消息含第 N 步完成");
    assert.ok(injected.content.includes("screen_perceive（status=completed）"), "消息含工具结果摘要（status=completed）");
    assert.ok(injected.content.includes('"cmd":"screen_perceive"'), "消息含执行结果内容");
    assert.ok(injected.content.includes("请决策下一步动作"), "消息含决策请求");
    server.close();
  });

  test("cu_act：screen-tools 调用失败 → ok:false + 错误摘要注入大脑（hook 信号源三态）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(() => ({ ok: false, error: "[ERR_SCREEN_MCP_TOOL_ERROR] screen-mcp 工具返回错误: boom" }));
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    const text = await callTool(io, 10, "cu_act", { tool: "screen_click", args: { x: 1, y: 2 } });
    const data = JSON.parse(text) as { ok: boolean; tool: string; error: string };
    assert.equal(data.ok, false, "失败三态");
    assert.ok(data.error.includes("ERR_SCREEN_MCP_TOOL_ERROR"), "错误信息透传");
    // 失败也注入大脑（错误摘要——大脑据错误决策下一步）
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    const injected = mock.sessionPromptCalls[0].content;
    assert.ok(injected.includes("screen_click（status=error）"), "失败摘要注入（status=error）");
    assert.ok(injected.includes("ERR_SCREEN_MCP_TOOL_ERROR"), "错误信息注入大脑");
    server.close();
  });

  test("cu_act：screen-tools 调用超时 → ok:false + 超时错误注入大脑", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(() => ({ ok: false, error: "timeout:screen-tools.screen_type:30000ms" }));
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    const text = await callTool(io, 10, "cu_act", { tool: "screen_type", args: { hwnd: 5, text: "x".repeat(52) } });
    const data = JSON.parse(text) as { ok: boolean; error: string };
    assert.equal(data.ok, false);
    assert.ok(data.error.includes("timeout"), "超时三态");
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    assert.ok(mock.sessionPromptCalls[0].content.includes("timeout"), "超时错误注入大脑");
    server.close();
  });

  test("cu_act：缺 tool → 报错（不崩溃）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    io.send({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "cu_act", arguments: {} } });
    const resp = await io.waitResponse((l) => l.includes('"isError":true'));
    const parsed = JSON.parse(resp);
    assert.ok(String(parsed.result.content[0].text).includes("tool 非法"), "缺 tool 报错");
    server.close();
  });

  test("cu_act：非法 tool（非白名单）→ 拒绝并注明合法枚举（ERR_OPENHANDS_TOOLS_CU_ACT）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    io.send({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "cu_act", arguments: { tool: "screen_nonexistent", args: {} } } });
    const resp = await io.waitResponse((l) => l.includes('"isError":true'));
    const parsed = JSON.parse(resp);
    const text = String(parsed.result.content[0].text);
    assert.ok(text.includes("ERR_OPENHANDS_TOOLS_CU_ACT"), "非法 tool 拒绝（错误码）");
    assert.ok(text.includes("screen_perceive"), "错误信息注明合法枚举（白名单）");
    server.close();
  });

  test("cu_act：缺必填参数 → 拒绝（按 screen-tools schema 校验）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    io.send({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "cu_act", arguments: { tool: "screen_click", args: {} } } });
    const resp = await io.waitResponse((l) => l.includes('"isError":true'));
    const parsed = JSON.parse(resp);
    assert.ok(String(parsed.result.content[0].text).includes("缺必填参数"), "缺必填参数拒绝（x/y）");
    server.close();
  });

  test("cu_status：语义 = 上次执行结果 + 累计步数（Step 15 后无小脑会话状态机）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    // 未执行过 → last_action null
    const init = JSON.parse(await callTool(io, 10, "cu_status", {})) as { last_action: unknown; step: number };
    assert.equal(init.last_action, null, "未执行过 → last_action null");
    assert.equal(init.step, 0);
    // 执行后 → 上次执行结果 + 步数
    await callTool(io, 11, "cu_act", { tool: "screen_perceive", args: {} });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    const stt = JSON.parse(await callTool(io, 12, "cu_status", {})) as {
      last_action: { tool: string; ok: boolean };
      step: number;
    };
    assert.equal(stt.last_action.tool, "screen_perceive", "上次执行工具");
    assert.equal(stt.last_action.ok, true, "上次执行成功");
    assert.equal(stt.step, 1, "累计步数（注入成功递增）");
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 55：cu_act 工具描述注入引擎 schema（tools/list 动态拼装——mock listTools 成功/失败）
  // -------------------------------------------------------------------------

  /** mock screen-tools listTools 返回（引擎 schema 语义样本——screen_click 绝对像素 / perceive_region 相对坐标） */
  const mockScreenToolSchemas: ScreenToolSchema[] = [
    {
      name: "screen_click",
      description: "screen_click：屏幕绝对像素坐标点击（x,y 为绝对像素——坐标来自 screen_perceive 返回 targets 中心，非归一化）",
      inputSchema: {
        type: "object",
        properties: { x: { type: "number", description: "屏幕绝对像素 x" }, y: { type: "number", description: "屏幕绝对像素 y" } },
        required: ["x", "y"],
      },
    },
    {
      name: "screen_perceive_region",
      description: "screen_perceive_region：区域左上角绝对坐标 {x,y,width,height}；返回 targets 是 region 相对坐标（需 + 起点）",
      inputSchema: {
        type: "object",
        properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
        required: ["x", "y", "width", "height"],
      },
    },
  ];

  /** 从 tools/list 响应提取 cu_act.tool 参数 description（测试断言辅助） */
  async function cuActToolDescription(io: PairIO): Promise<string> {
    io.send({ jsonrpc: "2.0", id: 99, method: "tools/list" });
    const resp = await io.waitResponse((l) => l.includes('"tools"'));
    const parsed = JSON.parse(resp);
    const tools = (parsed.result as { tools: Array<{ name: string; inputSchema: { properties: Record<string, { description?: string }> } }> }).tools;
    const cuAct = tools.find((t) => t.name === "cu_act");
    assert.ok(cuAct, "cu_act 存在");
    return cuAct!.inputSchema.properties.tool!.description ?? "";
  }

  test("plan 55 v2：cu_act tool 描述 = 渐进式索引层（工具名 + 首句语义——非全量 4.4KB 内联）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: { ...st.caller, listTools: async () => mockScreenToolSchemas } });
    const desc = await cuActToolDescription(io);
    // 索引层：工具名 + 首句语义在
    assert.ok(desc.includes("screen_click"), "索引含 screen_click 工具名");
    assert.ok(desc.includes("绝对像素"), "索引含首句语义（绝对像素坐标）——非全量内联");
    assert.ok(desc.includes("cu_schema"), "索引指引 cu_schema 查详情（渐进式——类似 CLI subcommand --help）");
    // 渐进式：全量参数描述不塞 cu_act（参数详情归 cu_schema）
    assert.ok(!desc.includes("屏幕绝对像素 x"), "cu_act 索引不含参数级描述（渐进式——参数详情经 cu_schema 按需查）");
    server.close();
  });

  test("plan 55 v2：cu_schema 返回单工具完整 schema（渐进式详情层——参数/必填/坑提示全量）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: { ...st.caller, listTools: async () => mockScreenToolSchemas } });
    const text = await callTool(io, 101, "cu_schema", { tool: "screen_click" });
    const data = JSON.parse(text) as { ok: boolean; tool: string; schema: string };
    assert.equal(data.ok, true, "cu_schema ok");
    assert.equal(data.tool, "screen_click", "查询目标正确");
    assert.ok(data.schema.includes("屏幕绝对像素 x"), "详情含参数描述（x = 屏幕绝对像素）");
    assert.ok(data.schema.includes("（必填）"), "详情含必填标记（x,y 必填）");
    assert.ok(data.schema.includes("非归一化"), "详情含坑提示（非归一化）");
    server.close();
  });

  test("plan 55 v2：cu_schema 未知工具 → 抛错（合法枚举提示）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: { ...st.caller, listTools: async () => mockScreenToolSchemas } });
    const text = await callTool(io, 102, "cu_schema", { tool: "screen_bogus" });
    assert.ok(text.includes("合法枚举"), "未知工具抛错含合法枚举提示");
    server.close();
  });

  test("plan 55：listTools 失败 → 降级纯枚举名（功能不阻断——cu_act 照常执行）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: { ...st.caller, listTools: async () => null } });
    const desc = await cuActToolDescription(io);
    assert.ok(desc.includes("白名单"), "降级表述（白名单 screen_* 工具）");
    assert.ok(desc.includes("screen_perceive"), "降级仍含枚举名（screen_perceive）");
    assert.ok(desc.includes("screen_click"), "降级仍含枚举名（screen_click）");
    assert.ok(!desc.includes("绝对像素"), "降级不含引擎语义（拉取失败无 schema 可拼）");
    // 功能不阻断：降级描述下 cu_act 照常执行（描述是增强非必需）
    const text = await callTool(io, 100, "cu_act", { tool: "screen_click", args: { x: 1, y: 2 } });
    const data = JSON.parse(text) as { ok: boolean };
    assert.equal(data.ok, true, "降级不阻断 cu_act 执行");
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    server.close();
  });

  test("plan 55 v2：listTools 失败 → cu_schema 降级（工具名合法但详情不可用）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: { ...st.caller, listTools: async () => null } });
    const text = await callTool(io, 103, "cu_schema", { tool: "screen_click" });
    const data = JSON.parse(text) as { ok: boolean; tool: string; available: string[] };
    assert.equal(data.ok, false, "拉取失败 cu_schema 降级（ok:false）");
    assert.equal(data.tool, "screen_click", "查询目标正确");
    assert.ok(Array.isArray(data.available) && data.available.includes("screen_click"), "降级仍给白名单（工具存在性可知）");
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 56：大脑只读观察通道（cu_observe + cu_input_method）
  // -------------------------------------------------------------------------

  test("plan 56：cu_observe 只读通道——感知类同步返回（直接调 screen-tools，不经 cu_act→hook 注入）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(() => ({
      ok: true,
      result: { ok: true, window_focus: "fullscreen", elements_count: 3, texts: ["File"], errHits: [], targets: [] },
    }));
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    const text = await callTool(io, 10, "cu_observe", { tool: "screen_perceive", args: { target_hwnd: 1182174 } });
    const data = JSON.parse(text) as { ok: boolean; tool: string; result: { elements_count: number } };
    assert.equal(data.ok, true, "观察成功");
    assert.equal(data.tool, "screen_perceive", "观察工具名");
    assert.equal(data.result.elements_count, 3, "同步拿到感知摘要（不经 cu_act→hook 注入异步链路）");
    assert.deepEqual(st.calls, [["screen_perceive", { target_hwnd: 1182174 }]], "直接调 screen-tools（tool+args 透传）");
    await sleep(100);
    assert.equal(mock.sessionPromptCalls.length, 0, "观察不经注入（同步返回，不触发大脑决策请求）");
    server.close();
  });

  test("plan 56：cu_observe 操作类拒绝（白名单约束——大脑只决策不下手，ERR_OPENHANDS_TOOLS_OBSERVE）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { screenTools: st.caller });
    io.send({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "cu_observe", arguments: { tool: "screen_click", args: { x: 1, y: 2 } } } });
    const resp = await io.waitResponse((l) => l.includes('"isError":true'));
    const parsed = JSON.parse(resp);
    const text = String(parsed.result.content[0].text);
    assert.ok(text.includes("ERR_OPENHANDS_TOOLS_OBSERVE"), "操作类拒绝（错误码）");
    assert.ok(text.includes("cu_act"), "注明操作类经 cu_act 小脑执行");
    assert.equal(st.calls.length, 0, "拒绝发生在调用前（白名单拦截——不调 screen-tools）");
    server.close();
  });

  test("plan 56：cu_input_method 返回输入法状态（mock screen_input_method → {input_method, hwnd, window_title}，毫秒级零 OCR）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools(() => ({
      ok: true,
      result: { ok: true, input_method: "en", hwnd: 42, window_title: "test.md - mypi - Visual Studio Code" },
    }));
    const server = makeServer(io, mock, { screenTools: st.caller });
    const text = await callTool(io, 10, "cu_input_method", {});
    const data = JSON.parse(text) as { ok: boolean; input_method: string; hwnd: number; window_title: string };
    assert.equal(data.ok, true);
    assert.equal(data.input_method, "en", "输入法状态透传（en/zh）");
    assert.equal(data.hwnd, 42, "前台窗口 hwnd");
    assert.equal(data.window_title, "test.md - mypi - Visual Studio Code", "前台窗口标题");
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
    await callTool(io, 10, "cu_status", {});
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
    const text = await callTool(io, 10, "cu_act", { tool: "screen_click", args: { x: 1, y: 2 } });
    const data = JSON.parse(text) as { ok: boolean };
    assert.equal(data.ok, true, "执行照常成功（注入失败不影响执行）");
    await sleep(100);
    assert.equal(mock.sessionPromptCalls.length, 0, "无大脑会话文件 → 不注入");
    server.close();
  });

  test("hook：cu_act 结果注入含缓冲中最近归并 thought_block（历史思考保留展示——design 契约 outputSummary = thought 归并 + 工具摘要）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    await callTool(io, 10, "cu_status", {});
    // 历史 thought 碎片（WS 流仍收——归并进缓冲供 cu_get_events/注入展示）
    pushEvent(mock, { kind: "thought_chunk", text: "我应该先看" });
    pushEvent(mock, { kind: "thought_chunk", text: "屏幕内容" });
    pushEvent(mock, { kind: "tool_call_terminal", tool_call_id: "t0", tool_name: "screen_perceive", status: "success", raw_output: "历史" });
    await sleep(50); // flush thought（非 thought 事件触发）
    // 新动作执行 → 结果注入（含最近归并 thought 块）
    await callTool(io, 11, "cu_act", { tool: "screen_perceive", args: {} });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    const content = mock.sessionPromptCalls[0].content;
    assert.ok(content.includes("思考：我应该先看屏幕内容"), "注入消息含最近归并 thought 块");
    assert.ok(content.includes("工具：screen_perceive"), "注入消息含工具摘要");
    server.close();
  });

  test("hook：节流窗口内连续 cu_act → 第二次信号挂 pending 并入最近注入（不丢连续动作完成事件——节流语义只降频）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    // 结果带参数（x 不同 → 摘要可区分）
    const st = makeMockScreenTools((tool, args) => ({ ok: true, result: { cmd: tool, ...args } }));
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    // 动作 1 → 注入（[0]）
    await callTool(io, 10, "cu_act", { tool: "screen_click", args: { x: 100, y: 100 } });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    // 动作 2（<1s 节流窗口内）→ 挂 pending，不单独注入
    await callTool(io, 11, "cu_act", { tool: "screen_click", args: { x: 200, y: 200 } });
    await sleep(50);
    assert.equal(mock.sessionPromptCalls.length, 1, "窗口内动作不单独注入（降频）");
    // 动作 3（>1s 后）→ 新注入（[1]），pending 中动作 2 并入（不丢）
    await sleep(1100);
    await callTool(io, 12, "cu_act", { tool: "screen_click", args: { x: 300, y: 300 } });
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
      await callTool(io, 9 + i, "cu_act", { tool: "screen_perceive", args: {} });
    }
    await sleep(150);
    assert.equal(mock.sessionPromptCalls.length, 3, "第 4 步熔断（注入停在 3 次——连续 3 步摘要无变化）");
    // 熔断标志可见（cu_status.stalled——大脑可观测）
    const stt = JSON.parse(await callTool(io, 20, "cu_status", {})) as { stalled: boolean };
    assert.equal(stt.stalled, true, "cu_status 暴露熔断标志");
    // 大脑下发不同动作 → 干预恢复注入
    await sleep(1100);
    await callTool(io, 21, "cu_act", { tool: "screen_click", args: { x: 1, y: 2 } });
    await waitFor(() => mock.sessionPromptCalls.length === 4);
    assert.ok(mock.sessionPromptCalls[3].content.includes("screen_click"), "不同动作下发 → 熔断恢复注入");
    server.close();
  });

  test("hook：注入后大脑会话 finished → 不调 goalResumeAny（方案 C：普通会话无 goal loop，注入即唤醒）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    mock.brainStatus = "finished"; // 注入后会话 finished（普通会话无 goal loop，无需 resume）
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    await callTool(io, 10, "cu_act", { tool: "screen_perceive", args: {} });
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
    await callTool(io, 10, "cu_act", { tool: "screen_perceive", args: {} });
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    assert.ok(mock.sessionPromptCalls[0].content.includes("小脑第 1 步完成"), "IDLE → 立即注入决策请求");
    assert.ok(!mock.calls.includes("sessionGoalResume"), "IDLE 注入不 resume（方案 C 普通会话无 goal loop）");
    server.close();
  });

  test("hook：注入前查大脑状态——大脑 running（busy）→ 不立即注入，转 IDLE 后延迟注入（Step 13 防打断 kimi）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    mock.brainStatus = "running"; // 大脑 busy（下发后未结束本轮 run()）——busy 注入 = supersede 打断 = kimi 被 cancel
    const st = makeMockScreenTools();
    const server = makeServer(io, mock, { brainSessionId: "brain-1", screenTools: st.caller });
    await callTool(io, 10, "cu_act", { tool: "screen_perceive", args: {} });
    await sleep(150); // 首次检查仍 running（500ms 重试窗口内）→ 不注入
    assert.equal(mock.sessionPromptCalls.length, 0, "busy 不立即注入（sendMessage 延迟——等待大脑转 IDLE）");
    assert.ok(!mock.calls.includes("sessionGoalResume"), "busy 不 resume（方案 C 普通会话无 goal loop）");
    // 大脑转 IDLE（本轮 run() 结束）→ 延迟重试命中 → 注入
    mock.brainStatus = "idle";
    await waitFor(() => mock.sessionPromptCalls.length === 1);
    assert.ok(mock.sessionPromptCalls[0].content.includes("小脑第 1 步完成"), "转 IDLE 后注入决策请求");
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
      await callTool(io, 10, "cu_act", { tool: "screen_perceive", args: {} });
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
  // plan 53：事件加工（Step 1）——thought 碎片归并 + tool_call 摘要
  // -------------------------------------------------------------------------

  test("事件加工：agent_thought 碎片归并成 thought_block（非逐字碎片）+ tool_call 输出摘要化", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    await callTool(io, 10, "cu_status", {});
    // 3 条连续 thought 碎片（间隔 <2s 时间窗 → 归并成一块）
    pushEvent(mock, { kind: "thought_chunk", text: "第一" });
    pushEvent(mock, { kind: "thought_chunk", text: "个思" });
    pushEvent(mock, { kind: "thought_chunk", text: "考块" });
    // 26 窗口原始输出（tool_call 摘要化 → top-N）——同时 flush 前面的 thought 块。
    // 条目带长描述字段（保证 JSON 总长 > TOOL_OUTPUT_SUMMARY_CHARS=800——触发结构提取而非截断）
    const windows = Array.from({ length: 26 }, (_, i) => ({
      title: `窗口${i}`,
      hwnd: i,
      desc: "窗口描述信息".repeat(8), // ~88 字符/条 → 总长 > 2000，远超 800 上限
    }));
    pushEvent(mock, {
      kind: "tool_call_terminal",
      tool_call_id: "t1",
      tool_name: "screen_windows_list",
      status: "success",
      raw_output: JSON.stringify(windows),
    });
    const text = await callTool(io, 11, "cu_get_events", { after: 0 });
    const data = JSON.parse(text) as { events: Array<{ seq: number; type: string; content: string }>; next_seq: number };
    assert.equal(data.events.length, 2, "thought_block + tool_call_summary 两条（碎片不单独进缓冲）");
    const thought = data.events[0];
    assert.equal(thought.type, "thought_block");
    assert.equal(thought.content, "第一个思考块", "碎片归并成完整思考块（3 条拼接）");
    const tool = data.events[1];
    assert.equal(tool.type, "tool_call_summary");
    assert.ok(tool.content.includes("screen_windows_list"), "摘要含工具名");
    assert.ok(tool.content.includes("共 26 项"), "摘要含总数（非原始全量）");
    assert.ok(tool.content.includes("仅展示前 5"), "摘要 top-N（窗口列表只留前 5 候选）");
    server.close();
  });

  // -------------------------------------------------------------------------
  // plan 53：cu_trace 全量回溯（Step 4）——壳事件搜索 + 游标/类型过滤
  // -------------------------------------------------------------------------

  test("cu_trace：类型过滤（tool_call 只留工具调用）+ 游标增量（next_after 跳过已消费）", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    mock.eventsSearchResult = [
      { type: "acp_tool_call", tool_call_id: "t1", title: "screen_perceive", status: "success", raw_output: "小输出", at: "2026-08-14T00:00:00Z" },
      { type: "agent_message_chunk", text: "阶段汇报", at: "2026-08-14T00:00:01Z" },
      { type: "conversation_state_update", value: { execution_status: "finished" }, at: "2026-08-14T00:00:02Z" },
      { type: "acp_tool_call", tool_call_id: "t2", title: "screen_click", status: "success", raw_output: '{"ok":true}', at: "2026-08-14T00:00:03Z" },
    ];
    // Step 15：cu_act 不再建小脑会话——cu_trace 会话预置（镜像 engine.state 恢复）
    const server = makeServer(io, mock, { seedSessionId: "mock-cerebellum" });
    // 类型过滤 tool_call
    const filtered = JSON.parse(await callTool(io, 11, "cu_trace", { type: "tool_call" })) as {
      events: Array<{ seq: number; type: string; content: string }>;
      next_after: number;
    };
    assert.equal(filtered.events.length, 2, "tool_call 过滤只留 2 条工具调用");
    assert.ok(filtered.events.every((e) => e.type === "tool_call_summary"));
    assert.equal(filtered.events[0].seq, 1);
    assert.equal(filtered.events[1].seq, 4, "被过滤条目占位（seq 连续分配，增量衔接不重复）");
    assert.equal(filtered.next_after, 4);
    // 游标增量：after=1 → 跳过已消费，返回剩余匹配
    const inc = JSON.parse(await callTool(io, 12, "cu_trace", { after: 1, type: "all" })) as {
      events: Array<{ seq: number; type: string }>;
      next_after: number;
    };
    assert.equal(inc.events.length, 3, "after=1 跳过第 1 条，返回 3 条");
    assert.equal(inc.events[0].seq, 2);
    assert.equal(inc.next_after, 4);
    // after=next_after → 无新事件
    const done = JSON.parse(await callTool(io, 13, "cu_trace", { after: 4 })) as { events: unknown[]; next_after: number };
    assert.equal(done.events.length, 0);
    assert.equal(done.next_after, 4);
    server.close();
  });

  test("cu_trace：无小脑会话（未预置会话）→ 报错", async () => {
    const io = new PairIO();
    const mock = makeMockTransport();
    const server = makeServer(io, mock);
    io.send({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "cu_trace", arguments: {} } });
    const resp = await io.waitResponse((l) => l.includes('"isError":true'));
    const parsed = JSON.parse(resp);
    assert.ok(String(parsed.result.content[0].text).includes("无小脑会话"), "无会话报错（Step 15：cu_act 不再建会话——无历史事件可回溯）");
    server.close();
  });

  test("cu_trace：多页翻页合并（next_page_id 透传——历史事件可达，审查违规 2 修复）", async () => {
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
    const full = JSON.parse(await callTool(io, 11, "cu_trace", { type: "all" })) as {
      events: Array<{ seq: number; type: string; content: string }>;
      next_after: number;
    };
    assert.equal(full.events.length, 4, "两页合并（4 条全量可达）");
    assert.equal(full.events[0].seq, 1);
    assert.equal(full.events[3].seq, 4, "跨页位置连续（合并列表 1-based）");
    assert.equal(full.next_after, 4);
    // 游标增量：after=2 → 跳过前 2 条（跨页衔接不重复）
    const inc = JSON.parse(await callTool(io, 12, "cu_trace", { after: 2 })) as { events: Array<{ seq: number }>; next_after: number };
    assert.equal(inc.events.length, 2, "after=2 跳过已消费，返回剩余 2 条");
    assert.equal(inc.events[0].seq, 3);
    assert.equal(inc.next_after, 4);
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

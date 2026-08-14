// =============================================================================
// 测试：OpenHandsTransport（agent-server REST/WS client）
// 覆盖（plan 闭环验证目标）：
//   1 ITransport 方法 → agent-server 端点映射（URL/方法/请求体，design §3.5.3）
//   2 WS 事件解析（5 类事件 → TransportEvent，design §3.5.4）
//   3 可插拔：OpenHandsClient 换 OpenHandsTransport 后命令层零改动
// 不依赖真实 agent-server（mock fetch/WebSocket 注入）。
// =============================================================================

import { strict as assert } from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { OpenHandsClient } from "./commands.ts";
import { OpenHandsTransport, WS_RECONNECT, wsReconnectDelayMs } from "./transport-openhands.ts";
import { Status } from "./types.ts";

/** mock fetch 响应（对齐 Response 接口的最小实现） */
class MockResponse {
  constructor(
    private readonly body: unknown,
    private readonly statusCode: number = 200,
  ) {}
  get ok(): boolean {
    return this.statusCode < 400;
  }
  get status(): number {
    return this.statusCode;
  }
  async json(): Promise<unknown> {
    return this.body;
  }
  async text(): Promise<string> {
    return typeof this.body === "string" ? this.body : JSON.stringify(this.body);
  }
}

/** mock WebSocket（记录实例/发送，可触发 onmessage 模拟服务端推送） */
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.onclose?.();
  }
  /** 测试辅助：模拟服务端推送一条消息 */
  emit(raw: unknown): void {
    this.onmessage?.({ data: JSON.stringify(raw) });
  }
  /** 测试辅助：触发 open */
  open(): void {
    this.onopen?.();
  }
}

export async function run() {
  let passed = 0;
  let failed = 0;
  const tests: Promise<void>[] = [];
  const test = (name: string, fn: () => void | Promise<void>) => {
    tests.push(
      Promise.resolve().then(fn).then(
        () => {
          passed++;
        },
        (e) => {
          console.error(`  ❌ ${name}: ${(e as Error).message}`);
          failed++;
        },
      ),
    );
  };

  console.log("\n📦 openhands-client/transport-openhands");

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** 轮询等待条件成立（重连是 setTimeout 异步——断言需等待） */
  async function waitFor(pred: () => boolean, timeoutMs = 2000): Promise<void> {
    const t0 = Date.now();
    while (!pred()) {
      if (Date.now() - t0 > timeoutMs) throw new Error("waitFor 超时（条件未成立）");
      await sleep(10);
    }
  }

  /** 构造带 mock fetch 的 transport（每测试独立 WS 实例数组，防并行测试污染） */
  const makeTransport = (routes: Record<string, unknown>, options: { apiKey?: string } = {}) => {
    const wsInstances: MockWebSocket[] = [];
    class LocalMockWebSocket extends MockWebSocket {
      constructor(url: string) {
        super(url);
        wsInstances.push(this);
      }
    }
    const fetchImpl = async (input: string | URL, init?: { method?: string; body?: string }) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      // 简单路由：path → 响应体（POST 用 URL 匹配）
      for (const [pattern, body] of Object.entries(routes)) {
        if (url.includes(pattern)) {
          return new MockResponse(body);
        }
      }
      return new MockResponse({ error: `no route for ${method} ${url}` }, 404);
    };
    const transport = new OpenHandsTransport({
      baseUrl: "http://127.0.0.1:8000",
      workspacePath: "D:/work",
      acpCommand: ["kimi", "acp"],
      ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
    });
    return { transport, wsInstances };
  };

  // ---------------------------------------------------------------------------
  // 1. ITransport 方法映射（design §3.5.3）
  // ---------------------------------------------------------------------------

  test("sessionNew → POST /api/conversations（agent_settings acp + LocalWorkspace + NeverConfirm）", async () => {
    const { transport } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    const session = await transport.sessionNew({});
    assert.equal(session.sessionId, "conv-1");
    const call = transport.calls.find((c) => c.method === "POST" && c.path === "/api/conversations");
    assert.ok(call, "有 POST /api/conversations 调用");
    const body = call!.body as Record<string, unknown>;
    const agentSettings = body.agent_settings as Record<string, unknown>;
    assert.equal(agentSettings.agent_kind, "acp", "agent_kind = acp");
    assert.equal(agentSettings.acp_server, "custom", "ACPServerKind 无 kimi → custom");
    assert.deepEqual(agentSettings.acp_command, ["kimi", "acp"], "acp_command 传 kimi acp");
    assert.deepEqual(
      body.workspace,
      { kind: "LocalWorkspace", working_dir: "D:/work" },
      "workspace 是 LocalWorkspace 判别联合（kind + working_dir）",
    );
    assert.deepEqual(body.confirmation_policy, { kind: "NeverConfirm" }, "粗粒度授权 → NeverConfirm");
    assert.ok(!("max_iterations" in body), "不传 maxIterations → 请求体无 max_iterations（默认壳 500）");
  });

  test("sessionNew 透传 maxIterations → 请求体顶层 max_iterations（小脑 max_iterations=1 一步一停，Step 11）", async () => {
    const { transport } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    const session = await transport.sessionNew({ maxIterations: 1 });
    assert.equal(session.sessionId, "conv-1");
    const call = transport.calls.find((c) => c.method === "POST" && c.path === "/api/conversations");
    assert.ok(call, "有 POST /api/conversations 调用");
    const body = call!.body as Record<string, unknown>;
    assert.equal(body.max_iterations, 1, "max_iterations 是顶层字段（StartConversationRequest 顶层，非 agent_settings 内）");
  });

  test("sessionNew 透传 mcpConfig 到 agent_settings（brain-link 挂载，D8）", async () => {
    const wsInstances: MockWebSocket[] = [];
    class LocalMockWebSocket extends MockWebSocket {
      constructor(url: string) {
        super(url);
        wsInstances.push(this);
      }
    }
    const fetchImpl = async (input: string | URL, init?: { method?: string; body?: string }) => {
      const url = String(input);
      if (url.includes("/api/conversations")) {
        return new MockResponse({ id: "brain-1" });
      }
      return new MockResponse({ error: `no route ${url}` }, 404);
    };
    const transport = new OpenHandsTransport({
      baseUrl: "http://127.0.0.1:8000",
      workspacePath: "D:/brain-work",
      acpCommand: ["kimi", "acp"],
      mcpConfig: {
        "brain-link": { command: "node", args: ["brain-link.js"], env: { OH_BASE_URL: "http://127.0.0.1:8000" } },
      },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      WebSocketImpl: LocalMockWebSocket as unknown as typeof WebSocket,
    });
    const session = await transport.sessionNew({});
    assert.equal(session.sessionId, "brain-1");
    const call = transport.calls.find((c) => c.method === "POST" && c.path === "/api/conversations");
    const body = call!.body as { agent_settings: Record<string, unknown> };
    const mcpConfig = body.agent_settings.mcp_config as Record<string, unknown>;
    assert.ok(mcpConfig, "mcp_config 进 agent_settings");
    assert.ok((mcpConfig["brain-link"] as Record<string, unknown>).command === "node", "brain-link 挂载");
  });

  test("sessionPrompt → POST /{id}/events（SendMessageRequest{role,content,run}）", async () => {
    const { transport } = makeTransport({ "/events": { success: true } });
    await transport.sessionPrompt({ sessionId: "conv-1", content: "workflow:workflow.md" });
    const call = transport.calls.find((c) => c.path === "/api/conversations/conv-1/events");
    assert.ok(call, "有 POST /{id}/events 调用");
    const body = call!.body as { role: string; content?: { type: string; text: string }[]; run: boolean };
    assert.equal(body.role, "user", "role = user");
    assert.equal(body.content?.[0]?.text, "workflow:workflow.md");
    assert.equal(body.run, true, "run=true 一次完成发消息+触发 loop");
  });

  test("sessionCancel → POST /{id}/interrupt", async () => {
    const { transport } = makeTransport({ "/interrupt": { ok: true } });
    await transport.sessionCancel({ sessionId: "conv-1" });
    assert.ok(transport.calls.some((c) => c.path === "/api/conversations/conv-1/interrupt"));
  });

  test("sessionResume → POST /{id}/run（resume 语义）", async () => {
    const { transport } = makeTransport({ "/run": { ok: true } });
    await transport.sessionResume({ sessionId: "conv-1" });
    assert.ok(transport.calls.some((c) => c.path === "/api/conversations/conv-1/run"));
  });

  test("sessionList → GET /api/conversations/search（分页 items）", async () => {
    const { transport } = makeTransport({ "/search": { items: [{ id: "conv-1" }, { id: "conv-2" }] } });
    const list = await transport.sessionList();
    assert.ok(
      transport.calls.some((c) => c.method === "GET" && c.path === "/api/conversations/search"),
      "走 search 分页端点",
    );
    assert.deepEqual(list.map((s) => s.sessionId), ["conv-1", "conv-2"]);
  });

  test("sessionEventsSearch → GET /{id}/events/search（观测面板历史加载）", async () => {
    const { transport } = makeTransport({
      "/events/search": {
        items: [
          { kind: "ConversationStateUpdateEvent", key: "execution_status", value: { execution_status: "running" } },
          { kind: "ACPToolCallEvent", tool_call_id: "tc-1", title: "screen-capture", status: "success" },
        ],
        next_page_id: null,
      },
    });
    const items = await transport.sessionEventsSearch({ sessionId: "conv-1", limit: 100 });
    assert.ok(
      transport.calls.some((c) => c.method === "GET" && c.path === "/api/conversations/conv-1/events/search?limit=100"),
      "走 events/search 端点（limit 透传）",
    );
    assert.equal(items.length, 2, "返回 items 数组");
  });

  test("approvePermission → POST /{id}/events/respond_to_confirmation（accept/reject，sessionId 显式传）", async () => {
    const { transport } = makeTransport({
      "/api/conversations": { id: "conv-1" },
      "/respond_to_confirmation": { success: true },
    });
    await transport.sessionNew({});
    await transport.approvePermission({ sessionId: "conv-1", toolCallId: "tc-1", decision: "reject" });
    const call = transport.calls.find((c) => c.path === "/api/conversations/conv-1/events/respond_to_confirmation");
    assert.ok(call, "有 respond_to_confirmation 调用");
    assert.equal((call!.body as { accept: boolean }).accept, false, "reject → accept=false");
  });

  test("close → 只关连接不 DELETE 会话（App 级无状态，2026-08-08 scope 修正）", async () => {
    const { transport } = makeTransport({
      "/api/conversations": { id: "conv-1" },
    });
    await transport.sessionNew({});
    await transport.close();
    assert.ok(
      !transport.calls.some((c) => c.method === "DELETE" && c.path === "/api/conversations/conv-1"),
      "close 不删会话（会话删除由 sessionCancel 负责）",
    );
  });

  // ---------------------------------------------------------------------------
  // 2. WS 事件解析（design §3.5.4）
  // ---------------------------------------------------------------------------

  test("WS：sessionNew 后连接 /sockets/events/{id}", async () => {
    const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    await transport.sessionNew({});
    assert.equal(wsInstances.length, 1, "建立 1 个 WS 连接");
    assert.ok(
      wsInstances[0]!.url.includes("/sockets/events/conv-1"),
      "WS 路径含会话 id",
    );
  });

  test("WS：复用场景事件流连接（同会话不重连，换会话重连）", async () => {
    // plan 53 复测根因回归：会话复用（state 有 session_id → 走 sessionPrompt 不调 sessionNew）
    // 时 WS 事件流必须已连接——消费方（brain-link hook 检测）靠它收小脑 screen_* 完成事件。
    const { transport, wsInstances } = makeTransport({
      "/events": { success: true }, // 顺序在前：sessionPrompt → POST /{id}/events
      "/api/conversations": { id: "conv-1" }, // sessionNew
    });
    await transport.sessionNew({});
    assert.equal(wsInstances.length, 1, "sessionNew 建立 1 个 WS（conv-1）");
    // 同会话复用 → 不重连
    await transport.sessionPrompt({ sessionId: "conv-1", content: "continue" });
    assert.equal(wsInstances.length, 1, "复用同会话不重连（幂等）");
    // 换会话复用 → 重连到新会话事件流
    await transport.sessionPrompt({ sessionId: "conv-2", content: "continue" });
    assert.equal(wsInstances.length, 2, "换会话建立第 2 个 WS");
    assert.ok(
      wsInstances[1]!.url.includes("/sockets/events/conv-2"),
      "新 WS 路径含 conv-2",
    );
  });

  test("WS：复用会话后能收到事件（事件流真实连通）", async () => {
    const { transport, wsInstances } = makeTransport({
      "/events": { success: true },
      "/api/conversations": { id: "conv-1" },
    });
    await transport.sessionNew({});
    await transport.sessionPrompt({ sessionId: "conv-1", content: "continue" });
    const received: unknown[] = [];
    transport.onEvent((e) => received.push(e));
    wsInstances[0]!.emit({
      type: "ACPToolCallEvent",
      tool_call_id: "tc-1",
      title: "screen_perceive",
      status: "success",
    });
    assert.equal(received.length, 1, "复用会话后收到工具完成事件");
    const ev = received[0] as { kind: string; tool_call_id: string; tool_name: string };
    assert.equal(ev.kind, "tool_call_terminal");
    assert.equal(ev.tool_call_id, "tc-1");
    assert.equal(ev.tool_name, "screen_perceive", "工具名从 title 解析");
  });

  test("WS：ACPToolCallEvent → tool_call_terminal（终态，工具名在 title）", async () => {
    const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    await transport.sessionNew({});
    const received: unknown[] = [];
    transport.onEvent((e) => received.push(e));
    wsInstances[0]!.emit({
      type: "ACPToolCallEvent",
      tool_call_id: "tc-1",
      title: "screen_perceive",
      status: "success",
      raw_output: "digest",
    });
    assert.equal(received.length, 1);
    const ev = received[0] as { kind: string; tool_call_id: string; tool_name: string };
    assert.equal(ev.kind, "tool_call_terminal");
    assert.equal(ev.tool_call_id, "tc-1");
    // 源码取证：OpenHands ACPToolCallEvent 工具名在 title 字段（acp_agent.py _emit_tool_call_event）
    assert.equal(ev.tool_name, "screen_perceive", "工具名从 title 解析");
  });

  test("WS：agent_message_chunk / usage / state_update / request_permission 解析", async () => {
    const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    await transport.sessionNew({});
    const received: unknown[] = [];
    transport.onEvent((e) => received.push(e));
    const ws = wsInstances[0]!;
    ws.emit({ type: "agent_message_chunk", text: '{"type":"escalate"}' });
    ws.emit({ type: "UsageEvent", input_tokens: 10, output_tokens: 20 });
    ws.emit({ type: "ConversationStateUpdateEvent", status: "running" });
    ws.emit({ type: "request_permission", tool_call_id: "tc-9", tool_name: "read" });
    assert.deepEqual(
      received.map((e) => (e as { kind: string }).kind),
      ["agent_message_chunk", "usage", "state_update", "request_permission"],
    );
    // plan 20 🔴-1：事件带来源会话 id 标签（消费方过滤非被管会话）
    assert.ok(
      received.every((e) => (e as { sessionId?: string }).sessionId === "conv-1"),
      "WS 事件带来源会话 id",
    );
  });

  test("WS：ConversationStateUpdateEvent 真实字段（key+value，execution_status 在 value）", async () => {
    const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    await transport.sessionNew({});
    const received: unknown[] = [];
    transport.onEvent((e) => received.push(e));
    wsInstances[0]!.emit({
      type: "ConversationStateUpdateEvent",
      key: "full_state",
      value: { execution_status: "running", session_id: "x" },
    });
    const ev = received[0] as { kind: string; status: string };
    assert.equal(ev.kind, "state_update");
    assert.equal(ev.status, "running", "execution_status 从 value 取");
  });

  test("WS：MessageEvent（OpenHands 原生）→ agent_message_chunk（kimi 回复载体）", async () => {
    const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    await transport.sessionNew({});
    const received: unknown[] = [];
    transport.onEvent((e) => received.push(e));
    wsInstances[0]!.emit({
      type: "message",
      llm_message: { content: [{ type: "text", text: "OK" }] },
    });
    wsInstances[0]!.emit({ type: "message", llm_message: { content: [{ type: "text", text: "" }] } });
    assert.equal(received.length, 1, "空文本 MessageEvent 不投影");
    const ev = received[0] as { kind: string; text: string };
    assert.equal(ev.kind, "agent_message_chunk");
    assert.equal(ev.text, "OK");
  });

  test("WS：StreamingDeltaEvent → thought_chunk（reasoning_content 投影，AgentThoughtChunk 透传链）", async () => {
    const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    await transport.sessionNew({});
    const received: unknown[] = [];
    transport.onEvent((e) => received.push(e));
    // 真实壳 wire 形态（sockets.py _send_event：model_dump exclude_none）：
    //   事件带 computed_field kind（类名），无 type 字段；空字段缺席（不显式发 null）
    wsInstances[0]!.emit({ kind: "StreamingDeltaEvent", content: null, reasoning_content: "用户" });
    // 仅回复增量（reasoning_content 缺席，exclude_none）→ 不投影
    wsInstances[0]!.emit({ kind: "StreamingDeltaEvent", content: "2" });
    // 空串思考 → 不投影
    wsInstances[0]!.emit({ kind: "StreamingDeltaEvent", content: null, reasoning_content: "" });
    // 同帧双通道（content + reasoning 同发）→ 只投影 reasoning，content 丢弃（增量最终经 MessageEvent 聚合）
    wsInstances[0]!.emit({ kind: "StreamingDeltaEvent", content: "x", reasoning_content: "y" });
    assert.equal(received.length, 2, "reasoning 非空才投影（共 2 条：用户 / y）");
    assert.equal((received[0] as { kind: string }).kind, "thought_chunk");
    assert.deepEqual(
      received.map((e) => (e as { text: string }).text),
      ["用户", "y"],
      "同帧双通道只投影 reasoning，content 丢弃",
    );
  });

  test("WS：observation 投影 + 未知事件忽略（action 不投影）", async () => {
    const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } });
    await transport.sessionNew({});
    const received: unknown[] = [];
    transport.onEvent((e) => received.push(e));
    // action 不投影
    wsInstances[0]!.emit({ type: "action", action: "run" });
    // observation（finish 工具结论载体，坑 44 补投影）→ {kind:"observation", tool_name, text}
    wsInstances[0]!.emit({
      type: "observation",
      tool_name: "finish",
      observation: { content: [{ type: "text", text: '{"status":"done","result":"存在报错","errHits":["Parse error on line 8:"]}' }] },
    });
    assert.equal(received.length, 1, "仅 observation 投影 1 条");
    const ev = received[0] as { kind: string; tool_name: string; text: string };
    assert.equal(ev.kind, "observation", "kind=observation");
    assert.equal(ev.tool_name, "finish", "tool_name=finish");
    assert.ok(ev.text.includes("errHits"), `文本含结论 JSON（实际 ${ev.text.slice(0, 60)}）`);
  });

  // ---------------------------------------------------------------------------
  // 2.5 WS 断线自动重连（pit89 根治：连接常驻 + 异常断自动重拨）+ sessionGet（壳实时状态权威源）
  // ---------------------------------------------------------------------------

  test("WS：异常断 → 自动重连（退避后新建连接 + auth 重发 + 事件恢复）", async () => {
    // pit89 坑 A：onclose 只清引用 → 事件流永久沉默 → 本地镜像滞后 → 状态判断失真；异常断必须自动重拨（电话类比）
    const oldBase = WS_RECONNECT.baseDelayMs;
    const oldMax = WS_RECONNECT.maxDelayMs;
    WS_RECONNECT.baseDelayMs = 20; // 测试注入短延迟（防真实 1s 起步退避拖慢用例）
    WS_RECONNECT.maxDelayMs = 200;
    try {
      const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } }, { apiKey: "k-1" });
      await transport.sessionNew({}); // 建会话 → WS 拨通
      const received: unknown[] = [];
      transport.onEvent((e) => received.push(e));
      const ws0 = wsInstances[0]!;
      ws0.open(); // onopen → auth 重发（首连）
      assert.ok(ws0.sent.some((s) => s.includes("auth")), "首连 onopen 发 auth");
      assert.equal(wsInstances.length, 1, "初始 1 个 WS 连接");
      // 异常断（非主动关）→ onclose → scheduleReconnect（退避后延迟重连）
      ws0.onclose?.();
      await waitFor(() => wsInstances.length >= 2, 1000); // 退避后新建连接
      const ws1 = wsInstances[1]!;
      assert.ok(ws1.url.includes("/sockets/events/conv-1"), "重连到同一会话事件流");
      ws1.open();
      assert.ok(ws1.sent.some((s) => s.includes("auth")), "重连 onopen 重发 auth");
      // 事件恢复：新连接推送事件 → 消费方收到
      ws1.emit({ type: "ACPToolCallEvent", tool_call_id: "tc-2", title: "screen_perceive", status: "success" });
      await waitFor(() => received.length === 1);
      assert.equal((received[0] as { kind: string }).kind, "tool_call_terminal", "重连后事件流恢复");
    } finally {
      WS_RECONNECT.baseDelayMs = oldBase;
      WS_RECONNECT.maxDelayMs = oldMax;
    }
  });

  test("WS：重连后再断 → 仍自动重连（attempts 递增，不因首次重连成功而停）", async () => {
    const oldBase = WS_RECONNECT.baseDelayMs;
    const oldMax = WS_RECONNECT.maxDelayMs;
    WS_RECONNECT.baseDelayMs = 20;
    WS_RECONNECT.maxDelayMs = 200;
    try {
      const { transport, wsInstances } = makeTransport({ "/api/conversations": { id: "conv-1" } });
      await transport.sessionNew({});
      wsInstances[0]!.onclose?.(); // 异常断 1
      await waitFor(() => wsInstances.length >= 2);
      wsInstances[1]!.onclose?.(); // 重连后又断（attempts 递增 → 下次退避翻倍）
      await waitFor(() => wsInstances.length >= 3);
      assert.ok(wsInstances[2]!.url.includes("/sockets/events/conv-1"), "再次自动重连同一会话");
      assert.equal(wsInstances.length, 3, "断 2 次 → 重连 2 次（自愈持续）");
    } finally {
      WS_RECONNECT.baseDelayMs = oldBase;
      WS_RECONNECT.maxDelayMs = oldMax;
    }
  });

  test("WS：主动 close（换会话 / transport.close）→ 不触发重连（closingWs 防误重连）", async () => {
    const { transport, wsInstances } = makeTransport({ "/events": { ok: true }, "/api/conversations": { id: "conv-1" } });
    await transport.sessionNew({});
    assert.equal(wsInstances.length, 1);
    // 换会话（sessionPrompt 新会话）→ connectEventsWs 主动关旧 WS → 旧会话不重连
    await transport.sessionPrompt({ sessionId: "conv-2", content: "x" });
    assert.equal(wsInstances.length, 2, "主动换会话建新 WS（旧 WS 被主动 close）");
    assert.ok(wsInstances[1]!.url.includes("/sockets/events/conv-2"), "新 WS 归属 conv-2");
    await sleep(80); // 给重连定时器留时间（应无触发——closingWs 主动关）
    assert.equal(wsInstances.length, 2, "主动关不触发重连（closingWs=true）");
    // transport.close() → 主动关 → 无重连
    await transport.close();
    await sleep(80);
    assert.equal(wsInstances.length, 2, "close() 主动关不重连");
  });

  test("WS：重连退避上限（多次断 → 延迟 ≤30s——纯函数断言退避序列与封顶）", () => {
    const oldBase = WS_RECONNECT.baseDelayMs;
    const oldMax = WS_RECONNECT.maxDelayMs;
    WS_RECONNECT.baseDelayMs = 1000;
    WS_RECONNECT.maxDelayMs = 30000;
    try {
      assert.equal(wsReconnectDelayMs(0), 1000, "首次 1s");
      assert.equal(wsReconnectDelayMs(1), 2000, "第 2 次 2s");
      assert.equal(wsReconnectDelayMs(2), 4000);
      assert.equal(wsReconnectDelayMs(4), 16000);
      assert.equal(wsReconnectDelayMs(5), 30000, "2^5=32s 封顶 30s");
      assert.equal(wsReconnectDelayMs(10), 30000, "持续封顶 30s（不无限拉长）");
    } finally {
      WS_RECONNECT.baseDelayMs = oldBase;
      WS_RECONNECT.maxDelayMs = oldMax;
    }
  });

  test("sessionGet → GET /api/conversations/{id}（壳实时状态投影——状态判断权威源）", async () => {
    const { transport } = makeTransport({
      "/api/conversations/conv-1": { execution_status: "finished", session_id: "conv-1", title: "小脑会话" },
    });
    const st = await transport.sessionGet({ sessionId: "conv-1" });
    assert.ok(
      transport.calls.some((c) => c.method === "GET" && c.path === "/api/conversations/conv-1"),
      "走 GET /api/conversations/{id} 端点",
    );
    assert.equal(st.execution_status, "finished", "壳权威 execution_status 投影");
    assert.equal(st.session_id, "conv-1", "session_id 投影");
  });

  // ---------------------------------------------------------------------------
  // 3. 可插拔：OpenHandsClient + OpenHandsTransport 命令层零改动
  // ---------------------------------------------------------------------------

  test("集成：OpenHandsClient 换 OpenHandsTransport 后 run 全链路", async () => {
    const { transport, wsInstances } = makeTransport({
      "/events": { success: true }, // 顺序在前：sessionPrompt → POST /{id}/events
      "/api/conversations": { id: "conv-1" }, // sessionNew
    });
    const client = new OpenHandsClient({
      dir: mkdtempSync(join(tmpdir(), "openhands-transport-")),
      transport,
      workflowRef: "workflow.md",
    });
    const st = await client.run({ workflowRef: "workflow.md" });
    assert.equal(st.execution_status, Status.RUNNING);
    assert.equal(st.session_id, "conv-1", "session_id 来自 agent-server");
    assert.ok(transport.calls.some((c) => c.path === "/api/conversations"), "走 agent-server 创建");
    const events: string[] = [];
    client.onEngine((e) => events.push(e.type));
    // 模拟 WS 推送工具事件（transport 创建的 WS 在 wsInstances 里）
    const ws = wsInstances.find((w) => w.url.includes("/sockets/events/conv-1"));
    assert.ok(ws, "有 conv-1 的 WS 连接");
    ws!.emit({
      type: "ACPToolCallEvent",
      tool_call_id: "tc-1",
      title: "screen_perceive",
      status: "success",
    });
    assert.ok(events.includes("engine.tool_call"), "工具事件投影 engine.tool_call");
    // plan 19：大脑思考增量透传（StreamingDeltaEvent → thought_chunk → engine.agent_thought）
    ws!.emit({ kind: "StreamingDeltaEvent", content: null, reasoning_content: "思考片段" });
    assert.ok(events.includes("engine.agent_thought"), "思考增量投影 engine.agent_thought");
  });

  // ---------------------------------------------------------------------------

  await Promise.all(tests);
  console.log(`  transport-openhands: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

// =============================================================================
// openhand_service/transport-openhands.ts — OpenHandsTransport
// openhands-client 模块内的 ITransport 实现（design §3.5 D-T-1~6）：
//   = openhands-acp-agent-server 的 REST/WS client（发起 HTTP 请求 + 订阅 WS 事件流）
// 接口边界（§1.3）：openhands-client 对外只消费 agent-server REST/WS 方法，
//   ACP / ACPAgent 是壳内部实现不外露——本文件不发起任何 ACP 调用。
// 端点取证（openhands-agent-server 源码，实查）：
//   - sessionNew    → POST /api/conversations（conversation_router.start_conversation）
//   - sessionPrompt → POST /api/conversations/{id}/events（event_router.send_message，SendMessageRequest{role,content,run}）
//   - sessionResume → POST /api/conversations/{id}/run（conversation_router.run_conversation，空 body）
//   - sessionCancel → POST /api/conversations/{id}/interrupt（conversation_router.interrupt_conversation）
//   - sessionList   → GET /api/conversations/search（conversation_router.search_conversations，分页）
//   - sessionListFull → GET /api/conversations/search（同上，投影 execution_status/title/created_at/updated_at）
//   - sessionGet    → GET /api/conversations/{id}（会话详情，投影 execution_status/session_id——壳实时状态，
//     状态判断权威源（pit89：WS 断 → 本地镜像滞后 → 消费方查壳实时判状态））
//   - sessionGoalStart → POST /api/conversations/{id}/goal（conversation_router.start_goal_in_conversation，
//     StartGoalRequest{objective, max_iterations}——后台自治 goal 循环，取证）
//   - sessionGoalStop → POST /api/conversations/{id}/goal/stop（只停 loop 不删会话，可 resume）
//   - sessionGoalResume → POST /api/conversations/{id}/goal/resume（续跑被 stop 的 loop）
//   - sessionFinalResponse → GET /api/conversations/{id}/agent_final_response
//     （get_conversation_agent_final_response → AgentResponseResult{response}，最后 finish/文本消息）
//   - approve       → POST /api/conversations/{id}/events/respond_to_confirmation（event_router.respond_to_confirmation）
//   - close         → DELETE /api/conversations/{id} + 关 WS
//   - WS            → /sockets/events/{id}（sockets.py，首消息 auth {"type":"auth","session_api_key":...}）
// 技术：Node v24 全局 fetch + WebSocket（零新依赖）。
// =============================================================================

import type { AgentFinalResponse, ConversationSummary, ITransport, SessionInfo, TransportEvent } from "./types.ts";

export interface OpenHandsTransportOptions {
  /** agent-server 基础 URL（如 http://127.0.0.1:8000） */
  baseUrl: string;
  /** 工作目录（StartConversationRequest.workspace.path） */
  workspacePath: string;
  /** 被管 agent 的 ACP server 启动命令（D-T-2：OpenHands ACPAgent spawn，如 ["kimi", "acp"]） */
  acpCommand: string[];
  /** screen 工具服务 MCP 配置（D-T-3：经 agent_settings.mcp_config 传 kimi）——结构按 settings/model.py 取证，待确认 */
  mcpConfig?: Record<string, unknown>;
  /** session API key（WS 首消息 auth；本地 agent-server 可能不需要） */
  apiKey?: string;
  /** 测试注入：fetch（默认全局） */
  fetchImpl?: typeof fetch;
  /** 测试注入：WebSocket（默认全局） */
  WebSocketImpl?: typeof WebSocket;
}

/** 调用记录（测试断言用，对齐 InMemoryTransport.calls） */
export interface OpenHandsCall {
  method: string;
  path: string;
  body?: unknown;
}

/** WS 断线重连退避参数（导出供测试覆写——生产 1s 起步指数退避 ≤30s，防测试用真实延迟拖慢） */
export const WS_RECONNECT = {
  /** 退避起步延迟（首次断线后等待时间） */
  baseDelayMs: 1_000,
  /** 退避上限（多次断线后延迟封顶，不再无限拉长） */
  maxDelayMs: 30_000,
};

/** 重连延迟计算：base × 2^attempts，封顶 max（纯函数导出——测试直接断言退避序列与上限） */
export const wsReconnectDelayMs = (attempts: number): number =>
  Math.min(WS_RECONNECT.baseDelayMs * 2 ** attempts, WS_RECONNECT.maxDelayMs);

export class OpenHandsTransport implements ITransport {
  readonly kind = "openhands-acp-agent-server";
  readonly calls: OpenHandsCall[] = [];

  private readonly baseUrl: string;
  private readonly workspacePath: string;
  private readonly acpCommand: string[];
  private readonly mcpConfig: Record<string, unknown> | undefined;
  private readonly apiKey: string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly WebSocketImpl: typeof WebSocket;

  private handlers: Array<(event: TransportEvent) => void> = [];
  private ws: WebSocket | null = null;
  /** WS 当前连接的会话 id（复用检测：同一会话不重连，换会话才重连——transport App 级复用安全） */
  private wsSessionId: string | null = null;
  /** 主动关闭标志（换会话/close() 前置 true——旧 WS 的 onclose 见主动标志不触发重连；onopen 新连接建立复位） */
  private closingWs = false;
  /** 断线重连指数退避计数（0 起——延迟 = base × 2^attempts ≤ max；重连成功/失败后递增） */
  private reconnectAttempts = 0;
  /** 挂起重连定时器（清理防重复调度：close()/手动新连接取消） */
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: OpenHandsTransportOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.workspacePath = options.workspacePath;
    this.acpCommand = options.acpCommand;
    this.mcpConfig = options.mcpConfig;
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.WebSocketImpl = options.WebSocketImpl ?? WebSocket;
  }

  // -------------------------------------------------------------------------
  // ITransport 方法（design §3.5.3 映射）
  // -------------------------------------------------------------------------

  /** sessionNew → POST /api/conversations（创建会话，agent = ACPAgent + mcpServers + 小脑配置） */
  async sessionNew(opts: {
    cwd?: string;
    mcpServers?: Record<string, unknown>;
    agent?: { model?: string; sessionMode?: string };
    maxIterations?: number;
  }): Promise<SessionInfo> {
    // 取证：StartConversationRequest（conversation/request.py）——workspace 是 LocalWorkspace
    // 判别联合（kind="LocalWorkspace"，字段 working_dir）；agent_settings 用 agent_kind="acp"
    // 判别 + acp_server="custom"（ACPServerKind 无 kimi，须显式 acp_command）；
    // confirmation_policy 默认 NeverConfirm()，显式传判别联合对象。
    // 小脑配置（卡点 2.5a/b 拍板）：acp_model = 快模型；acp_session_mode 默认不传（kimi 默认，
    // 主 agent 会话保持 yolo）。plan 35 终局：被管会话（大脑/小脑）显式传 sessionMode="default"
    // → kimi 走审批流产 ask → approval-gate 壳回调门控 Bash（per-run 注入，不依赖全局 config）。
    const body = {
      workspace: {
        kind: "LocalWorkspace",
        working_dir: opts.cwd ?? this.workspacePath,
      },
      agent_settings: {
        agent_kind: "acp",
        acp_server: "custom",
        acp_command: this.acpCommand,
        ...(opts.agent?.model !== undefined ? { acp_model: opts.agent.model } : {}),
        ...(opts.agent?.sessionMode !== undefined ? { acp_session_mode: opts.agent.sessionMode } : {}),
        ...(this.mcpConfig !== undefined
          ? { mcp_config: this.mcpConfig }
          : opts.mcpServers !== undefined
            ? { mcp_config: opts.mcpServers }
            : {}),
      },
      confirmation_policy: { kind: "NeverConfirm" }, // computer-use 粗粒度授权（§9.1 注记）：workflow 评审已授权，无需逐次确认
      stuck_detection: true,
      // 小脑 max_iterations=1 一步一停（Step 11）——壳层限制单次 run 步数（StartConversationRequest.max_iterations，
      // 顶层字段，非 agent_settings 内）；创建时固定，会话复用后不可改
      ...(opts.maxIterations !== undefined ? { max_iterations: opts.maxIterations } : {}),
    };
    const data = (await this.request("POST", "/api/conversations", body)) as Record<string, unknown>;
    const id = data?.id ?? data?.conversation_id;
    if (id === undefined || id === null) {
      throw this.transportError("sessionNew: 响应无会话 id");
    }
    const sessionId = String(id);
    this.connectEventsWs(sessionId);
    return { sessionId };
  }

  /** sessionPrompt → POST /api/conversations/{id}/events（send_message + run 一次完成，workflow 注入；
   *   run 默认 true（唤醒 agent loop）；run=false 纯入队不触发 run——brain-inject 共享底层入队态，plan 53 Step 16） */
  async sessionPrompt(opts: { sessionId: string; content: string; run?: boolean }): Promise<{ ok: boolean }> {
    // 取证：event_router.send_message —— SendMessageRequest{role, content, run}，
    // run=true 时服务端自动触发 agent loop（与 Python SDK 先 send_message(run=false) 再显式 run() 等价，少一次往返）。
    // 复用入口核心：会话复用（state 有 session_id → 不走 sessionNew）时 WS 事件流从未连接，
    // 消费方（brain-link hook 检测）收不到小脑 screen_* 完成事件 → 端到端闭环断（plan 53 复测根因）。
    this.ensureEventsWs(opts.sessionId);
    await this.request("POST", `/api/conversations/${opts.sessionId}/events`, {
      role: "user",
      content: [{ type: "text", text: opts.content }],
      run: opts.run ?? true,
    });
    return { ok: true };
  }

  /** sessionCancel → POST /api/conversations/{id}/interrupt（打断当前一轮） */
  async sessionCancel(opts: { sessionId: string }): Promise<{ ok: boolean }> {
    await this.request("POST", `/api/conversations/${opts.sessionId}/interrupt`);
    return { ok: true };
  }

  /** sessionResume → POST /api/conversations/{id}/run（OpenHands 对既有会话 run = resume 语义，空 body） */
  async sessionResume(opts: { sessionId: string }): Promise<{ ok: boolean }> {
    this.ensureEventsWs(opts.sessionId);
    await this.request("POST", `/api/conversations/${opts.sessionId}/run`);
    return { ok: true };
  }

  /** sessionFork → POST /api/conversations/{id}/fork（平行宇宙，卡点 2.4 拍板）——from_event_id 省略 = 整会话深拷贝，源会话不变 */
  async sessionFork(opts: { sessionId: string; fromEventId?: string }): Promise<SessionInfo> {
    const body = opts.fromEventId !== undefined ? { from_event_id: opts.fromEventId } : {};
    const data = (await this.request(
      "POST",
      `/api/conversations/${opts.sessionId}/fork`,
      body,
    )) as Record<string, unknown>;
    const id = data?.id ?? data?.conversation_id;
    if (id === undefined || id === null) {
      throw this.transportError("sessionFork: 响应无会话 id");
    }
    return { sessionId: String(id) };
  }

  /** sessionNavigate → POST /api/conversations/{id}/navigate（就地 re-root HEAD，卡点 2.4 拍板） */
  async sessionNavigate(opts: { sessionId: string; eventId: string }): Promise<{ ok: boolean }> {
    await this.request("POST", `/api/conversations/${opts.sessionId}/navigate`, {
      event_id: opts.eventId,
    });
    return { ok: true };
  }

  /** sessionList → GET /api/conversations/search（分页，返回 {items, next_page_id}） */
  async sessionList(): Promise<SessionInfo[]> {
    const data = (await this.request("GET", "/api/conversations/search")) as Record<string, unknown> | null;
    const items = (data?.items as unknown[] | undefined) ?? [];
    return items
      .map((c) => {
        const rec = c as Record<string, unknown>;
        const id = rec?.id ?? rec?.conversation_id;
        return id === undefined || id === null ? null : { sessionId: String(id) };
      })
      .filter((x): x is SessionInfo => x !== null);
  }

  /** sessionListFull → GET /api/conversations/search（投影状态/标题/时间戳，控制面 list 用） */
  async sessionListFull(): Promise<ConversationSummary[]> {
    const data = (await this.request("GET", "/api/conversations/search")) as Record<string, unknown> | null;
    const items = (data?.items as unknown[] | undefined) ?? [];
    const summaries: Array<ConversationSummary | null> = items.map((c) => {
      const rec = c as Record<string, unknown>;
      const id = rec?.id ?? rec?.conversation_id;
      if (id === undefined || id === null) return null;
      return {
        sessionId: String(id),
        executionStatus: String(rec?.execution_status ?? "idle"),
        title: typeof rec?.title === "string" ? rec.title : null,
        createdAt: typeof rec?.created_at === "string" ? rec.created_at : undefined,
        updatedAt: typeof rec?.updated_at === "string" ? rec.updated_at : undefined,
        forkedFrom:
          rec?.forked_from_conversation_id === undefined || rec?.forked_from_conversation_id === null
            ? null
            : String(rec.forked_from_conversation_id),
      };
    });
    return summaries.filter((x): x is ConversationSummary => x !== null);
  }

  /** sessionGet → GET /api/conversations/{id}（壳实时状态投影——状态判断权威源；pit89：WS 断 → 本地镜像滞后 → 消费方查壳实时判状态，不读镜像） */
  async sessionGet(opts: { sessionId: string }): Promise<{ execution_status: string; session_id: string | null }> {
    const data = (await this.request("GET", `/api/conversations/${opts.sessionId}`)) as Record<string, unknown> | null;
    // 投影参考 sessionListFull 形态：session_id 字段名防御（shell 可能回 id/conversation_id）
    const sid = data?.session_id ?? data?.id ?? data?.conversation_id;
    return {
      execution_status: String(data?.execution_status ?? "idle"),
      session_id: sid === undefined || sid === null ? null : String(sid),
    };
  }

  /** sessionEventsSearch → GET /api/conversations/{id}/events/search（观测面板历史加载；响应 {items, next_page_id}）——next_page_id 忽略：观测页初始加载 100 条上限可接受，分页留后续（design 未登记限制，已知） */
  async sessionEventsSearch(opts: { sessionId: string; limit?: number }): Promise<unknown[]> {
    const limit = opts.limit ?? 100;
    const data = (await this.request(
      "GET",
      `/api/conversations/${opts.sessionId}/events/search?limit=${limit}`,
    )) as Record<string, unknown> | null;
    return Array.isArray(data?.items) ? (data.items as unknown[]) : [];
  }

  /** sessionEventsSearchPaged → GET /api/conversations/{id}/events/search（分页感知——返回 {items, next_page_id} 透传；cu_trace 全量回溯翻页用） */
  async sessionEventsSearchPaged(opts: { sessionId: string; limit?: number; pageId?: string }): Promise<{ items: unknown[]; next_page_id: string | null }> {
    const limit = opts.limit ?? 100;
    const pageQuery = opts.pageId !== undefined ? `&page_id=${encodeURIComponent(opts.pageId)}` : "";
    const data = (await this.request(
      "GET",
      `/api/conversations/${opts.sessionId}/events/search?limit=${limit}${pageQuery}`,
    )) as Record<string, unknown> | null;
    return {
      items: Array.isArray(data?.items) ? (data.items as unknown[]) : [],
      next_page_id: typeof data?.next_page_id === "string" && data.next_page_id.length > 0 ? data.next_page_id : null,
    };
  }

  /** sessionGoalStart → POST /api/conversations/{id}/goal（StartGoalRequest{objective, max_iterations}） */
  async sessionGoalStart(opts: {
    sessionId: string;
    objective: string;
    maxIterations?: number;
  }): Promise<{ ok: boolean }> {
    this.ensureEventsWs(opts.sessionId);
    await this.request("POST", `/api/conversations/${opts.sessionId}/goal`, {
      objective: opts.objective,
      ...(opts.maxIterations !== undefined ? { max_iterations: opts.maxIterations } : {}),
    });
    return { ok: true };
  }

  /** sessionGoalStop → POST /api/conversations/{id}/goal/stop（只停 loop，会话保留可 resume） */
  async sessionGoalStop(opts: { sessionId: string }): Promise<{ ok: boolean }> {
    await this.request("POST", `/api/conversations/${opts.sessionId}/goal/stop`);
    return { ok: true };
  }

  /** sessionGoalResume → POST /api/conversations/{id}/goal/resume（续跑被 stop 的 loop） */
  async sessionGoalResume(opts: { sessionId: string }): Promise<{ ok: boolean }> {
    this.ensureEventsWs(opts.sessionId);
    await this.request("POST", `/api/conversations/${opts.sessionId}/goal/resume`);
    return { ok: true };
  }

  /** sessionFinalResponse → GET /api/conversations/{id}/agent_final_response（AgentResponseResult{response}） */
  async sessionFinalResponse(opts: { sessionId: string }): Promise<AgentFinalResponse> {
    const data = (await this.request(
      "GET",
      `/api/conversations/${opts.sessionId}/agent_final_response`,
    )) as Record<string, unknown> | null;
    return { response: typeof data?.response === "string" ? data.response : "" };
  }

  /**
   * approvePermission → POST /api/conversations/{id}/events/respond_to_confirmation
   * 取证：event_router.respond_to_confirmation —— ConfirmationResponseRequest{accept, reason}。
   * computer-use 粗粒度授权（§9.1 注记）：request_permission 逐次审批场景几乎不走，
   * 白名单默认 approve、非白默认 reject，均经此端点回写。
   */
  /** approvePermission → POST /api/conversations/{id}/events/respond_to_confirmation（sessionId 显式传，App 级复用安全） */
  async approvePermission(opts: {
    sessionId: string;
    toolCallId: string;
    decision: "approve_always" | "approve_once" | "reject";
  }): Promise<{ ok: boolean }> {
    const accept = opts.decision !== "reject";
    await this.request(
      "POST",
      `/api/conversations/${opts.sessionId}/events/respond_to_confirmation`,
      {
        accept,
        reason: accept ? "Approved by computer-use whitelist." : "Rejected by computer-use whitelist.",
      },
    );
    return { ok: true };
  }

  /** 通用 POST（配置类端点桥，如 confirmation_policy / security_analyzer；复用 request 的响应解析/错误语义） */
  async post(path: string, body?: unknown): Promise<unknown> {
    return this.request("POST", path, body);
  }

  /** onEvent → WS /sockets/events/{id} 事件流订阅（首消息 auth） */
  onEvent(handler: (event: TransportEvent) => void): void {
    this.handlers.push(handler);
  }

  /** close → 只关连接（App 级无状态，scope 修正：会话删除由 sessionCancel 负责） */
  async close(): Promise<void> {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer); // 取消挂起重连（transport 关闭后不再自愈）
      this.reconnectTimer = null;
      this.reconnectAttempts = 0;
    }
    if (this.ws !== null) {
      try {
        this.closingWs = true; // 主动关（旧 WS onclose 见主动标志不触发重连）
        this.ws.close();
      } catch {
        // 关闭失败不掩盖
      }
      this.ws = null;
    }
    this.wsSessionId = null; // 关 WS 时同步清会话记录（防残留状态）
    this.closingWs = false;
  }

  // -------------------------------------------------------------------------
  // WS 事件流（design §3.5.4 事件映射）
  // -------------------------------------------------------------------------

  /** 确保当前会话有 WS 事件流（复用入口幂等：同一会话不重连，换会话才重连——transport App 级复用安全） */
  private ensureEventsWs(sessionId: string): void {
    if (this.wsSessionId !== sessionId) {
      this.connectEventsWs(sessionId);
    }
  }

  private connectEventsWs(sessionId: string): void {
    // 手动连接（sessionNew/ensureEventsWs 换会话）→ 取消挂起重连 + 退避归零（新连接 = 新生命周期）
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.reconnectAttempts = 0;
    }
    // 关旧 WS：transport App 级复用时每次 sessionNew 覆盖前必须释放旧连接——
    // 否则旧会话 WS 永不 close（泄漏 + 双事件流：旧会话迟到事件污染新 run 镜像）。
    // 主动关前置 closingWs=true——旧 WS 的 onclose 见主动标志不触发重连（pit89：换会话不应重连旧会话）
    if (this.ws !== null) {
      try {
        this.closingWs = true;
        this.ws.close();
      } catch {
        // 关闭失败不掩盖
      }
    }
    const url = `${this.wsBaseUrl()}/sockets/events/${sessionId}`;
    let ws: WebSocket;
    try {
      ws = new this.WebSocketImpl(url);
    } catch (e) {
      console.error("[openhands-client] WS 连接失败（观察侧不阻断）:", e);
      return;
    }
    this.ws = ws;
    this.wsSessionId = sessionId; // 记录当前连接归属的会话（复用检测基准）
    ws.onopen = () => {
      this.closingWs = false; // 新连接建立——复位主动关标志（此后异常断走自动重连判定）
      if (this.apiKey !== undefined) {
        ws.send(JSON.stringify({ type: "auth", session_api_key: this.apiKey }));
      }
    };
    ws.onmessage = (ev: MessageEvent) => {
      const event = this.parseWsEvent(ev.data);
      if (event !== null) {
        // 会话打标（plan 20 🔴-1）：WS 事件附来源会话 id——状态机消费方据此过滤非被管会话事件
        const tagged = sessionId !== undefined ? { ...event, sessionId } : event;
        for (const h of [...this.handlers]) {
          try {
            h(tagged);
          } catch (e) {
            console.error("[openhands-client] transport handler error:", e);
          }
        }
      }
    };
    ws.onclose = () => {
      // 按引用判断——旧 WS 被 close() 时不得清掉新 WS 引用（否则新会话事件流丢失）
      if (this.ws === ws) {
        this.ws = null;
        // wsSessionId 同理：仅当记录属于被关的这个 WS 时才清（防误清新会话记录）
        if (this.wsSessionId === sessionId) this.wsSessionId = null;
        // 异常断（非主动关）→ 自动重连（pit89 坑 A：onclose 只清引用 → 事件流永久沉默 → 本地镜像滞后 →
        // 状态判断失真）；closingWs 区分主动关（换会话/close()——不重连）与异常断（重连自愈）
        if (!this.closingWs && sessionId !== "") {
          this.scheduleReconnect(sessionId);
        }
        this.closingWs = false; // 复位（本次 close 判定完成——旧 WS 迟到 onclose 的引用判断已排除误触）
      }
    };
    ws.onerror = () => {
      // 观察侧：WS 错误不阻断（异常断由 onclose 走自动重连）
    };
  }

  /** 断线自动重连（pit89 根治）：延迟重连——1s 指数退避 ≤30s；重连 onopen 重发 auth；
   *  重连期间事件丢失可接受（cu_trace/e2e_events 查询兜底，不做 WS 内补偿——spec 已登记）；
   *  主动关（closingWs=true / close()）不经过此处（onclose 前置判定） */
  private scheduleReconnect(sessionId: string): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer); // 清理旧 timer 防重复调度（连续 onclose 竞态）
    }
    const delay = wsReconnectDelayMs(this.reconnectAttempts);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectEventsWs(sessionId); // 重连（onopen 重发 auth；再断 → onclose → 再次退避重连）
      this.reconnectAttempts++; // 重连成功/失败后递增（下次断线退避翻倍，直至上限）
    }, delay);
  }

  /** WS 消息 → TransportEvent（design §3.5.4）——按 OpenHands 事件类型分发 */
  private parseWsEvent(raw: unknown): TransportEvent | null {
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        return null;
      }
    }
    const ev = raw as Record<string, unknown>;
    const type = typeof ev?.type === "string" ? ev.type : typeof ev?.kind === "string" ? ev.kind : "";
    switch (type) {
      case "acp_tool_call":
      case "ACPToolCallEvent": {
        // 源码取证（acp_agent.py _emit_tool_call_event）：ACPToolCallEvent 字段 =
        //   {tool_call_id, title(工具名!), status, tool_kind, raw_input, raw_output, content, is_error}
        //   ——工具名在 title，不是 tool_name（e2e 第 3 轮实测抓出）
        const id = String(ev.tool_call_id ?? ev.id ?? "");
        const name = String(ev.title ?? ev.tool_name ?? "");
        const status = String(ev.status ?? "");
        if (status === "running" || status === "") {
          return { kind: "tool_call_start", tool_call_id: id, tool_name: name };
        }
        if (status === "success" || status === "error" || status === "completed" || status === "failed") {
          return {
            kind: "tool_call_terminal",
            tool_call_id: id,
            tool_name: name,
            status,
            raw_output: typeof ev.raw_output === "string" ? ev.raw_output : undefined,
            // 错误源标注：ACP 事件 status=error/failed = 工具返回内容错误（调用层失败走 throw，见 design §工具状态文件化）
            ...(status === "error" || status === "failed" ? { errorSource: "tool" as const } : {}),
          };
        }
        return { kind: "tool_call_progress", tool_call_id: id, raw_output: typeof ev.raw_output === "string" ? ev.raw_output : undefined };
      }
      case "agent_message_chunk":
      case "AgentMessageChunkEvent":
        return { kind: "agent_message_chunk", text: String(ev.text ?? ev.message ?? "") };
      case "StreamingDeltaEvent": {
        // 壳 StreamingDeltaEvent 双通道：content（回复增量）/ reasoning_content（思考增量，
        // ACP AgentThoughtChunk 透传链）。reasoning 非空 → thought_chunk；content 通道本层
        // 不投影（增量属 transient UX 通道，最终回复经 MessageEvent 聚合投影 agent_message_chunk）
        const rc = ev.reasoning_content;
        if (typeof rc === "string" && rc.length > 0) {
          return { kind: "thought_chunk", text: rc };
        }
        return null;
      }
      case "usage":
      case "UsageEvent":
        return {
          kind: "usage",
          inputTokens: Number(ev.input_tokens ?? ev.inputTokens ?? 0),
          outputTokens: Number(ev.output_tokens ?? ev.outputTokens ?? 0),
        };
      case "conversation_state_update":
      case "ConversationStateUpdateEvent": {
        // 源码取证：ConversationStateUpdateEvent 字段 = {key, value}（value 是序列化的
        // ConversationState，execution_status 在 value 内；key="full_state" 为全量快照）
        const value = ev.value as Record<string, unknown> | undefined;
        return {
          kind: "state_update",
          status: String(value?.execution_status ?? ev.execution_status ?? ev.status ?? ""),
          at: typeof ev.at === "string" ? ev.at : undefined,
        };
      }
      case "message":
      case "MessageEvent": {
        // OpenHands 原生 MessageEvent：llm_message.content = [{type:"text", text}]（kimi 回复载体）
        const llm = ev.llm_message as Record<string, unknown> | undefined;
        const content = llm?.content;
        const text = Array.isArray(content)
          ? content
              .map((c) => (c as { text?: string }).text ?? "")
              .join("")
          : String(llm?.text ?? ev.text ?? "");
        return text.length > 0 ? { kind: "agent_message_chunk", text } : null;
      }
      case "request_permission":
      case "RequestPermissionEvent":
        return {
          kind: "request_permission",
          tool_call_id: String(ev.tool_call_id ?? ev.id ?? ""),
          tool_name: String(ev.tool_name ?? ""),
          raw_input: typeof ev.raw_input === "string" ? ev.raw_input : undefined,
        };
      case "observation":
      case "ObservationEvent": {
        // e2e 闭环实测：kimi acp 的 finish 工具结果以 ObservationEvent 发出
        //   （observation.content = [{type:"text",text}]，tool_name="finish"）——小脑的
        //   阶段汇报/最终结论都在这里，此前被"暂不投影"丢弃 → 大脑看不到结论（验收盲区）。
        //   投影为 observation 事件（text = observation.content 文本拼接）。
        const obs = ev.observation as Record<string, unknown> | undefined;
        const content = obs?.content;
        const text = Array.isArray(content)
          ? content.map((c) => (c as { text?: string }).text ?? "").join("")
          : "";
        if (text.length === 0) return null;
        return { kind: "observation", tool_name: String(ev.tool_name ?? ""), text };
      }
      default:
        return null; // 其他事件暂不投影
    }
  }

  // -------------------------------------------------------------------------
  // HTTP 封装
  // -------------------------------------------------------------------------

  /** 构造带 .code 的 transport 错误（serve 兜底按 .code 透传，不吞错误码） */
  private transportError(message: string): Error & { code: string } {
    const err = new Error(`[ERR_OPENHANDS_CLIENT_TRANSPORT] ${message}`) as Error & { code: string };
    err.code = "ERR_OPENHANDS_CLIENT_TRANSPORT";
    return err;
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    this.calls.push({ method, path, body });
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey !== undefined) {
      headers["X-Session-Api-Key"] = this.apiKey;
    }
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      throw this.transportError(`openhands request failed: ${res.status} ${method} ${path}`);
    }
    if (res.status === 204) return null;
    const text = await res.text();
    if (text.length === 0) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  private wsBaseUrl(): string {
    // http://host:port → ws://host:port
    return this.baseUrl.replace(/^http/, "ws");
  }
}

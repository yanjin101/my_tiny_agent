// =============================================================================
// openhand_service/transport.ts — Transport（可插拔后端）
// ITransport 定义见 types.ts。InMemoryTransport 为骨架/测试用：
//   - 记录全部调用（calls[]）供断言
//   - 预置失败（failSessionNew 等）模拟后端错误
//   - emit() 手动推事件，模拟小脑（kimi acp）的 session/update 反向推送
// 真实后端（openhands-acp-agent-server / kimi ACP）待集成形态确认后实现（design §11 开放问题）。
// =============================================================================

import type { AgentFinalResponse, ConversationSummary, ITransport, SessionInfo, TransportEvent } from "./types.ts";

export interface InMemoryTransportOptions {
  failSessionNew?: boolean;
  failPrompt?: boolean;
  /** 第 N 次 sessionPrompt 失败一次（之后恢复）——测"复用失败 → fallback sessionNew"分支 */
  failPromptOnCall?: number;
  failCancel?: boolean;
  failResume?: boolean;
  /** 预置的磁盘会话（sessionList 返回） */
  preloadedSessions?: string[];
}

export class InMemoryTransport implements ITransport {
  readonly kind = "in-memory";
  readonly calls: string[] = [];
  private handlers: Array<(event: TransportEvent) => void> = [];
  private nextId = 1;
  private sessions: Set<string>;
  private readonly options: InMemoryTransportOptions;
  private promptCalls = 0;

  constructor(options: InMemoryTransportOptions = {}) {
    this.options = options;
    this.sessions = new Set(options.preloadedSessions ?? []);
  }

  async sessionNew(opts: { cwd?: string; mcpServers?: Record<string, unknown>; maxIterations?: number }): Promise<SessionInfo> {
    this.calls.push(`sessionNew:${JSON.stringify(opts)}`);
    if (this.options.failSessionNew) throw new Error("in-memory sessionNew failed");
    const sessionId = `mem-${this.nextId++}`;
    this.sessions.add(sessionId);
    return { sessionId };
  }

  async sessionPrompt(opts: { sessionId: string; content: string; run?: boolean }): Promise<{ ok: boolean }> {
    this.calls.push(`sessionPrompt:${JSON.stringify(opts)}`);
    this.promptCalls++;
    if (this.options.failPrompt) throw new Error("in-memory sessionPrompt failed");
    if (this.options.failPromptOnCall === this.promptCalls) throw new Error("in-memory sessionPrompt failed (on-call)");
    return { ok: true };
  }

  async sessionCancel(opts: { sessionId: string }): Promise<{ ok: boolean }> {
    this.calls.push(`sessionCancel:${JSON.stringify(opts)}`);
    if (this.options.failCancel) throw new Error("in-memory sessionCancel failed");
    return { ok: true };
  }

  async sessionResume(opts: { sessionId: string }): Promise<{ ok: boolean }> {
    this.calls.push(`sessionResume:${JSON.stringify(opts)}`);
    if (this.options.failResume) throw new Error("in-memory sessionResume failed");
    return { ok: true };
  }

  async sessionFork(opts: { sessionId: string; fromEventId?: string }): Promise<SessionInfo> {
    this.calls.push(`sessionFork:${JSON.stringify(opts)}`);
    const sessionId = `mem-fork-${this.nextId++}`;
    this.sessions.add(sessionId);
    return { sessionId };
  }

  async sessionNavigate(opts: { sessionId: string; eventId: string }): Promise<{ ok: boolean }> {
    this.calls.push(`sessionNavigate:${JSON.stringify(opts)}`);
    return { ok: true };
  }

  async sessionList(): Promise<SessionInfo[]> {
    this.calls.push("sessionList");
    return [...this.sessions].map((sessionId) => ({ sessionId }));
  }

  async sessionListFull(): Promise<ConversationSummary[]> {
    this.calls.push("sessionListFull");
    return [...this.sessions].map((sessionId) => ({
      sessionId,
      executionStatus: "idle",
      title: null,
    }));
  }

  async sessionGet(opts: { sessionId: string }): Promise<{ execution_status: string; session_id: string | null }> {
    this.calls.push(`sessionGet:${JSON.stringify(opts)}`);
    return { execution_status: "idle", session_id: opts.sessionId }; // 骨架：内存会话恒 idle（真实状态在壳）
  }

  async sessionEventsSearch(opts: { sessionId: string; limit?: number }): Promise<unknown[]> {
    this.calls.push(`sessionEventsSearch:${JSON.stringify(opts)}`);
    return []; // 骨架：无事件存储；serve 测试断言调用即可
  }

  async sessionEventsSearchPaged(opts: { sessionId: string; limit?: number; pageId?: string }): Promise<{ items: unknown[]; next_page_id: string | null }> {
    this.calls.push(`sessionEventsSearchPaged:${JSON.stringify(opts)}`);
    return { items: [], next_page_id: null }; // 骨架：无事件存储；翻页接口只回空页
  }

  async sessionGoalStart(opts: { sessionId: string; objective: string; maxIterations?: number }): Promise<{ ok: boolean }> {
    this.calls.push(`sessionGoalStart:${JSON.stringify(opts)}`);
    return { ok: true };
  }

  async sessionGoalStop(opts: { sessionId: string }): Promise<{ ok: boolean }> {
    this.calls.push(`sessionGoalStop:${JSON.stringify(opts)}`);
    return { ok: true };
  }

  async sessionGoalResume(opts: { sessionId: string }): Promise<{ ok: boolean }> {
    this.calls.push(`sessionGoalResume:${JSON.stringify(opts)}`);
    return { ok: true };
  }

  async sessionFinalResponse(opts: { sessionId: string }): Promise<AgentFinalResponse> {
    this.calls.push(`sessionFinalResponse:${JSON.stringify(opts)}`);
    return { response: "" };
  }

  async approvePermission(opts: {
    toolCallId: string;
    decision: "approve_always" | "approve_once" | "reject";
  }): Promise<{ ok: boolean }> {
    this.calls.push(`approvePermission:${JSON.stringify(opts)}`);
    return { ok: true };
  }

  async post(path: string, body?: unknown): Promise<unknown> {
    this.calls.push(`post:${path}:${body === undefined ? "" : JSON.stringify(body)}`);
    return {};
  }

  onEvent(handler: (event: TransportEvent) => void): void {
    this.handlers.push(handler);
  }

  async close(): Promise<void> {
    this.calls.push("close");
    this.sessions.clear();
  }

  /** 测试/骨架用：模拟被管 agent 推送事件（ACP session/update 反向推送） */
  emit(event: TransportEvent): void {
    for (const h of [...this.handlers]) h(event);
  }
}

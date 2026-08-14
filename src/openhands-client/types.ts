// =============================================================================
// openhand_service/types.ts — openhands-client 核心类型
// 定位：mypi 侧消费 OpenHands 接口的对接层（壳 = OpenHands，小脑 = kimi acp）。
// 依据：designs/computer-use/openhands-shell.md §5.4 读写模型 + §7 事件流 + §9.1 审批。
//   8 状态字符串值对齐 OpenHands ConversationExecutionStatus（state.py），零映射。
// =============================================================================

// ---------------------------------------------------------------------------
// 8 状态枚举（对齐 OpenHands 字符串值，spec §3）
// ---------------------------------------------------------------------------

export const EXECUTION_STATUSES = [
  "idle",
  "running",
  "paused",
  "waiting_for_confirmation",
  "finished",
  "error",
  "stuck",
  "deleting",
] as const;

export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

/** 大写别名（文档/事件/命令用，语义对齐 spec §3——`waiting_for_confirmation` 简写 `WAITING`） */
export const Status = {
  IDLE: "idle",
  RUNNING: "running",
  PAUSED: "paused",
  WAITING: "waiting_for_confirmation",
  FINISHED: "finished",
  ERROR: "error",
  STUCK: "stuck",
  DELETING: "deleting",
} as const satisfies Record<string, ExecutionStatus>;

export const isExecutionStatus = (v: unknown): v is ExecutionStatus =>
  typeof v === "string" && (EXECUTION_STATUSES as readonly string[]).includes(v);

// ---------------------------------------------------------------------------
// Fact（已发生、可回放的事实；design §5.4.1——kimi rw-model 术语）
// ---------------------------------------------------------------------------

export type Fact =
  | { type: "state.transition"; from: ExecutionStatus; to: ExecutionStatus; at: string }
  | {
      type: "escalate";
      level: 1 | 2 | 3;
      state: "WAITING" | "STUCK";
      reason: string;
      stage?: string;
      context?: string;
      at: string;
    }
  | { type: "stage_report"; stage: string; result: string; detail?: string; next?: string; at: string }
  | {
      type: "tool_call";
      tool_call_id: string;
      tool_name: string;
      status: string;
      raw_input?: string;
      /** 大载荷截断/offload 后引用（design §5.4.2 blobs 语义）；原文可能存于 offload 路径 */
      raw_output?: string;
      at: string;
    }
  | { type: "output"; status: "done" | "blocked"; detail?: string; at: string }
  | { type: "resume.instructed"; instruction: string; at: string }
  | { type: "goal.start"; objective: string; maxIterations?: number; at: string }
  | { type: "goal.stop"; at: string }
  | { type: "goal.resume"; at: string };

/** 落盘形态：seq 由 FactLog 分配（进程内单调递增，design §5.4.2） */
export type StoredFact = Fact & { seq: number };

// ---------------------------------------------------------------------------
// 控制面命令参数（design §4）
// ---------------------------------------------------------------------------

export interface RunOptions {
  workflowRef?: string;
  instruction?: string;
  /** 小脑模型（快模型 id，卡点 2.5b 拍板——默认推理模型分钟级不适用小脑；默认 deepseek-v4-flash 级） */
  model?: string;
  /** 小脑 session mode（ACP modeId；plan 35 终局：大脑/小脑会话显式传 "default"——kimi 走
   *  审批流产 ask → approval-gate 壳回调门控 Bash；主 agent 独立会话不传保持 yolo） */
  sessionMode?: string;
  /** 小脑工作目录（AGENTS.md 角色注入目录，卡点 2.5a 拍板——kimi acp spawn cwd = 此目录，原生加载 AGENTS.md） */
  workDir?: string;
  /** MCP server 配置（screen 工具服务转发，D-T-3——壳 agent_settings.mcp_config） */
  mcpServers?: Record<string, unknown>;
  /** 单次 run 的 agent step 上限（壳 StartConversationRequest.max_iterations——**创建时固定**，会话复用后不可改）。
   *  小脑 maxIterations=1 一步一停（Step 11）：每次 run 只执行 1 步（1 次 LLM 决策 + 1 次工具调用）就停——
   *  壳层硬约束，确定性，无需 interrupt（无竞态），不靠 LLM 自觉。 */
  maxIterations?: number;
}

export interface ResumeOptions {
  /** 大脑指令（WAITING 恢复续跑必带；STUCK 重试可选） */
  instruction?: string;
}

/** goal 循环参数（官方 POST /api/conversations/{id}/goal，StartGoalRequest——取证） */
export interface GoalStartOptions {
  /** goal 目标（loop 内审计的 objective） */
  objective: string;
  /** 最大迭代轮数（官方默认 10；e2e 监督可收紧） */
  maxIterations?: number;
}

/** 会话摘要（控制面 list 投影——官方 ConversationPage.items 关键字段） */
export interface ConversationSummary {
  sessionId: string;
  /** 官方 execution_status（对齐 8 态字符串值） */
  executionStatus: string;
  title: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** forked 来源（平行宇宙识别） */
  forkedFrom?: string | null;
}

/** 最终结论（官方 GET /api/conversations/{id}/agent_final_response → AgentResponseResult） */
export interface AgentFinalResponse {
  /** 最后一条 agent finish 消息文本（无则为空串） */
  response: string;
}

/** 会话直通命名空间（消费方业务用——judge 验证等，不经状态机，操作任意会话；App 级 transport 无状态复用） */
export interface SessionOps {
  /** spawn 新会话（judge 无 MCP 工具面——证据由调用方注入消息，judge 自带 kimi bash/read 验证）；
   *  maxIterations = 单次 run 步数上限（创建时固定，透传 sessionNew——小脑 maxIterations=1 一步一停，Step 11） */
  newSession(opts?: { cwd?: string; maxIterations?: number }): Promise<SessionInfo>;
  /** 向任意会话发消息（send_message + run 一次完成；run=false 纯入队不触发 run——brain-inject 共享底层两态，plan 53 Step 16） */
  sendMessage(sessionId: string, content: string, opts?: { run?: boolean }): Promise<{ ok: boolean }>;
  /** 读任意会话历史事件（judge 读大脑事件流证据） */
  events(sessionId: string, limit?: number): Promise<unknown[]>;
  /** 读任意会话历史事件（分页——{items, next_page_id} 透传；cu_trace 全量回溯翻页用） */
  eventsPaged(sessionId: string, limit?: number, pageId?: string): Promise<{ items: unknown[]; next_page_id: string | null }>;
  /** 读任意会话最终输出（verdict 载体） */
  finalResponse(sessionId: string): Promise<AgentFinalResponse>;
  /** 查任意会话状态（轮询 execution_status 到 finished） */
  status(sessionId: string): Promise<ConversationSummary | undefined>;
  /** 壳实时状态（GET /api/conversations/{id}——状态判断权威源，pit89 根治：本地镜像可能滞后（WS 断 → state_update 丢失），消费方状态判断查壳实时不读镜像） */
  sessionGet(sessionId: string): Promise<{ execution_status: string; session_id: string | null }>;
  /** 任意会话 goal/resume（不经状态机，直接 transport.sessionGoalResume——steer 恢复用） */
  goalResumeAny(sessionId: string): Promise<{ ok: boolean }>;
}

// ---------------------------------------------------------------------------
// engine.* 事件（design §7——Fact commit 后投影发大脑；Signal 只发不落盘）
// ---------------------------------------------------------------------------

export type EngineEvent =
  | { type: "engine.state"; from: ExecutionStatus; to: ExecutionStatus; at: string }
  | {
      type: "engine.upgrade";
      level: 1 | 2 | 3;
      state: "WAITING" | "STUCK";
      reason: string;
      stage?: string;
      context?: string;
      at: string;
    }
  | {
      type: "engine.tool_call";
      tool_call_id: string;
      tool_name: string;
      status: string;
      raw_input?: string;
      raw_output?: string;
      /** 确定性信号透传：no_progress 由适配层透传，判定在消费方 ToolStateTracker */
      no_progress?: boolean;
      /** 错误源标注（定位修正）：transport（调用层失败）/ tool（返回内容含错） */
      errorSource?: "transport" | "tool";
      /** transport 层错误的 message（errorSource=transport 时） */
      errorMessage?: string;
    }
  /** 小脑回复文本（透传，定位修正——escalate 解析上移消费方） */
  | { type: "engine.agent_message"; text: string }
  /** 大脑思考增量（透传——壳 StreamingDeltaEvent.reasoning_content → thought_chunk → engine.agent_thought，消费方（观测/复盘）按需消费；思考是否产出取决于 kimi 模型，非每次都有） */
  | { type: "engine.agent_thought"; text: string }
  /** 工具审批请求（透传，定位修正——审批决策上移消费方 ToolStateTracker） */
  | { type: "engine.request_permission"; tool_call_id: string; tool_name: string; raw_input?: string }
  /** 工具结果载体（透传，定位修正——finish 工具 observation 原样 emit，消费方判定） */
  | { type: "engine.observation"; tool_name: string; text: string }
  /** 壳会话状态同步（透传，定位修正——D-T-4 状态同步原样 emit，消费方镜像进 engine.state） */
  | { type: "engine.state_update"; status: string; at?: string }
  | { type: "engine.stage_report"; stage: string; result: string; detail?: string; next?: string }
  | { type: "engine.output"; status: "done" | "blocked"; detail?: string };

/** Signal（易失事件，不落盘；design §5.4.1） */
export type SignalEvent =
  | { type: "signal.tool_progress"; tool_call_id: string; raw_output?: string }
  | { type: "signal.usage"; inputTokens: number; outputTokens: number }
  | { type: "signal.activity" };

// ---------------------------------------------------------------------------
// 审批决策（design §9.1 工具面闸门）
// ---------------------------------------------------------------------------

export type ApprovalDecision =
  | { kind: "approve_always"; reason: string }
  | { kind: "approve_once"; reason: string }
  | { kind: "reject"; reason: string }
  | { kind: "escalate"; reason: string };

// ---------------------------------------------------------------------------
// Transport（可插拔后端；design §5.4.1 运行时资源 + telemetry 可插拔模式）
// 真实实现：openhands-acp-agent-server（REST/WS）/ kimi ACP（@agentclientprotocol/sdk）——
// 集成形态确认后实现（design §11 开放问题），当前提供 InMemoryTransport（transport.ts）。
// ---------------------------------------------------------------------------

export type TransportEvent = (
  | {
      kind: "tool_call_start";
      tool_call_id: string;
      tool_name: string;
      raw_input?: string;
    }
  | { kind: "tool_call_progress"; tool_call_id: string; raw_output?: string }
  | {
      kind: "tool_call_terminal";
      tool_call_id: string;
      tool_name: string;
      status: string;
      raw_output?: string;
      /** 工具服务算好的确定性信号（design D-读写-3）：连续感知内容相同 → no_progress。消费方 ToolStateTracker 消费该判定结果做 STUCK 检测（定位修正），适配层不重算 */
      no_progress?: boolean;
      /** 错误源标注（定位修正）：transport（调用层失败）/ tool（返回内容含错）/ 缺省 = 正常 */
      errorSource?: "transport" | "tool";
      /** transport 层错误的 message（errorSource=transport 时） */
      errorMessage?: string;
    }
  | { kind: "agent_message_chunk"; text: string }
  | {
      /** 壳 StreamingDeltaEvent.reasoning_content 投影——大脑思考增量。链路：kimi thinking.delta
       *  → ACP agent_thought_chunk（acp-adapter events-map.ts）→ 壳 AgentThoughtChunk（acp_agent.py）
       *  → StreamingDeltaEvent → WS → 本项目（端到端验证见 brain-dashboard spec §5） */
      kind: "thought_chunk";
      text: string;
    }
  | {
      kind: "observation";
      tool_name: string;
      text: string;
    }
  | { kind: "usage"; inputTokens: number; outputTokens: number }
  | {
      kind: "request_permission";
      tool_call_id: string;
      tool_name: string;
      raw_input?: string;
    }
  | {
      /** agent-server 会话状态更新（D-T-4 状态同步）：engine.state 镜像的增量输入（对齐 OpenHands ConversationStateUpdateEvent） */
      kind: "state_update";
      status: string;
      at?: string;
    }
) & { sessionId?: string };

/**
 * TransportEvent 的 sessionId 标签（plan 20 🔴-1 会话隔离）：
 * WS 事件来自哪个会话——OpenHandsClient 状态机只消费"被管会话"的事件，
 * sessionOps 直通的任意会话事件（judge 等）带此标签被 handleTransportEvent 过滤，
 * 防 Fact 日志混入 + 状态误翻转。InMemory/旧事件无标签 = 不过滤（兼容）。
 */

export interface SessionInfo {
  sessionId: string;
}

export interface ITransport {
  readonly kind: string;
  /** session/new：创建会话（mcpServers 传 screen 工具服务；agent = 小脑配置：快模型 + session mode；
   *  maxIterations = 单次 run 步数上限（壳 StartConversationRequest.max_iterations，创建时固定——
   *  小脑 maxIterations=1 一步一停，Step 11） */
  sessionNew(opts: {
    cwd?: string;
    mcpServers?: Record<string, unknown>;
    agent?: { model?: string; sessionMode?: string };
    maxIterations?: number;
  }): Promise<SessionInfo>;
  /** session/prompt：注入 workflow / 指令（run=true 唤醒 agent loop；run=false 纯入队——plan 53 Step 16 共享注入底层两态） */
  sessionPrompt(opts: { sessionId: string; content: string; run?: boolean }): Promise<{ ok: boolean }>;
  /** session/cancel：打断当前一轮 */
  sessionCancel(opts: { sessionId: string }): Promise<{ ok: boolean }>;
  /** session/resume：续接（跳过历史回放） */
  sessionResume(opts: { sessionId: string }): Promise<{ ok: boolean }>;
  /** session/fork：复制会话到新 id（平行宇宙，卡点 2.4 拍板提前）——fromEventId 省略 = 整拷贝 */
  sessionFork(opts: { sessionId: string; fromEventId?: string }): Promise<SessionInfo>;
  /** session/navigate：就地 re-root HEAD 到指定事件（STUCK 第三张牌：回退换分支，卡点 2.4 拍板） */
  sessionNavigate(opts: { sessionId: string; eventId: string }): Promise<{ ok: boolean }>;
  /** session/list：枚举磁盘会话 */
  sessionList(): Promise<SessionInfo[]>;
  /** 会话列表（官方 GET /api/conversations/search——带状态/标题，控制面投影） */
  sessionListFull(): Promise<ConversationSummary[]>;
  /** 会话实时状态（官方 GET /api/conversations/{id}——壳权威 execution_status；pit89：消费方状态判断查壳实时，不读可能滞后的本地镜像） */
  sessionGet(opts: { sessionId: string }): Promise<{ execution_status: string; session_id: string | null }>;
  /** 会话事件历史（官方 GET /api/conversations/{id}/events/search——观测面板历史加载） */
  sessionEventsSearch(opts: { sessionId: string; limit?: number }): Promise<unknown[]>;
  /** 会话事件历史分页（官方 GET /api/conversations/{id}/events/search——响应 {items, next_page_id}；cu_trace 全量回溯翻页用，next_page_id 透传不丢弃） */
  sessionEventsSearchPaged(opts: { sessionId: string; limit?: number; pageId?: string }): Promise<{ items: unknown[]; next_page_id: string | null }>;
  /** goal 循环启动（官方 POST /{id}/goal——objective + max_iterations；后台自治循环） */
  sessionGoalStart(opts: { sessionId: string; objective: string; maxIterations?: number }): Promise<{ ok: boolean }>;
  /** goal 循环停止（官方 POST /{id}/goal/stop——只停 loop，不删会话，可 resume） */
  sessionGoalStop(opts: { sessionId: string }): Promise<{ ok: boolean }>;
  /** goal 循环恢复（官方 POST /{id}/goal/resume——续跑被 stop 的 loop） */
  sessionGoalResume(opts: { sessionId: string }): Promise<{ ok: boolean }>;
  /** 最终结论（官方 GET /{id}/agent_final_response——最后 agent finish 文本） */
  sessionFinalResponse(opts: { sessionId: string }): Promise<AgentFinalResponse>;
  /** 审批响应（request_permission 反向 RPC 的应答）——sessionId 显式传（不依赖 transport 实例状态，App 级复用安全） */
  approvePermission(opts: {
    sessionId: string;
    toolCallId: string;
    decision: "approve_always" | "approve_once" | "reject";
  }): Promise<{ ok: boolean }>;
  /** 订阅被管 agent 事件（ACP session/update 反向推送） */
  onEvent(handler: (event: TransportEvent) => void): void;
  /** 通用 POST（配置类端点桥，如 confirmation_policy / security_analyzer；成功返回解析后的 JSON） */
  post(path: string, body?: unknown): Promise<unknown>;
  /** 关闭连接（App 级无状态——只释放连接资源；会话删除由 sessionCancel 负责，scope 修正） */
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// 状态快照（design §5.2 / §5.4.2 轨 1——对齐 OpenHands base_state.json）
// ---------------------------------------------------------------------------

export interface StateSnapshot {
  version: 1;
  execution_status: ExecutionStatus;
  session_id: string | null;
  workflow_ref: string | null;
  stage: string | null;
  checkpoint: { stage: string; result: string; detail?: string } | null;
  escalation: {
    level: 1 | 2 | 3;
    state: "WAITING" | "STUCK";
    reason: string;
    stage?: string;
    context?: string;
    /** 审批升级场景的工具调用 ID（confirm 放行时回传给 approvePermission）；文本声明升级无此字段 */
    toolCallId?: string;
  } | null;
  updated_at: string;
}

export function initialSnapshot(): StateSnapshot {
  return {
    version: 1,
    execution_status: Status.IDLE,
    session_id: null,
    workflow_ref: null,
    stage: null,
    checkpoint: null,
    escalation: null,
    updated_at: new Date().toISOString(),
  };
}

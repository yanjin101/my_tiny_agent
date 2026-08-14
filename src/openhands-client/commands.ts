// =============================================================================
// openhand_service/commands.ts — 控制面命令（design §4 + §5.4 读写模型）
// 8 命令：run / resume / pause / interrupt / confirm / abort / finish / cleanup（+ status 读）。
// 写路径（§5.4.4）：验证（相位 + 状态合法转换）→ commit Fact → Transport 副作用 → 写回声。
//   不持有可折叠状态（状态在 StateStore）；Transport 连接是运行时资源（私有字段）。
// 事件消费（§9.3 交互循环基础投影）：TransportEvent → Fact / Signal / engine.* 事件。
// =============================================================================

import { EventBus } from "./events.ts";
import { FactLog } from "./fact-log.ts";
import { PhaseError, PhaseGuard } from "./phase.ts";
import { StateStore } from "./state.ts";
import { validateTransition } from "./state-machine.ts";
import {
  Status,
  type AgentFinalResponse,
  type ConversationSummary,
  type EngineEvent,
  type ExecutionStatus,
  type GoalStartOptions,
  type ITransport,
  type RunOptions,
  type ResumeOptions,
  type SessionInfo,
  type SessionOps,
  type SignalEvent,
  type StateSnapshot,
  type TransportEvent,
} from "./types.ts";

export class CommandError extends Error {
  override readonly name = "CommandError";
  readonly code = "ERR_OPENHANDS_CLIENT_COMMAND";
  constructor(message: string) {
    super(`[ERR_OPENHANDS_CLIENT_COMMAND] ${message}`);
  }
}

export interface OpenHandsClientOptions {
  /** 状态/Fact 落盘目录（如 `.run`）——由调用方注入，不硬编码路径 */
  dir: string;
  transport: ITransport;
  /** 默认 workflow 引用（run 未指定时用） */
  workflowRef?: string;
}

const now = (): string => new Date().toISOString();

export class OpenHandsClient {
  private readonly state: StateStore;
  private readonly facts: FactLog;
  private readonly phase: PhaseGuard;
  private readonly events: EventBus;
  private readonly transport: ITransport;
  private readonly workflowRef: string | null;
  /** 会话直通（judge/工具面用——不经状态机，操作任意会话；构造器赋值，因字段初始化器早于构造器体） */
  readonly sessionOps: SessionOps;

  constructor(options: OpenHandsClientOptions) {
    this.state = new StateStore({ dir: options.dir });
    this.facts = new FactLog({ dir: options.dir });
    this.phase = new PhaseGuard();
    this.events = new EventBus();
    this.transport = options.transport;
    this.workflowRef = options.workflowRef ?? null;
    this.sessionOps = {
      newSession: async (opts) =>
        this.transport.sessionNew({
          ...(opts?.cwd !== undefined ? { cwd: opts.cwd } : {}),
          ...(opts?.maxIterations !== undefined ? { maxIterations: opts.maxIterations } : {}),
        }),
      sendMessage: async (sessionId, content, opts) =>
        this.transport.sessionPrompt({ sessionId, content, ...(opts?.run !== undefined ? { run: opts.run } : {}) }),
      events: async (sessionId, limit) =>
        this.transport.sessionEventsSearch({ sessionId, ...(limit !== undefined ? { limit } : {}) }),
      eventsPaged: async (sessionId, limit, pageId) =>
        this.transport.sessionEventsSearchPaged({ sessionId, ...(limit !== undefined ? { limit } : {}), ...(pageId !== undefined ? { pageId } : {}) }),
      finalResponse: async (sessionId) => this.transport.sessionFinalResponse({ sessionId }),
      status: async (sessionId) => {
        const list = await this.transport.sessionListFull();
        return list.find((c) => c.sessionId === sessionId);
      },
      sessionGet: async (sessionId) => this.transport.sessionGet({ sessionId }), // 壳实时状态（pit89：状态判断权威源——本地镜像仅镜像，不参与分支决策）
      goalResumeAny: async (sessionId) => this.transport.sessionGoalResume({ sessionId }), // 任意会话版，不经状态机——steer 恢复用
    };
    // 恢复完成（读快照 + 挂 Fact 日志已由 StateStore/FactLog 构造完成）→ 进入 live
    this.phase.enterLive();
    this.transport.onEvent((ev) => this.handleTransportEvent(ev));
  }

  // -------------------------------------------------------------------------
  // 事件订阅（大脑/主 agent 感知通道，design §7）
  // -------------------------------------------------------------------------

  onEngine(handler: (event: EngineEvent) => void): () => void {
    return this.events.onEngine(handler);
  }

  onSignal(handler: (event: SignalEvent) => void): () => void {
    return this.events.onSignal(handler);
  }

  // -------------------------------------------------------------------------
  // 控制面命令（design §4）
  // -------------------------------------------------------------------------

  /** run：IDLE → RUNNING；复用既有会话（state 有 session_id → sessionPrompt 同一 kimi 会话；无 → sessionNew；复用失败 fallback sessionNew） */
  async run(options: RunOptions = {}): Promise<StateSnapshot> {
    let s = this.state.get();
    // FINISHED（大脑已完成，状态同步镜像）→ IDLE（新任务重置，保留 session_id 供复用）——状态机 FINISHED → IDLE 合法
    if (s.execution_status === Status.FINISHED) {
      this.commitTransition(s.execution_status, Status.IDLE);
      s = this.resetTaskState();
    }
    this.assertStatus(s.execution_status, [Status.IDLE], "run");
    const to = validateTransition(s.execution_status, Status.RUNNING);

    const workflowRef = options.workflowRef ?? this.workflowRef;
    const content = workflowRef !== null ? `workflow:${workflowRef}` : options.instruction ?? "";
    // 会话复用（决策变更，推翻早期"每次新建"）：state 有 session_id → 复用同一 kimi 会话
    // （省 LLM prefix cache——wire 累积前缀命中 inputCacheRead；大脑带记忆）；无 → sessionNew。
    // 复用失败（会话失效）→ fallback sessionNew（孤儿清理同旧逻辑）。
    let session: { sessionId: string } | null = null;
    try {
      if (s.session_id !== null) {
        await this.transport.sessionPrompt({ sessionId: s.session_id, content });
        session = { sessionId: s.session_id };
      } else {
        session = await this.transport.sessionNew({
          cwd: options.workDir,
          mcpServers: options.mcpServers,
          agent: {
            ...(options.model !== undefined ? { model: options.model } : {}),
            ...(options.sessionMode !== undefined ? { sessionMode: options.sessionMode } : {}),
          },
          ...(options.maxIterations !== undefined ? { maxIterations: options.maxIterations } : {}),
        });
        await this.transport.sessionPrompt({ sessionId: session.sessionId, content });
      }
    } catch (e) {
      // 复用失败（会话失效/异常）→ fallback sessionNew（新建后 prompt）
      if (session === null && s.session_id !== null) {
        try {
          session = await this.transport.sessionNew({
            cwd: options.workDir,
            mcpServers: options.mcpServers,
            agent: {
              ...(options.model !== undefined ? { model: options.model } : {}),
              ...(options.sessionMode !== undefined ? { sessionMode: options.sessionMode } : {}),
            },
            ...(options.maxIterations !== undefined ? { maxIterations: options.maxIterations } : {}),
          });
          await this.transport.sessionPrompt({ sessionId: session.sessionId, content });
        } catch (e2) {
          if (session !== null) {
            try {
              await this.transport.sessionCancel({ sessionId: session.sessionId });
            } catch {
              // 清理失败不掩盖原始错误
            }
          }
          throw e2;
        }
      } else {
        if (session !== null) {
          try {
            await this.transport.sessionCancel({ sessionId: session.sessionId });
          } catch {
            // 清理失败不掩盖原始错误
          }
        }
        throw e;
      }
    }

    this.commitTransition(s.execution_status, to);
    const next = this.state.update({
      execution_status: to,
      session_id: session.sessionId,
      workflow_ref: workflowRef,
      stage: null,
      checkpoint: null,
      escalation: null,
    });
    this.events.emitEngine({
      type: "engine.state",
      from: s.execution_status,
      to,
      at: now(),
    });
    return next;
  }

  /** resume：PAUSED/WAITING/STUCK/ERROR → RUNNING；session/resume + prompt（带指令） */
  async resume(options: ResumeOptions = {}): Promise<StateSnapshot> {
    const s = this.state.get();
    const allowed: ExecutionStatus[] = [
      Status.PAUSED,
      Status.WAITING,
      Status.STUCK,
      Status.ERROR,
    ];
    this.assertStatus(s.execution_status, allowed, "resume");
    if (s.execution_status === Status.WAITING && options.instruction === undefined) {
      throw new CommandError("WAITING 恢复续跑必须带 --instruction（大脑指令）");
    }
    const to = validateTransition(s.execution_status, Status.RUNNING);
    if (s.session_id === null) throw new CommandError("无 session_id，先 run");

    await this.transport.sessionResume({ sessionId: s.session_id });
    const content = options.instruction ?? "";
    if (content.length > 0) {
      await this.transport.sessionPrompt({ sessionId: s.session_id, content });
    }

    this.commitTransition(s.execution_status, to);
    if (options.instruction !== undefined) {
      this.facts.append({ type: "resume.instructed", instruction: options.instruction, at: now() });
    }
    const next = this.state.update({
      execution_status: to,
      escalation: null,
    });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    return next;
  }

  /** pause：RUNNING → PAUSED；等当前工具调用完成（≤15s）后 cancel */
  async pause(): Promise<StateSnapshot> {
    return this.cancelToPaused("pause");
  }

  /** interrupt：RUNNING → PAUSED；立即 cancel（与 pause 差别 = 是否等待收尾） */
  async interrupt(): Promise<StateSnapshot> {
    return this.cancelToPaused("interrupt");
  }

  /** pause/interrupt 共用：RUNNING → PAUSED（session 保留，resume 续跑） */
  private async cancelToPaused(command: string): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.RUNNING], command);
    const to = validateTransition(s.execution_status, Status.PAUSED);
    if (s.session_id !== null) {
      await this.transport.sessionCancel({ sessionId: s.session_id });
    }
    this.commitTransition(s.execution_status, to);
    const next = this.state.update({ execution_status: to });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    return next;
  }

  /**
   * escalate：RUNNING → WAITING（升级到大脑）。判定上移消费方——
   * 消费方 ToolStateTracker 解析小脑文本/事件判定"需要升级"后调用本命令驱动状态转换；
   * 适配层只执行状态机转换 + 落 Fact + 发事件，不做语义判定。
   */
  async escalate(options: {
    level: 1 | 2 | 3;
    reason: string;
    stage?: string;
    context?: string;
  }): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.RUNNING], "escalate");
    const to = validateTransition(s.execution_status, Status.WAITING);
    this.commitTransition(s.execution_status, to);
    const { level, reason, stage, context } = options;
    this.facts.append({
      type: "escalate",
      level,
      state: "WAITING",
      reason,
      ...(stage !== undefined ? { stage } : {}),
      ...(context !== undefined ? { context } : {}),
      at: now(),
    });
    const next = this.state.update({
      execution_status: to,
      escalation: { level, state: "WAITING", reason, ...(stage !== undefined ? { stage } : {}), ...(context !== undefined ? { context } : {}) },
    });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    this.events.emitEngine({
      type: "engine.upgrade",
      level,
      state: "WAITING",
      reason,
      ...(stage !== undefined ? { stage } : {}),
      ...(context !== undefined ? { context } : {}),
      at: now(),
    });
    return next;
  }

  /**
   * notifyStuck：RUNNING → STUCK（程序化兜底）。判定上移消费方——
   * 消费方 ToolStateTracker 数 no_progress 连续 3 次后调用本命令；适配层只执行状态机转换 + 落 Fact + 发事件。
   */
  async notifyStuck(reason: string): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.RUNNING], "notifyStuck");
    const to = validateTransition(s.execution_status, Status.STUCK);
    this.commitTransition(s.execution_status, to);
    this.facts.append({ type: "escalate", level: 1, state: "STUCK", reason, at: now() });
    const next = this.state.update({
      execution_status: to,
      escalation: { level: 1, state: "STUCK", reason },
    });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    this.events.emitEngine({ type: "engine.upgrade", level: 1, state: "STUCK", reason, at: now() });
    return next;
  }

  /** confirm：WAITING → RUNNING；审批 approve_once 放行 + resume 续跑 */
  async confirm(options: { instruction?: string } = {}): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.WAITING], "confirm");
    if (s.session_id === null) throw new CommandError("无 session_id，先 run");
    if (s.escalation === null) throw new CommandError("WAITING 无 escalation 上下文，无法 confirm");

    const to = validateTransition(s.execution_status, Status.RUNNING);
    await this.transport.approvePermission({
      sessionId: s.session_id,
      toolCallId: s.escalation.toolCallId ?? s.escalation.reason, // 审批升级带真实 toolCallId；文本声明升级无工具调用，回落 reason
      decision: "approve_once",
    });
    await this.transport.sessionResume({ sessionId: s.session_id });

    this.commitTransition(s.execution_status, to);
    const next = this.state.update({ execution_status: to, escalation: null });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    return next;
  }

  /**
   * abort：STUCK/WAITING → IDLE（弃会话 + 重置，下次 run 全新任务——原语义）；
   * RUNNING → PAUSED（interrupt 语义——大脑能停 running 小脑，plan 36 决策 6：
   *   stop 命令链里大脑 cu_abort 停 running 小脑；会话保留可 resume 续跑）。
   * 状态机：RUNNING → PAUSED 已是合法边（pause/interrupt 在用），零状态机改动。
   */
  async abort(): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.STUCK, Status.WAITING, Status.RUNNING], "abort");
    if (s.execution_status === Status.RUNNING) {
      // RUNNING → PAUSED（interrupt 语义：sessionCancel 打断，会话保留可 resume）
      const to = validateTransition(s.execution_status, Status.PAUSED);
      if (s.session_id !== null) {
        await this.transport.sessionCancel({ sessionId: s.session_id });
      }
      this.commitTransition(s.execution_status, to);
      const next = this.state.update({ execution_status: to });
      this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
      return next;
    }
    // STUCK/WAITING → IDLE（原 abort 语义）
    const to = validateTransition(s.execution_status, Status.IDLE);
    if (s.session_id !== null) {
      await this.transport.sessionCancel({ sessionId: s.session_id });
    }
    this.commitTransition(s.execution_status, to);
    const next = this.state.update({
      execution_status: to,
      session_id: null,
      workflow_ref: null,
      stage: null,
      checkpoint: null,
      escalation: null,
    });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    return next;
  }

  /**
   * finish：STUCK / WAITING → FINISHED（mypi 控制面自研决策边，卡点 2.1/2.2 拍板）。
   * STUCK = 大脑中止收尾（记录原因，无挂起动作）；WAITING = 大脑升级点中止收尾——
   *   必须**拒绝挂起确认请求**（对齐 OpenHands `reject_pending_actions`：拒绝 → 解除小脑阻塞，
   *   否则小脑永久阻塞在确认点；spec §5 待办 3）。
   */
  async finish(reason?: string): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.STUCK, Status.WAITING], "finish");
    const to = validateTransition(s.execution_status, Status.FINISHED);
    // WAITING 场景：拒绝挂起确认（对齐 OpenHands `reject_pending_actions`）。
    // 仅在**审批升级**（有 toolCallId = request_permission 在途）时拒绝——文本声明式升级
    // 无在途确认请求，不调 reject（escalation.reason 不是 toolCallId，不能误传）。
    if (s.execution_status === Status.WAITING) {
      const toolCallId = s.escalation?.toolCallId;
      if (s.session_id !== null && toolCallId !== undefined && toolCallId !== null) {
        await this.transport.approvePermission({ sessionId: s.session_id, toolCallId, decision: "reject" });
      }
    }
    this.commitTransition(s.execution_status, to);
    const detail = reason ?? "大脑决策中止收尾";
    this.facts.append({ type: "output", status: "done", detail, at: now() });
    const next = this.state.update({
      execution_status: to,
      checkpoint: { stage: "E", result: "ok", detail },
      escalation: null,
    });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    this.events.emitEngine({ type: "engine.output", status: "done", detail });
    return next;
  }

  /**
   * fork：复制当前会话到新 id（平行宇宙，卡点 2.4 拍板提前）——STUCK 第三张牌之一。
   * 语义：`--from <event_id>` 按事件切片（"删掉卡住循环省 token"）；省略 = 整会话深拷贝。
   * 源会话保留在壳（可回）；当前会话切换到新副本（大脑在新副本上继续）。
   * 状态转换：无（状态保持，仅 session_id 指向新副本）。
   */
  async fork(options: { fromEventId?: string } = {}): Promise<StateSnapshot> {
    const s = this.state.get();
    if (s.session_id === null) throw new CommandError("无 session_id，先 run");
    const forked = await this.transport.sessionFork({
      sessionId: s.session_id,
      ...(options.fromEventId !== undefined ? { fromEventId: options.fromEventId } : {}),
    });
    this.facts.append({ type: "output", status: "done", detail: `fork → ${forked.sessionId}`, at: now() });
    const next = this.state.update({ session_id: forked.sessionId });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to: s.execution_status, at: now() });
    return next;
  }

  /**
   * navigate：就地 re-root HEAD 到指定事件（STUCK 第三张牌：回退换分支，卡点 2.4 拍板提前）。
   * 上下文 = active branch（O(1) 回退，废弃分支保留可再查/fork 回来）。
   * 状态转换：无（HEAD 回退后 resume 继续）。
   * ACP 张力（design §11 开放问题 11）：壳侧事件树基于 ACP 转发重建，kimi 自身 session 历史独立——
   *   navigate 后壳重放给 kimi 的实际效果需壳对接实证。
   */
  async navigate(eventId: string): Promise<StateSnapshot> {
    const s = this.state.get();
    if (s.session_id === null) throw new CommandError("无 session_id，先 run");
    await this.transport.sessionNavigate({ sessionId: s.session_id, eventId });
    this.facts.append({ type: "output", status: "done", detail: `navigate → ${eventId}`, at: now() });
    return this.state.get();
  }

  /**
   * cleanup：本地清残留（cancel 会话 + close transport + 状态重置为 IDLE）。
   * 语义（spec §3.1 定稿）：DELETING 是**壳删除被管会话的窗口态**（壳管理被管会话的
   *   过渡态），不是引擎 cleanup 的业务——cleanup 是本地清残留（进程/连接/状态文件），
   *   清完镜像重置 IDLE（可接新任务）。DELETING 保留在状态机全集（对齐壳），壳接入后
   *   由壳状态事件驱动（删除完成 → 镜像回 IDLE）。
   */
  async cleanup(): Promise<StateSnapshot> {
    const s = this.state.get();
    if (s.execution_status === Status.IDLE) return s;
    if (s.session_id !== null) {
      await this.transport.sessionCancel({ sessionId: s.session_id });
    }
    await this.transport.close();
    const next = this.state.update({
      execution_status: Status.IDLE,
      session_id: null,
      workflow_ref: null,
      stage: null,
      checkpoint: null,
      escalation: null,
    });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to: Status.IDLE, at: now() });
    return next;
  }

  /**
   * close：只释放 transport 连接资源（不改状态——区别于 cleanup）。
   * client 是 call 级（每次命令新建），命令完成后调用，释放 WS 等连接，
   * 否则 Node 事件循环被 keep-alive 挂住、进程不退出（04 新脑子审查 🔴-2 实证）。
   */
  async close(): Promise<void> {
    await this.transport.close();
  }

  /** status：读快照（无副作用，对齐 OpenHands 读语义——不隐式创建会话） */
  status(): StateSnapshot {
    return this.state.get();
  }

  /** 通用 POST 透传（配置类端点桥，如 confirmation_policy / security_analyzer；不触及状态机） */
  async post(path: string, body?: unknown): Promise<unknown> {
    return this.transport.post(path, body);
  }

  /**
   * resetTaskState：重置任务状态回 IDLE（会话复用——session_id 保留供下次 run 复用；
   * WAITING/STUCK 时清空 session_id 防复用死锁，见 state.ts）。
   * 与 cleanup 的区别：cleanup 调 transport.close（释放连接）；resetTaskState 只清状态字段（连接复用）。
   */
  resetTaskState(): StateSnapshot {
    return this.state.resetTaskState();
  }

  // -------------------------------------------------------------------------
  // 控制面扩展（design 方案 B：官方 goal/list/result 端点薄封装——取证）
  // -------------------------------------------------------------------------

  /**
   * goal：IDLE → RUNNING；官方 goal 循环启动（后台自治 loop：objective + max_iterations 审计轮）。
   * 与 run 的区别：run = 单轮 prompt 注入；goal = 官方后台循环（start/stop/resume 三态官方管理）。
   * call 级（定位修正）：每次 goalStart 新建会话（sessionNew），不复用既有 session_id。
   */
  async goalStart(options: GoalStartOptions & RunOptions): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.IDLE], "goal");
    const to = validateTransition(s.execution_status, Status.RUNNING);

    let session: { sessionId: string } | null = null;
    try {
      session = await this.transport.sessionNew({
        cwd: options.workDir,
        mcpServers: options.mcpServers,
        agent: {
          ...(options.model !== undefined ? { model: options.model } : {}),
          ...(options.sessionMode !== undefined ? { sessionMode: options.sessionMode } : {}),
        },
      });
      await this.transport.sessionGoalStart({
        sessionId: session.sessionId,
        objective: options.objective,
        ...(options.maxIterations !== undefined ? { maxIterations: options.maxIterations } : {}),
      });
    } catch (e) {
      // 新建会话失败/挂 loop 失败 → 清孤儿会话（不掩盖原始错误）
      if (session !== null) {
        try {
          await this.transport.sessionCancel({ sessionId: session.sessionId });
        } catch {
          // 清理失败不掩盖原始错误
        }
      }
      throw e;
    }

    this.commitTransition(s.execution_status, to);
    this.facts.append({
      type: "goal.start",
      objective: options.objective,
      ...(options.maxIterations !== undefined ? { maxIterations: options.maxIterations } : {}),
      at: now(),
    });
    const next = this.state.update({
      execution_status: to,
      session_id: session.sessionId,
      workflow_ref: null,
      stage: null,
      checkpoint: null,
      escalation: null,
    });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    return next;
  }

  /** goal stop：RUNNING → PAUSED；官方 goal/stop（只停 loop，会话保留可 resume） */
  async goalStop(): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.RUNNING], "goal stop");
    const to = validateTransition(s.execution_status, Status.PAUSED);
    if (s.session_id === null) throw new CommandError("无 session_id，先 goal");
    await this.transport.sessionGoalStop({ sessionId: s.session_id });
    this.commitTransition(s.execution_status, to);
    this.facts.append({ type: "goal.stop", at: now() });
    const next = this.state.update({ execution_status: to });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    return next;
  }

  /** goal resume：PAUSED → RUNNING；官方 goal/resume（续跑被 stop 的 loop） */
  async goalResume(): Promise<StateSnapshot> {
    const s = this.state.get();
    this.assertStatus(s.execution_status, [Status.PAUSED], "goal resume");
    const to = validateTransition(s.execution_status, Status.RUNNING);
    if (s.session_id === null) throw new CommandError("无 session_id，先 goal");
    await this.transport.sessionGoalResume({ sessionId: s.session_id });
    this.commitTransition(s.execution_status, to);
    this.facts.append({ type: "goal.resume", at: now() });
    const next = this.state.update({ execution_status: to });
    this.events.emitEngine({ type: "engine.state", from: s.execution_status, to, at: now() });
    return next;
  }

  /** list：读全部被管会话摘要（官方 GET /conversations/search 投影；无副作用） */
  async list(): Promise<ConversationSummary[]> {
    return this.transport.sessionListFull();
  }

  /** sessionEvents：读指定会话历史事件（官方 GET /{id}/events/search 投影——观测面板历史加载；无副作用） */
  async sessionEvents(opts: { sessionId: string; limit?: number }): Promise<unknown[]> {
    return this.transport.sessionEventsSearch(opts);
  }

  /** result：读当前会话最终结论（官方 GET /{id}/agent_final_response；无副作用） */
  async result(): Promise<AgentFinalResponse> {
    const s = this.state.get();
    if (s.session_id === null) throw new CommandError("无 session_id，先 goal/run");
    return this.transport.sessionFinalResponse({ sessionId: s.session_id });
  }

  // -------------------------------------------------------------------------
  // 事件消费（§9.3 交互循环基础投影）
  // -------------------------------------------------------------------------

  private handleTransportEvent(ev: TransportEvent): void {
    // 会话隔离（plan 20 🔴-1）：sessionOps 直通的任意会话事件（judge 等）带 sessionId 标签——
    // 非被管会话事件一律丢弃（防 Fact 日志混入 + RUNNING→FINISHED 状态误翻转）。无标签 = 兼容
    const mine = this.state.get().session_id;
    if (ev.sessionId !== undefined && ev.sessionId !== mine) return;
    switch (ev.kind) {
      case "tool_call_start":
        this.phase.assertCanEmitSignal();
        this.events.emitSignal({
          type: "signal.tool_progress",
          tool_call_id: ev.tool_call_id,
        });
        break;
      case "tool_call_progress":
        this.phase.assertCanEmitSignal();
        this.events.emitSignal({
          type: "signal.tool_progress",
          tool_call_id: ev.tool_call_id,
          raw_output: ev.raw_output,
        });
        break;
      case "tool_call_terminal":
        this.phase.assertCanCommit();
        this.facts.append({
          type: "tool_call",
          tool_call_id: ev.tool_call_id,
          tool_name: ev.tool_name,
          status: ev.status,
          raw_output: ev.raw_output,
          at: now(),
        });
        this.events.emitEngine({
          type: "engine.tool_call",
          tool_call_id: ev.tool_call_id,
          tool_name: ev.tool_name,
          status: ev.status,
          raw_output: ev.raw_output,
          ...(ev.no_progress !== undefined ? { no_progress: ev.no_progress } : {}),
          ...(ev.errorSource !== undefined ? { errorSource: ev.errorSource } : {}),
          ...(ev.errorMessage !== undefined ? { errorMessage: ev.errorMessage } : {}),
        });
        break;
      case "usage":
        this.phase.assertCanEmitSignal();
        this.events.emitSignal({
          type: "signal.usage",
          inputTokens: ev.inputTokens,
          outputTokens: ev.outputTokens,
        });
        break;
      case "agent_message_chunk":
        // 透传（定位修正）：升级声明解析（escalate）上移消费方，适配层原样 emit
        this.events.emitEngine({
          type: "engine.agent_message",
          text: ev.text,
        });
        break;
      case "thought_chunk":
        // 透传（plan 19）：大脑思考增量（壳 StreamingDeltaEvent.reasoning_content）原样
        // emit，消费方（观测/复盘）按需消费——思考是否产出取决于 kimi 模型，非每次都有
        this.phase.assertCanEmitSignal();
        this.events.emitEngine({
          type: "engine.agent_thought",
          text: ev.text,
        });
        break;
      case "request_permission":
        // 透传（定位修正）：审批决策上移消费方（ToolStateTracker），适配层原样 emit
        this.phase.assertCanCommit();
        this.events.emitEngine({
          type: "engine.request_permission",
          tool_call_id: ev.tool_call_id,
          tool_name: ev.tool_name,
          ...(ev.raw_input !== undefined ? { raw_input: ev.raw_input } : {}),
        });
        break;
      case "observation":
        // 透传（定位修正）：observation（finish 工具结果载体）原样 emit，消费方判定
        this.phase.assertCanCommit();
        this.events.emitEngine({
          type: "engine.observation",
          tool_name: ev.tool_name,
          text: ev.text,
        });
        break;
      case "state_update":
        // D-T-4 状态同步（落地镜像）：壳会话状态（agent-server 的 execution_status）——
        // 大脑完成（finished）→ 镜像进 engine.state（RUNNING → FINISHED，状态机合法边）。
        // 原设计"消费方镜像"无实际消费方（cli/serve 裸 client）——client 作为最简消费方落地；
        // 同时保留 engine.state_update 透传（消费方仍可订阅原始状态）。
        this.phase.assertCanCommit();
        if (String(ev.status) === "finished") {
          const st = this.state.get();
          if (st.execution_status === Status.RUNNING) {
            this.commitTransition(st.execution_status, Status.FINISHED);
            this.state.update({ execution_status: Status.FINISHED });
            this.events.emitEngine({
              type: "engine.state",
              from: st.execution_status,
              to: Status.FINISHED,
              at: now(),
            });
          }
        }
        this.events.emitEngine({
          type: "engine.state_update",
          status: String(ev.status),
          ...(ev.at !== undefined ? { at: ev.at } : {}),
        });
        break;
    }
  }


  // -------------------------------------------------------------------------
  // 内部：写路径（design §5.4.4）
  // -------------------------------------------------------------------------

  private assertStatus(
    current: ExecutionStatus,
    allowed: ExecutionStatus[],
    command: string,
  ): void {
    if (!allowed.includes(current)) {
      throw new CommandError(`${command} 要求状态 ∈ [${allowed.join("/")}]，当前 ${current}`);
    }
  }

  private commitTransition(from: ExecutionStatus, to: ExecutionStatus): void {
    this.phase.assertCanCommit();
    this.facts.append({ type: "state.transition", from, to, at: now() });
  }
}

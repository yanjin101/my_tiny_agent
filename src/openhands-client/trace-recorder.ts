// =============================================================================
// openhand_service/trace-recorder.ts — 壳内小脑链路 trace 记录端（design trace.md「壳内小脑链路记录端」）
// 订阅 OpenHandsClient 事件流（engine.* / signal.*）→ 配对 run/tool span →
// 落盘 .mypi/traces/conversations/conversation-<sessionId>.jsonl（与内部 hook 同 Span 格式，消费端无感）。
//
// 设计要点（designs/trace.md 决策 5/6/7）：
// - 只消费 OpenHandsClient 事件投影，不碰 Transport 层（InMemory/OpenHands 均可记录）
// - 失败隔离：任何错误只 warn 不冒泡（不改变壳控制面/agent loop）
// - 事件缺失容忍：terminal 无 start → 孤儿 tool span；start 无 terminal → 留 pending
// - 命名对齐：根 span kind/name = run（壳会话一次 run()，交互级，对齐 openhands-sdk）；
//   traceId 前缀 conversation-（由 computer-use- 改名）
// =============================================================================

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import type { OpenHandsClient } from "./commands.ts";
import { Status, type EngineEvent, type SignalEvent } from "./types.ts";

/** 落盘 span 结构（字段对齐 built-in-cli/trace/src/types.ts——消费端是格式事实源，业务层不 import CLI 实现） */
export interface TraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: "run" | "round" | "llm" | "tool" | "internal";
  startedAt: number;
  endedAt?: number;
  duration?: number;
  status: "ok" | "error" | "pending";
  errorMessage?: string;
  attrs: Record<string, unknown>;
}

/** 进行中的 tool span 上下文（配对外挂，不落盘） */
interface ToolSpanCtx {
  span: TraceSpan;
}

export interface TraceRecorderOptions {
  /** 事件源：OpenHandsClient（recorder 只订阅其事件投影） */
  client: OpenHandsClient;
  /** traces 子目录（调用方注入；默认应为 .mypi/traces/conversations/——落盘 conversations/conversation-<sessionId>.jsonl） */
  dir: string;
  /** workflow 版本（如 "v2"）——复盘按版本聚合耗时；不注入则不写该字段（向后兼容） */
  workflowVersion?: string;
}

/** 解析 traceId：conversation-<sessionId>；sessionId 为 null 时 fallback anonymous */
function traceIdFor(sessionId: string | null | undefined): string {
  return `conversation-${sessionId ?? "anonymous"}`;
}

export class TraceRecorder {
  private readonly client: OpenHandsClient;
  private readonly dir: string;
  private readonly workflowVersion: string | undefined;
  /** span 递增序号（进程内唯一，前缀 = 进程启动随机段——防跨进程重启同文件 spanId 碰撞） */
  private spanSeq = 0;
  /** 进程启动随机段：重启后前缀变化 → 同一 trace 文件内 spanId 不重复（消费端 Map<spanId> 去重防覆盖） */
  private readonly spanRunPrefix = Math.random().toString(36).slice(2, 8);
  /** 当前 run 根 span（null = 无活动 run；一次 run 一个） */
  private runSpan: TraceSpan | null = null;
  /** 进行中 tool span：tool_call_id → ctx（terminal 事件配对关闭） */
  private tools = new Map<string, ToolSpanCtx>();
  /** 本次 run 的工具错误计数（isError terminal）——写 run attrs.errHits（HTML 结论卡片醒目） */
  private errHits = 0;
  /** engine.output 收尾结论（finish 命令）——写 run attrs.conclusion；null = 未捕获显式结论 */
  private pendingConclusion: string | null = null;
  /** 关根已调度（防重复调度——FINISHED + state_update 双事件只关一次） */
  private closeScheduled = false;
  private unsubscribers: Array<() => void> = [];

  constructor(options: TraceRecorderOptions) {
    this.client = options.client;
    this.dir = options.dir;
    this.workflowVersion = options.workflowVersion;
    this.unsubscribers.push(this.client.onEngine((ev) => this.onEngine(ev)));
    this.unsubscribers.push(this.client.onSignal((ev) => this.onSignal(ev)));
  }

  /** 注销订阅（serve close / 测试清理时调用）——先 flush 进行中 span（RUNNING 中 dispose 不丢已开 span） */
  dispose(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    // flush：进行中 run 根 + tool span 一并关闭（pending 落盘，防 RUNNING 中 close 整段丢失）
    this.closeRun();
  }

  // -------------------------------------------------------------------------
  // 事件处理（全部 try/catch——失败只 warn，不冒泡）
  // -------------------------------------------------------------------------

  private onEngine(ev: EngineEvent): void {
    try {
      switch (ev.type) {
        case "engine.state":
          this.onState(ev);
          break;
        case "engine.state_update":
          // 壳会话状态同步（D-T-4 透传，agent-server 的 execution_status）——大脑完成（finished）时关 run 根
          // （消费方状态镜像未落地，recorder 直接消费透传事件，不依赖 client 状态机同步）
          if (String(ev.status) === "finished") this.scheduleCloseRun();
          break;
        case "engine.tool_call":
          this.onToolCallTerminal(ev);
          break;
        case "engine.upgrade":
          this.onUpgrade(ev);
          break;
        case "engine.output":
          // 任务收尾结论（finish 命令）→ run attrs.conclusion（HTML 结论卡片渲染源）
          this.pendingConclusion = `${ev.status}${ev.detail !== undefined ? `: ${ev.detail}` : ""}`;
          break;
        case "engine.stage_report":
          // stage_report 不落 span（run attrs.stage 已含阶段）；无独立 span
      }
    } catch (e) {
      console.warn(`[trace-recorder] engine 事件处理失败: ${String(e)}`);
    }
  }

  private onSignal(ev: SignalEvent): void {
    try {
      switch (ev.type) {
        case "signal.tool_progress":
          this.onToolProgress(ev);
          break;
        // signal.usage / signal.activity：不落 span
      }
    } catch (e) {
      console.warn(`[trace-recorder] signal 事件处理失败: ${String(e)}`);
    }
  }

  /** engine.state：RUNNING 开 run 根；FINISHED/IDLE 关根（延迟到同步块结束——finish 先 emit state 再 emit output，同步关会丢结论） */
  private onState(ev: EngineEvent & { type: "engine.state" }): void {
    if (ev.to === Status.RUNNING) {
      if (this.runSpan === null) this.openRun();
      // run 已存在（resume 续跑）→ 保持同一根 span，不开新
      return;
    }
    if (ev.to === Status.FINISHED || ev.to === Status.IDLE) {
      this.scheduleCloseRun();
    }
  }

  /** 延迟关根：同一同步块内先收 engine.output（收尾结论），再关根落盘 */
  private scheduleCloseRun(): void {
    if (this.closeScheduled) return;
    this.closeScheduled = true;
    queueMicrotask(() => {
      this.closeScheduled = false;
      this.closeRun();
    });
  }

  /** signal.tool_progress：无该 tool_call_id → 开 tool span（start）；已有 → progress 更新（幂等） */
  private onToolProgress(ev: SignalEvent & { type: "signal.tool_progress" }): void {
    if (this.runSpan === null) return; // 无活动 run，忽略（壳外噪声）
    if (this.tools.has(ev.tool_call_id)) return; // 已有进行中 span（progress 事件），不重开
    const span = this.openSpan("tool.exec", "tool", {
      parent: this.runSpan.spanId,
      attrs: { toolName: "", tool_call_id: ev.tool_call_id },
    });
    this.tools.set(ev.tool_call_id, { span });
    this.runSpan.attrs.toolCount = ((this.runSpan.attrs.toolCount as number | undefined) ?? 0) + 1;
  }

  /** engine.tool_call（terminal）：按 tool_call_id 配对关闭；无 start → 孤儿 span */
  private onToolCallTerminal(ev: EngineEvent & { type: "engine.tool_call" }): void {
    const ctx = this.tools.get(ev.tool_call_id);
    const base: Record<string, unknown> = ctx?.span.attrs ?? {};
    const attrs: Record<string, unknown> = { ...base, toolName: ev.tool_name, ...terminalAttrs(ev) };
    const isError = attrs.isError === true;
    if (isError) this.errHits++; // 工具错误计数（结论卡片 errHits 醒目）
    if (ctx === undefined) {
      // 孤儿：无 start 的 terminal（如进程重启后半程事件）→ 补一个孤儿 tool span 落盘
      const span = this.openSpan("tool.exec", "tool", {
        parent: this.runSpan?.spanId,
        attrs: { tool_call_id: ev.tool_call_id, ...attrs },
      });
      this.closeSpan(span, { tool_call_id: ev.tool_call_id, ...attrs }, isError ? "error" : "ok");
      return;
    }
    this.tools.delete(ev.tool_call_id);
    this.closeSpan(ctx.span, attrs, isError ? "error" : "ok");
  }

  /** engine.upgrade：记录到 run attrs.upgrades[]（升级声明，决策载荷） */
  private onUpgrade(ev: EngineEvent & { type: "engine.upgrade" }): void {
    if (this.runSpan === null) return;
    const upgrades = (this.runSpan.attrs.upgrades as unknown[] | undefined) ?? [];
    upgrades.push({
      level: ev.level,
      state: ev.state,
      reason: ev.reason,
      ...(ev.stage !== undefined ? { stage: ev.stage } : {}),
    });
    this.runSpan.attrs.upgrades = upgrades;
  }

  // -------------------------------------------------------------------------
  // span 生命周期
  // -------------------------------------------------------------------------

  private openRun(): void {
    const snap = this.client.status();
    const attrs: Record<string, unknown> = {
      subagentType: "kimi-acp",
      ...(snap.workflow_ref !== null ? { workflowRef: snap.workflow_ref } : {}),
      ...(this.workflowVersion !== undefined ? { workflowVersion: this.workflowVersion } : {}),
      toolCount: 0,
    };
    if (snap.stage !== null) attrs.stage = snap.stage;
    this.errHits = 0; // 新 run 重置工具错误计数
    this.pendingConclusion = null; // 新 run 重置结论
    this.runSpan = this.openSpan("run", "run", { attrs });
  }

  private closeRun(): void {
    if (this.runSpan === null) return;
    const span = this.runSpan;
    this.runSpan = null;
    // 收尾：所有未关闭 tool span 一并关闭为 pending（防残留）
    for (const [, ctx] of this.tools) {
      this.closeSpan(ctx.span, { ...ctx.span.attrs }, "pending");
    }
    this.tools.clear();
    const toolCount = span.attrs.toolCount as number;
    const attrs: Record<string, unknown> = { ...span.attrs, toolCount };
    // 结论卡片：engine.output 收尾结论；无显式结论 → 兜底（避免结论卡片恒空）
    if (this.pendingConclusion !== null) attrs.conclusion = this.pendingConclusion;
    else attrs.conclusion = "完成（无显式收尾结论——finish 命令未调用或结论缺失）";
    if (this.errHits > 0) attrs.errHits = this.errHits;
    this.closeSpan(span, attrs, this.errHits > 0 ? "error" : "ok");
  }

  // -------------------------------------------------------------------------
  // 底层：openSpan / closeSpan / writeSpan
  // -------------------------------------------------------------------------

  /** 开启 span（递归父链由 parentSpanId 表达）——不落盘，closeSpan 时写 */
  private openSpan(
    name: string,
    kind: TraceSpan["kind"],
    opts: { parent?: string; attrs: Record<string, unknown> },
  ): TraceSpan {
    const snap = this.client.status();
    const span: TraceSpan = {
      traceId: traceIdFor(snap.session_id),
      spanId: `${this.spanRunPrefix}-${String(++this.spanSeq).padStart(4, "0")}`,
      ...(opts.parent !== undefined ? { parentSpanId: opts.parent } : {}),
      name,
      kind,
      startedAt: Date.now(),
      status: "pending",
      attrs: { ...opts.attrs },
    };
    return span;
  }

  /** 结束 span：补 endedAt/duration/status，落盘（不可变写入） */
  private closeSpan(span: TraceSpan, attrs: Record<string, unknown>, status: TraceSpan["status"]): void {
    if (span.endedAt !== undefined) return; // 防重复 end
    span.attrs = attrs;
    span.endedAt = Date.now();
    span.duration = span.endedAt - span.startedAt;
    span.status = status;
    if (status === "error") {
      span.errorMessage = typeof attrs.errorMessage === "string" ? attrs.errorMessage : undefined;
    }
    this.writeSpan(span);
  }

  /** 落盘 span：单 JSONL 追加一行（pi 范式——一次读全量，读时容错坏行） */
  private writeSpan(span: TraceSpan): void {
    try {
      const file = join(this.dir, `${span.traceId}.jsonl`);
      try {
        mkdirSync(this.dir, { recursive: true });
      } catch (e) {
        // 并发容错：recursive mkdir 在 Windows/并发场景可能抛 EEXIST（file already exists）
        // ——目录已存在即视为就绪（坑：trace-recorder mkdir EEXIST，2026-08-12 测试暴露）
        if (!(e as NodeJS.ErrnoException)?.code || (e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      appendFileSync(file, JSON.stringify(span) + "\n", "utf-8");
    } catch (err) {
      console.warn(`[trace-recorder] span 写入失败: ${String(err)}`);
    }
  }
}

/** terminal 事件 → span attrs（resultPreview/isError/duration 决策载荷） */
function terminalAttrs(ev: EngineEvent & { type: "engine.tool_call" }): Record<string, unknown> {
  const isError = ev.status === "error" || ev.status === "failed";
  return {
    isError,
    status: ev.status,
    ...(isError ? { errorMessage: ev.raw_output ?? ev.status } : {}),
    resultPreview: truncate(ev.raw_output ?? "", 200),
  };
}

function truncate(s: string, max: number): string {
  if (typeof s !== "string") return s;
  return s.length > max ? s.slice(0, max) + `…(${s.length} chars)` : s;
}

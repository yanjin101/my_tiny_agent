// =============================================================================
// src/openhands-client/tool-state-tracker.ts — 消费方判定层（ToolStateTracker）
// 定位（2026-08-08 定位修正）：判定权在消费方——本模块订阅 OpenHandsClient 事件流，
// 做工具状态判定（no_progress 计数 / escalate 解析 / 审批决策 / 错误源分流），
// 结果写工具状态文件（{root}/.mypi/tools/<tool>/，Agent 级分区，跨 session 存活）。
// 适配层（openhands-client）只透传事件，不判定。
//
// Scope：实例 = call 级（随一次 run 实例化，dispose 退订即弃）；判定状态（noProgressStreak）
// 持久化在 state.json（Agent 级文件，跨 run 保留——工具状态不随 session 销毁，模式 = goal_memory）。
// 工具状态文件 = Agent 级（keyed by 工具名，跨 session 存活）。
// =============================================================================

import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { EngineEvent, ITransport } from "./types.ts";
import type { OpenHandsClient } from "./commands.ts";

// ---------------------------------------------------------------------------
// 工具状态文件（Agent 级分区，{root}/.mypi/tools/<tool>/）
// ---------------------------------------------------------------------------

/** 工具运行状态（state.json 内容） */
export interface ToolState {
  /** 工具名 */
  tool: string;
  /** no_progress 连续计数（跨调用累积；run 间是否保留由消费方策略决定） */
  noProgressStreak: number;
  /** 最近调用时间戳 */
  lastCalledAt: string | null;
  /** 最近调用结果（success/error/transport_error） */
  lastStatus: string | null;
  /** errHits（感知解析错误命中） */
  errHits: number;
  /** 踩坑条数 */
  pitfallCount: number;
}

/** 工具状态存储（Agent 级分区，keyed by 工具名） */
export class ToolStateStore {
  readonly rootDir: string; // {root}/.mypi/tools

  constructor(rootDir: string) {
    this.rootDir = rootDir;
  }

  private dirFor(tool: string): string {
    return join(this.rootDir, sanitizeToolName(tool));
  }

  private fileFor(tool: string): string {
    return join(this.dirFor(tool), "state.json");
  }

  /** 读工具状态（无则返回默认） */
  read(tool: string): ToolState {
    const file = this.fileFor(tool);
    try {
      const parsed = JSON.parse(readFileSync(file, "utf-8")) as ToolState;
      if (parsed && typeof parsed.tool === "string") return parsed;
    } catch {
      // 损坏/缺失 → 默认
    }
    return {
      tool,
      noProgressStreak: 0,
      lastCalledAt: null,
      lastStatus: null,
      errHits: 0,
      pitfallCount: 0,
    };
  }

  /** 写工具状态（自动建目录） */
  write(state: ToolState): void {
    mkdirSync(this.dirFor(state.tool), { recursive: true });
    writeFileSync(this.fileFor(state.tool), JSON.stringify(state, null, 2) + "\n", "utf-8");
  }

  /** 追加踩坑记录（pitfalls.md——模式 = 大脑 goal_memory/pitfalls.md） */
  appendPitfall(tool: string, entry: { module?: string; input?: string; output: string; rootCause?: string; fix?: string }): void {
    const dir = this.dirFor(tool);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "pitfalls.md");
    const line = [
      "",
      `## 踩坑 ${new Date().toISOString()}`,
      entry.module ? `- **模块**：${entry.module}` : "",
      entry.input ? `- **输入**：${entry.input}` : "",
      `- **输出问题**：${entry.output}`,
      entry.rootCause ? `- **根因**：${entry.rootCause}` : "",
      entry.fix ? `- **修复**：${entry.fix}` : "",
      "",
    ].filter(Boolean).join("\n");
    writeFileSync(file, (existsSync(file) ? readFileSync(file, "utf-8") : "") + line, "utf-8");
    // 更新 state.json 的 pitfallCount
    const st = this.read(tool);
    st.pitfallCount += 1;
    this.write(st);
  }

  /** 追加复盘（audits/——模式 = 大脑 goal_memory/audits/） */
  appendAudit(tool: string, content: string): void {
    const dir = join(this.dirFor(tool), "audits");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${new Date().toISOString().slice(0, 10)}.md`);
    writeFileSync(file, content + "\n", "utf-8");
  }
}

/** 工具名清洗（防路径穿越：只留 [a-z0-9_-]） */
function sanitizeToolName(tool: string): string {
  const cleaned = tool.replace(/[^a-z0-9_-]/gi, "_");
  if (cleaned.length === 0) return "unknown";
  return cleaned;
}

// ---------------------------------------------------------------------------
// ToolStateTracker（消费方判定，call 级）
// ---------------------------------------------------------------------------

export interface ToolStateTrackerOptions {
  /** 工具状态根目录（{root}/.mypi/tools） */
  toolsDir: string;
  /** 审批白名单前缀（匹配 → approve_always；否则 reject）——当前仅两路，escalate 升级由消费方 hooks 处理 */
  allowPrefixes?: string[];
  /** no_progress 触发 STUCK 的连续次数（默认 3） */
  stuckThreshold?: number;
  /** 可选：审批拒绝时调用（默认经 transport.approvePermission） */
  transport?: ITransport;
}

/** 判定结果回调（消费方接入点：驱动 client 命令） */
export interface ToolStateTrackerHooks {
  /** 判定需升级（escalate）→ 消费方调 client.escalate() */
  onEscalate?: (info: { level: 1 | 2 | 3; reason: string; stage?: string; context?: string }) => void;
  /** 判定 STUCK → 消费方调 client.notifyStuck() */
  onStuck?: (reason: string) => void;
}

/**
 * ToolStateTracker — 消费方工具状态判定器（call 级）。
 * 订阅 client 事件流，做三层判定：
 *   1. no_progress 计数 → 连续 N 次 → onStuck（消费方驱动 client.notifyStuck）
 *   2. escalate 解析（小脑文本 engine.agent_message 中的 {"type":"escalate",...}）→ onEscalate
 *   3. 审批决策（engine.request_permission）→ 白名单 approve / 非白 reject（经 transport）
 * 工具调用结果（engine.tool_call）按错误源分流写工具状态文件。
 */
export class ToolStateTracker {
  private readonly client: OpenHandsClient;
  private readonly store: ToolStateStore;
  private readonly stuckThreshold: number;
  private readonly allowPrefixes: string[];
  private readonly transport?: ITransport;
  private readonly hooks: ToolStateTrackerHooks;
  private readonly unsubscribers: Array<() => void> = [];

  constructor(client: OpenHandsClient, options: ToolStateTrackerOptions, hooks: ToolStateTrackerHooks = {}) {
    this.client = client;
    this.store = new ToolStateStore(options.toolsDir);
    this.stuckThreshold = options.stuckThreshold ?? 3;
    this.allowPrefixes = options.allowPrefixes ?? [];
    this.transport = options.transport;
    this.hooks = hooks;
    this.unsubscribers.push(client.onEngine((ev) => this.onEngine(ev)));
  }

  /** 注销订阅（call 级结束） */
  dispose(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers.length = 0;
  }

  private onEngine(ev: EngineEvent): void {
    switch (ev.type) {
      case "engine.tool_call":
        this.onToolCall(ev);
        break;
      case "engine.agent_message":
        this.onAgentMessage(ev.text);
        break;
      case "engine.request_permission":
        this.onRequestPermission(ev);
        break;
    }
  }

  /** 工具调用结果：按错误源分流写工具状态文件 */
  private onToolCall(ev: Extract<EngineEvent, { type: "engine.tool_call" }>): void {
    const st = this.store.read(ev.tool_name);
    st.lastCalledAt = new Date().toISOString();
    // 错误源分流：transport（调用层失败）vs tool（返回内容含错）vs 正常
    if (ev.errorSource === "transport") {
      st.lastStatus = "transport_error";
      // 调用层失败不算工具踩坑（transport 故障），不 appendPitfall——记录状态即可
      // 预留语义（2026-08-08）：真实 transport 调用层失败走命令 catch（throw），不进事件流；
      // 本分支供未来"transport 把异常转 terminal 事件"的形态使用
      this.store.write(st);
      return;
    }
    if (ev.errorSource === "tool" || ev.status === "error") {
      st.lastStatus = "error";
      st.noProgressStreak = 0; // 失败 → no_progress 清零
      // appendPitfall 内部更新 pitfallCount 并 write；随后用最新 st（重新读）合并首次 st 的 lastCalledAt
      this.store.appendPitfall(ev.tool_name, {
        module: "openhands-client/tool-state-tracker",
        input: ev.tool_call_id,
        output: `工具返回错误（status=${ev.status}）${ev.errorMessage ? `：${ev.errorMessage}` : ""}`,
      });
      const latest = this.store.read(ev.tool_name); // 含 appendPitfall 后的 pitfallCount
      latest.lastCalledAt = st.lastCalledAt; // 继承首次 read 的 lastCalledAt（appendPitfall 内部 write 用旧值覆盖过）
      latest.lastStatus = "error";
      latest.noProgressStreak = 0;
      this.store.write(latest);
      return;
    }
    st.lastStatus = "success";
    // no_progress 判定（消费方，2026-08-08）：连续 N 次 no_progress → onStuck（消费方驱动 client.notifyStuck）
    if (ev.no_progress === true) {
      st.noProgressStreak += 1;
      if (st.noProgressStreak >= this.stuckThreshold) {
        st.noProgressStreak = 0; // 触发后重置防重复
        this.hooks.onStuck?.(`no_progress：连续 ${this.stuckThreshold} 次感知内容相同（程序化检测，LLM 无法绕过）`);
      }
    } else {
      st.noProgressStreak = 0; // 有进展 → 清零
    }
    this.store.write(st);
  }

  /** 小脑文本：解析 escalate 声明 → onEscalate（消费方驱动 client.escalate） */
  private onAgentMessage(text: string): void {
    const escalate = tryExtractEscalate(text);
    if (escalate !== null) {
      this.hooks.onEscalate?.({
        level: escalate.level as 1 | 2 | 3,
        reason: typeof escalate.reason === "string" ? escalate.reason : "升级声明",
        ...(typeof escalate.stage === "string" ? { stage: escalate.stage } : {}),
        ...(typeof escalate.context === "string" ? { context: escalate.context } : {}),
      });
    }
  }

  /** 审批决策：白名单 approve_always / 非白 reject（适配层透传，判定在此） */
  private onRequestPermission(ev: Extract<EngineEvent, { type: "engine.request_permission" }>): void {
    if (!this.transport) return; // 无 transport 注入则消费方自行处理
    const sessionId = this.client.status().session_id;
    if (sessionId === null) return; // 无会话不审批
    const isAllow = this.allowPrefixes.some((p) => ev.tool_name.startsWith(p));
    void this.transport.approvePermission({
      sessionId,
      toolCallId: ev.tool_call_id,
      decision: isAllow ? "approve_always" : "reject",
    });
  }
}

/** 从小脑文本提取 `{"type":"escalate",...}` JSON（方案 A：升级声明在小脑回复文本内） */
function tryExtractEscalate(
  text: string,
): { level?: unknown; reason?: unknown; stage?: unknown; context?: unknown } | null {
  const idx = text.indexOf(`"type":"escalate"`);
  if (idx < 0) return null;
  const start = text.lastIndexOf("{", idx);
  if (start < 0) return null;
  const end = text.indexOf("}", idx);
  if (end < 0 || end < start) return null;
  const slice = text.slice(start, end + 1);
  try {
    const parsed = JSON.parse(slice) as {
      type?: string;
      level?: unknown;
      reason?: unknown;
      stage?: unknown;
      context?: unknown;
    };
    if (parsed.type !== "escalate") return null;
    return {
      level: parsed.level,
      reason: parsed.reason,
      stage: parsed.stage,
      context: parsed.context,
    };
  } catch {
    return null;
  }
}

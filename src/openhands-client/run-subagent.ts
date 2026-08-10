// =============================================================================
// src/openhands-client/run-subagent.ts — 通用 subagent 调用骨架（subagent-bridge）
// 定位：把 judge 机制的会话管理（spawn/resume + 任务书注入 + 轮询结论 + 输出读取）
// 抽象为通用骨架——judge 命令 = 验证配置（trace 证据 + verdict 解析留在 judge）；
// serve 监督端点 = 监督配置（监督任务书 + 提醒解析留在 serve）。
// 复用边界：不重复实现会话管理/轮询；判定逻辑（verdict/提醒语义）留在各消费方。
// 消费方：src/openhands-cli/commands/judge.ts（验证）/ src/openhands-serve/serve.ts（监督端点）
// =============================================================================

import { Status, type SessionOps } from "./types.ts";

/** runSubagent 错误码（serve 监督端点透传 ERR_SUBAGENT_BRIDGE_*；消费方可按需映射） */
export const SUBAGENT_BRIDGE_ERROR_CODES = {
  /** 会话 spawn 失败（newSession 抛错） */
  SPAWN: "ERR_SUBAGENT_BRIDGE_SPAWN",
  /** 任务书注入失败（sendMessage 抛错） */
  SEND: "ERR_SUBAGENT_BRIDGE_SEND",
  /** 轮询超时（有界超时未产出结论） */
  TIMEOUT: "ERR_SUBAGENT_BRIDGE_TIMEOUT",
  /** 终态非 finished（error/stuck/deleting 等——提前返回，不空等满 timeout） */
  SESSION_ERROR: "ERR_SUBAGENT_BRIDGE_SESSION_ERROR",
  /** 轮询中途传输错误（status()/finalResponse() 抛错统一归类——💭-9 处置，不再原样透传） */
  TRANSPORT: "ERR_SUBAGENT_BRIDGE_TRANSPORT",
} as const;

export type SubagentBridgeErrorCode =
  (typeof SUBAGENT_BRIDGE_ERROR_CODES)[keyof typeof SUBAGENT_BRIDGE_ERROR_CODES];

/** runSubagent 错误（带 code/sessionId/status——消费方按需映射，如 judge 映射回 ERR_JUDGE_*） */
export class SubagentBridgeError extends Error {
  readonly code: SubagentBridgeErrorCode;
  readonly sessionId?: string;
  readonly status?: string;

  constructor(
    code: SubagentBridgeErrorCode,
    message: string,
    opts?: { sessionId?: string; status?: string },
  ) {
    super(message);
    this.name = "SubagentBridgeError";
    this.code = code;
    if (opts?.sessionId !== undefined) this.sessionId = opts.sessionId;
    if (opts?.status !== undefined) this.status = opts.status;
  }
}

export interface RunSubagentOptions {
  /** 复用会话 id（给 → resume 直通 sendMessage，历史累积；无 → newSession spawn） */
  sessionId?: string;
  /** 任务书（subagent 要执行的 prompt——消费方组装） */
  task: string;
  /** 等结论超时（毫秒，默认 300_000 = 5min） */
  timeoutMs?: number;
  /** spawn 时的工作目录（newSession cwd；复用会话忽略） */
  cwd?: string;
}

export interface RunSubagentResult {
  /** subagent 最终输出（finalResponse.response——消费方解析语义，如 verdict/提醒文本） */
  output: string;
  /** 实际使用的会话 id（spawn 或复用） */
  sessionId: string;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 非终态白名单（对齐 judge 现有轮询语义）：spawn 后消息处理前状态短暂 idle，非终态——
 *  白名单内探测 finalResponse（服务器任务完成可能标 idle 而非 finished，非空 = 已产出最终响应）；
 *  终态非 finished（error/stuck/deleting 等）不在白名单 → 提前返回，不空等满 timeout。
 *  🟡-3 处置：8 态枚举无 "waiting"，真实值 = Status.WAITING（"waiting_for_confirmation"——
 *  可恢复非终态，旧字面量 "waiting" 不在枚举 → 可恢复会话被误判终态抛 SESSION_ERROR）。 */
const NON_TERMINAL: ReadonlySet<string> = new Set([
  Status.RUNNING,
  Status.PAUSED,
  Status.WAITING,
  Status.IDLE,
]);

/** 传输调用包装（💭-9 处置）：轮询中途 status()/finalResponse() 抛错统一归
 *  ERR_SUBAGENT_BRIDGE_TRANSPORT（消费方按 .code 映射，不吞原始错误信息） */
async function wrapTransport<T>(sid: string, action: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw new SubagentBridgeError(
      SUBAGENT_BRIDGE_ERROR_CODES.TRANSPORT,
      `subagent 会话 ${sid} ${action}: ${e instanceof Error ? e.message : String(e)}`,
      { sessionId: sid },
    );
  }
}

/**
 * 通用 subagent 调用骨架：无 sessionId → newSession（spawn）；有 → 复用（resume）→
 * sendMessage 注入任务书 → 轮询 status 到 finished（有界超时；终态非 finished 提前抛；
 * 白名单内探测 finalResponse 非空即视为完成）→ finalResponse 读最终输出。
 * 判定语义（verdict/提醒）留各消费方，本函数只保证"会话 + 任务书 + 结论"。
 * 🟡-2 防陈旧：复用路径（有 sessionId）sendMessage 前记录既有 finalResponse（prevOutput），
 * 轮询中探测 finalResponse 非空且 ≠ prevOutput 才算本次产出（== 继续轮询，防返回上次结论；
 * 误判等待超时可接受）；spawn 路径（prevOutput 空）无历史，不受影响。
 */
export async function runSubagent(
  sessionOps: SessionOps,
  opts: RunSubagentOptions,
): Promise<RunSubagentResult> {
  const timeoutMs = opts.timeoutMs ?? 300_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new SubagentBridgeError(
      SUBAGENT_BRIDGE_ERROR_CODES.TIMEOUT,
      `subagent 等待超时参数非法: ${timeoutMs}`,
    );
  }

  // 1. 会话：无 sessionId → spawn；有 → 复用（resume 语义 = 直通 sendMessage，kimi 历史累积）
  let sid = opts.sessionId;
  if (sid === undefined || sid.length === 0) {
    try {
      const created = await sessionOps.newSession(opts.cwd !== undefined ? { cwd: opts.cwd } : undefined);
      sid = created.sessionId;
    } catch (e) {
      throw new SubagentBridgeError(
        SUBAGENT_BRIDGE_ERROR_CODES.SPAWN,
        `spawn subagent 会话失败: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  // 2. 注入任务书。复用路径先记录既有 finalResponse（prevOutput）——轮询探测以此为基线：
  //    sendMessage 后会话未翻转（status 仍 finished）或未产出时，历史旧 finalResponse 非空会
  //    被误判"本次已产出"立即 break → 返回上次结论（陈旧）。prevOutput 记录后，探测必须
  //    ≠ prevOutput 才算本次产出（== 则继续轮询，宁等不返回陈旧——误判等待超时可接受）。
  //    spawn 路径（prevOutput 空）无历史，不受影响。
  let prevOutput = "";
  if (opts.sessionId !== undefined && opts.sessionId.length > 0) {
    prevOutput = (
      await wrapTransport(sid, "读取既有输出失败", () => sessionOps.finalResponse(sid))
    ).response;
  }
  try {
    await sessionOps.sendMessage(sid, opts.task);
  } catch (e) {
    throw new SubagentBridgeError(
      SUBAGENT_BRIDGE_ERROR_CODES.SEND,
      `向 subagent 会话 ${sid} 发消息失败: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  // 3. 轮询到 finished（有界超时；终态非 finished 提前抛；白名单内探测 finalResponse 非空
  //    且 ≠ prevOutput 即视为本次产出 break——🟡-2 防陈旧）
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const st = await wrapTransport(sid, "状态查询失败", () => sessionOps.status(sid));
    const sts = st?.executionStatus ?? "";
    if (sts === Status.FINISHED) {
      // finished 防"未翻转"（🟡-2）：复用路径（prevOutput 非空）产出未变化 = 可能是 sendMessage
      // 前遗留的 finished（消息尚未被拾起）→ 继续轮询等翻转；spawn 路径（prevOutput 空）无历史，
      // finished 即本次完成（含空输出——无提醒正常场景）。
      if (prevOutput.length === 0) break;
      const out = (
        await wrapTransport(sid, "读取输出失败", () => sessionOps.finalResponse(sid))
      ).response;
      if (out !== prevOutput) break;
    } else if (!NON_TERMINAL.has(sts) && sts !== "") {
      throw new SubagentBridgeError(
        SUBAGENT_BRIDGE_ERROR_CODES.SESSION_ERROR,
        `subagent 会话 ${sid} 状态 ${sts}（非 finished），未产出结论`,
        { sessionId: sid, status: sts },
      );
    } else if (NON_TERMINAL.has(sts)) {
      const probe = (
        await wrapTransport(sid, "读取输出失败", () => sessionOps.finalResponse(sid))
      ).response;
      // 🟡-2：非空 且 ≠ prevOutput 才算本次产出（== 继续轮询，防陈旧）
      if (probe.length > 0 && probe !== prevOutput) break;
    }
    if (Date.now() > deadline) {
      throw new SubagentBridgeError(
        SUBAGENT_BRIDGE_ERROR_CODES.TIMEOUT,
        `subagent 会话 ${sid} 超时（${timeoutMs}ms）未产出结论`,
        { sessionId: sid },
      );
    }
    await sleep(2000);
  }

  // 4. 读最终输出
  const resp = (
    await wrapTransport(sid, "读取最终输出失败", () => sessionOps.finalResponse(sid))
  ).response;
  return { output: resp, sessionId: sid };
}

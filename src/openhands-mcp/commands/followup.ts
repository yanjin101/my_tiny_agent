// =============================================================================
// src/openhands-mcp/commands/followup.ts — followup 委派命令（followup_start/followup_status）
// 从 src/openhands-tools/steer-mcp/steer-mcp.ts 移入（plan 27，内部托管——openhands-mcp
// 统一工具面，独立 steer-mcp server 8127 停用移除）。2026-08-13 用户拍板改名：
// steer → followup（委派启动语义；steer 语义回归 step 级注入原语，见术语表）。
// 语义（术语表统一：followup mcp = subagent mcp + 委派启动业务逻辑）：
//   followup_start = 异步委派 subagent（spawn/复用壳管控会话 + 注入任务书**即返** task_id
//     = session_id——不等完成，后台执行由壳会话承担；等完成信号由大脑后台 bash 承担，
//     不实现轮询/长轮询——坑 44/53）
//   followup_status = run() 内单次查询（查壳会话 execution_status：finished → output /
//     终态非 finished → error / 未完成 → running，不挂起）
// 后端：ctx.client.sessionOps 直连（openhands-mcp makeClient 已处理
//   OPENHANDS_BASE_URL → OpenHandsTransport / InMemory——复用之，不另建 client）。
// 错误码：缺参 ERR_MISSING_FOLLOWUP_*；spawn/send/传输 SubagentBridgeError 透传
//   （SUBAGENT_BRIDGE_ERROR_CODES，openhands-client 导出，与 judge 同源复用）。
// =============================================================================

import { Status, SubagentBridgeError, SUBAGENT_BRIDGE_ERROR_CODES } from "../../openhands-client/index.ts";
import type { CliCommand } from "../types.ts";
import { err, ok } from "../output.ts";

/** 非终态白名单（对齐 run-subagent.ts 同语义——8 态中可恢复/进行中） */
const SUBAGENT_NON_TERMINAL: ReadonlySet<string> = new Set([
  Status.RUNNING,
  Status.PAUSED,
  Status.WAITING,
  Status.IDLE,
]);

/** 传输调用包装：status()/finalResponse() 抛错统一归 ERR_SUBAGENT_BRIDGE_TRANSPORT（对齐 followup-mcp 骨架） */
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

export function followupCommands(): CliCommand[] {
  return [
    {
      name: "followup_start",
      description:
        "异步委派 subagent（大脑 subagent 委派入口，openhands-mcp 托管 followup mcp）：spawn 壳管控会话（无 session）/ 复用会话（有 session）并注入任务书，**立即返回** task_id（= session_id——壳会话，生命周期归壳管，审批/事件流经壳可观测）。后台执行由壳会话承担。**等完成信号用后台 bash**（Bash(run_in_background=true) 等 notification 注入，kimi run bash 机制——不要自己轮询/长轮询）。参数：task（任务书，必填）、session（复用会话 id，可选）。返回 {task_id, session_id}。",
      params: {
        type: "object",
        properties: {
          task: { type: "string", description: "任务书（subagent 要执行的 prompt）" },
          session: { type: "string", description: "复用会话 id（可选——kimi 历史累积；无则新 spawn）" },
        },
        required: ["task"],
      },
      handler: async (ctx) => {
        const task = (ctx.flags["task"] ?? "").trim();
        if (task.length === 0) return err("ERR_MISSING_FOLLOWUP_TASK", "followup_start: task 必填（任务书）");
        const session = (ctx.flags["session"] ?? "").trim();
        const sessionId = session.length > 0 ? session : undefined;
        const client = ctx.client;
        // spawn/复用 + 注入任务书即返（异步形态——不等完成；等信号由大脑后台 bash 承担）
        let sid = sessionId;
        if (sid === undefined) {
          try {
            const created = await client.sessionOps.newSession();
            sid = created.sessionId;
          } catch (e) {
            throw new SubagentBridgeError(
              SUBAGENT_BRIDGE_ERROR_CODES.SPAWN,
              `spawn subagent 会话失败: ${e instanceof Error ? e.message : String(e)}`,
            );
          }
        }
        try {
          await client.sessionOps.sendMessage(sid, task);
        } catch (e) {
          throw new SubagentBridgeError(
            SUBAGENT_BRIDGE_ERROR_CODES.SEND,
            `向 subagent 会话 ${sid} 发消息失败: ${e instanceof Error ? e.message : String(e)}`,
            { sessionId: sid },
          );
        }
        return ok({ task_id: sid, session_id: sid });
      },
    },
    {
      name: "followup_status",
      description:
        "查询 subagent 状态（run() 内单次查询，**不挂起**）：查壳会话 execution_status——finished → {status:'finished', output}（finalResponse 最终输出）；终态非 finished（error/stuck 等）→ {status:'error'}；未完成 → {status:'running'}。**等完成信号用后台 bash**（Bash(run_in_background=true) 等 notification——一个委派者监督多个执行者）。参数：task_id（followup_start 返回，必填）。返回 {status, output?, session_id}。",
      params: {
        type: "object",
        properties: {
          task_id: { type: "string", description: "followup_start 返回的 task_id（= session_id）" },
        },
        required: ["task_id"],
      },
      handler: async (ctx) => {
        const taskId = (ctx.flags["task_id"] ?? "").trim();
        if (taskId.length === 0) return err("ERR_MISSING_FOLLOWUP_TASK_ID", "followup_status: task_id 必填");
        const sessionOps = ctx.client.sessionOps;
        const st = await wrapTransport(taskId, "状态查询失败", () => sessionOps.status(taskId));
        const sts = st?.executionStatus ?? "";
        if (sts === Status.FINISHED) {
          const resp = await wrapTransport(taskId, "读取最终输出失败", () => sessionOps.finalResponse(taskId));
          return ok({ status: "finished", output: resp.response, session_id: taskId });
        }
        // 终态非 finished（error/stuck/deleting）→ error；未完成（非终态/空状态）→ running
        if (sts !== "" && !SUBAGENT_NON_TERMINAL.has(sts)) {
          return ok({ status: "error", session_id: taskId });
        }
        return ok({ status: "running", session_id: taskId });
      },
    },
  ];
}

// =============================================================================
// src/openhands-mcp/commands/steer.ts — steer_start 运行时纠偏命令（排队式，pit90）
// 语义（plan 53 Step 8 方案 C + pit90 修正）：steer = 运行时纠偏
//   （向 agent 注入消息并唤醒）——**排队式注入**（pit90 双实证：busy 打断 kimi = 必死
//   "(No response from ACP server)" + 0 token，会话报废后续注入无法唤醒；hook 的 injectBrain
//   已有 Step 13 busy 检查，steer 原裸 sendMessage 无保护 → 补排队）：
//   注入前查目标会话 execution_status，RUNNING（busy）→ 等待 IDLE 窗口（≤10s）再注入，
//   不打断；超时放弃报错（大脑应遵守 AWAIT 纪律下发后结束本轮）。
//   普通会话无 goal loop，无 goal/resume 恢复语义（弃 Step 7 的 goalResumeAny 恢复——
//   goal loop task.cancel 传播到进行中 ACP "turn" 会致 agent 不响应、stop-注入-resume 恢复不了，
//   实测 bff66e4a；直接注入 run=true 唤醒恢复 running，实测 c742a29b 为历史 goal 形态参考）。
// 后端：ctx.client.sessionOps 直连（openhands-mcp makeClient 已处理 OPENHANDS_BASE_URL →
//   OpenHandsTransport / InMemory——复用之，不另建 client）。参考 followup.ts 形态
//   （CliCommand 结构 + err/ok + SubagentBridgeError 错误包装）。
// 错误码：缺参 ERR_MISSING_STEER_*；注入失败归 SEND、状态查询失败归 TRANSPORT。
// =============================================================================

import { SubagentBridgeError, SUBAGENT_BRIDGE_ERROR_CODES, Status } from "../../openhands-client/index.ts";
import type { CliCommand } from "../types.ts";
import { err, ok } from "../output.ts";

/** steer 排队式注入（pit90）：busy 等待窗口上限 / 轮询间隔——busy 不打断，等 IDLE 再注入 */
const STEER_BUSY_WAIT_MS = 10_000;
const STEER_BUSY_POLL_MS = 500;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 传输调用包装：status() 抛错统一归 ERR_SUBAGENT_BRIDGE_TRANSPORT（对齐 followup.ts 骨架） */
async function wrapTransport<T>(sid: string, action: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw new SubagentBridgeError(
      SUBAGENT_BRIDGE_ERROR_CODES.TRANSPORT,
      `会话 ${sid} ${action}: ${e instanceof Error ? e.message : String(e)}`,
      { sessionId: sid },
    );
  }
}

export function steerCommands(): CliCommand[] {
  return [
    {
      name: "steer_start",
      description:
        "打断式运行时纠偏（steer）：向指定会话注入消息并唤醒（sendMessage = sessionPrompt run=true——running 打断 supersede / finished 启动新 run，注入即唤醒；方案 C 普通会话无 goal loop，无 goal/resume 恢复语义，历史实测 bff66e4a/c742a29b 为 goal 形态参考）。参数：session（目标会话 id，必填）、content（注入消息，必填）。返回 {injected, status}。",
      params: {
        type: "object",
        properties: {
          session: { type: "string", description: "目标会话 id（向谁注入——如大脑会话）" },
          content: { type: "string", description: "注入消息（决策请求/纠偏指令）" },
        },
        required: ["session", "content"],
      },
      handler: async (ctx) => {
        const session = (ctx.flags["session"] ?? "").trim();
        if (session.length === 0) return err("ERR_MISSING_STEER_SESSION", "steer_start: session 必填（目标会话 id）");
        const content = (ctx.flags["content"] ?? "").trim();
        if (content.length === 0) return err("ERR_MISSING_STEER_CONTENT", "steer_start: content 必填（注入消息）");
        const sessionOps = ctx.client.sessionOps;
        // pit90（双实证）：busy 打断 kimi = 必死（0 token 空完成 "(No response from ACP server)"，
        // 会话报废后续注入无法唤醒）——steer 从"打断式"改"排队式"：注入前查目标会话状态，
        // RUNNING（busy）→ 等待 IDLE 窗口再注入（不打断），超时放弃并报错（大脑不结束本轮 = 违反 AWAIT 纪律）
        const waitStatus = await wrapTransport(session, "状态查询失败", () => sessionOps.status(session));
        const deadline = Date.now() + STEER_BUSY_WAIT_MS;
        while (waitStatus?.executionStatus === Status.RUNNING) {
          if (Date.now() >= deadline) {
            throw new SubagentBridgeError(
              SUBAGENT_BRIDGE_ERROR_CODES.SEND,
              `steer_start: 会话 ${session} 持续 busy（${STEER_BUSY_WAIT_MS}ms 未结束本轮）——注入取消（不打断；大脑应遵守 AWAIT 纪律下发后结束本轮）`,
              { sessionId: session },
            );
          }
          await sleep(STEER_BUSY_POLL_MS);
          // 重查状态（while 条件用同一引用无法更新——循环内重新查询）
          const fresh = await wrapTransport(session, "状态查询失败", () => sessionOps.status(session));
          if (fresh !== undefined) Object.assign(waitStatus, fresh);
        }
        // 注入（此时目标非 RUNNING：IDLE/PAUSED/FINISHED → 干净 run，不触发 supersede 打断）
        try {
          await sessionOps.sendMessage(session, content);
        } catch (e) {
          throw new SubagentBridgeError(
            SUBAGENT_BRIDGE_ERROR_CODES.SEND,
            `向会话 ${session} 注入消息失败: ${e instanceof Error ? e.message : String(e)}`,
            { sessionId: session },
          );
        }
        // 注入后查会话状态（方案 C：普通会话无 goal loop——注入即唤醒，无需 goal/resume 恢复）
        const st = await wrapTransport(session, "状态查询失败", () => sessionOps.status(session));
        const sts = st?.executionStatus ?? "";
        return ok({ injected: true, status: sts });
      },
    },
  ];
}

// =============================================================================
// src/openhands-cli/commands/judgment.ts — 判定/收尾命令（confirm/finish/fork/navigate）
// 双支持：navigate 的 event_id 既可用位置参数（navigate <id>）也可用 --json 键（{"event_id":"..."}）。
// =============================================================================

import type { CliCommand } from "../types.ts";
import { err, ok, snapshotData } from "../output.ts";

export function judgmentCommands(): CliCommand[] {
  return [
    {
      name: "confirm",
      description: "升级确认后续跑（WAITING → RUNNING，approve + resume）",
      params: {
        type: "object",
        properties: {
          instruction: { type: "string", description: "大脑给指令" },
        },
        required: [],
      },
      handler: async (ctx) => {
        const st = await ctx.client.confirm({
          ...(ctx.flags["instruction"] !== undefined ? { instruction: ctx.flags["instruction"] } : {}),
        });
        return ok(snapshotData(st));
      },
    },
    {
      name: "finish",
      description: "中止收尾（STUCK/WAITING → FINISHED）",
      params: {
        type: "object",
        properties: {
          reason: { type: "string", description: "中止原因（默认'大脑决策中止收尾'）" },
        },
        required: [],
      },
      handler: async (ctx) => ok(snapshotData(await ctx.client.finish(ctx.flags["reason"]))),
    },
    {
      name: "fork",
      description: "复制会话到新 id（平行宇宙，STUCK 第三张牌之一）",
      params: {
        type: "object",
        properties: {
          from: { type: "string", description: "事件 id（省略 = 整会话深拷贝）" },
        },
        required: [],
      },
      handler: async (ctx) => {
        const st = await ctx.client.fork({
          ...(ctx.flags["from"] !== undefined ? { fromEventId: ctx.flags["from"] } : {}),
        });
        return ok(snapshotData(st));
      },
    },
    {
      name: "navigate",
      description: "就地回退 HEAD 到事件（STUCK 第三张牌：回退换分支）",
      params: {
        type: "object",
        properties: {
          event_id: { type: "string", description: "目标事件 id（位置参数或 --json 键）" },
        },
        required: ["event_id"],
      },
      handler: async (ctx) => {
        const eventId = ctx.positionals[0] ?? ctx.flags["event_id"];
        if (eventId === undefined || eventId.startsWith("--")) {
          return err("ERR_MISSING_EVENT_ID", "navigate 需要 event_id 参数（位置参数或 --json 键）");
        }
        return ok(snapshotData(await ctx.client.navigate(eventId)));
      },
    },
  ];
}

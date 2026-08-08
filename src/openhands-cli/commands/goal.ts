// =============================================================================
// src/openhands-cli/commands/goal.ts — goal 循环控制 + 查询命令（goal/list/result）
// goal 双支持：action 既可用位置参数（goal start）也可用 --json 键（{"action":"start"}）。
// 语义：官方后台自治 goal 循环（壳驱动小脑反复迭代，objective + max_iterations），
//   goal stop 只停 loop 不删会话（可 resume），result 读最终结论。
// =============================================================================

import type { CliCommand } from "../types.ts";
import { err, ok, snapshotData } from "../output.ts";

export function goalCommands(): CliCommand[] {
  return [
    {
      name: "goal",
      description: "官方 goal 循环控制（start/stop/resume——后台自治 loop，会话保留）",
      params: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["start", "stop", "resume"], description: "goal 操作（位置参数或 --json 键）" },
          objective: { type: "string", description: "goal 目标（start 必带）" },
          "max-iterations": { type: "string", description: "最大迭代轮数（start 可选，官方默认 10）" },
          model: { type: "string", description: "小脑模型（start 时）" },
          mode: { type: "string", description: "小脑 session mode（start 时）" },
          workdir: { type: "string", description: "小脑工作目录（start 时）" },
        },
        required: ["action"],
      },
      handler: async (ctx) => {
        const action = ctx.positionals[0] ?? ctx.flags["action"];
        if (action === undefined || action.startsWith("--")) {
          return err("ERR_MISSING_GOAL_ACTION", "goal 需要 action（start/stop/resume，位置参数或 --json 键）");
        }
        if (action === "start") {
          const objective = ctx.flags["objective"];
          if (objective === undefined || objective.length === 0) {
            return err("ERR_MISSING_GOAL_OBJECTIVE", "goal start 需要 --objective");
          }
          const maxIterations = ctx.flags["max-iterations"];
          if (maxIterations !== undefined && Number.isNaN(Number(maxIterations))) {
            return err("ERR_OPENHANDS_CLI_INVALID_PARAMS", "--max-iterations 必须是数字");
          }
          const st = await ctx.client.goalStart({
            objective,
            ...(maxIterations !== undefined ? { maxIterations: Number(maxIterations) } : {}),
            ...(ctx.flags["model"] !== undefined ? { model: ctx.flags["model"] } : {}),
            ...(ctx.flags["mode"] !== undefined ? { sessionMode: ctx.flags["mode"] } : {}),
            ...(ctx.flags["workdir"] !== undefined ? { workDir: ctx.flags["workdir"] } : {}),
          });
          return ok(snapshotData(st));
        }
        if (action === "stop") {
          return ok(snapshotData(await ctx.client.goalStop()));
        }
        if (action === "resume") {
          return ok(snapshotData(await ctx.client.goalResume()));
        }
        return err("ERR_OPENHANDS_CLI_UNKNOWN_CMD", `goal: 未知 action ${action}（start/stop/resume）`);
      },
    },
    {
      name: "list",
      description: "列出全部被管会话（官方 GET /conversations/search 投影：id/状态/标题）",
      params: { type: "object", properties: {}, required: [] },
      handler: async (ctx) => ok(await ctx.client.list()),
    },
    {
      name: "result",
      description: "读当前会话最终结论（官方 GET /{id}/agent_final_response）",
      params: { type: "object", properties: {}, required: [] },
      handler: async (ctx) => ok(await ctx.client.result()),
    },
  ];
}

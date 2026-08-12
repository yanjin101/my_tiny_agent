// =============================================================================
// src/tools/builtins/computer-use/computer-use.ts — goal_control 内置工具
// ⚠️ 已实现未注册（死代码审查登记，plan 36）——未进 src/index.ts createTools（主 agent 12 工具无它）；
// 「主 agent 只挂 e2e MCP」约束下不注册（goal 观测走 e2e_*）。保留供约束 3 方向评估。
// 主 agent（大脑）经此工具下发目标/控制官方 goal 循环——**goal 命令的封装**
// （plan 27，用户拍板：computer_use 工具 = goal 命令封装，不用保留
// computer_use 名字；serve 移除后主 agent 会话操控入口回归 openhands-mcp）。
// 后端：openhands-mcp service（HTTP JSON API，service manager 托管 8130）——
//   fetch POST {OPENHANDS_MCP_URL}/api/command {name:"goal", args:{action, objective}}。
// 前置：openhands-mcp service 已起（service start / 手动 --http --port 8130）。
// actions：start（下发目标 + objective 必填）/ stop（停循环不删会话，可 resume）/
//   resume（续跑）。
// =============================================================================

import type { Tool } from "../../types/index.ts";

export interface GoalControlArgs {
  /** goal 子操作（start 下发目标 / stop 停循环 / resume 续跑） */
  action: "start" | "stop" | "resume";
  /** goal 目标（start 必填） */
  objective?: string;
  /** 最大迭代轮数（start 可选，官方默认 10） */
  "max-iterations"?: number;
}

function mcpBase(): string {
  return process.env.OPENHANDS_MCP_URL ?? "http://127.0.0.1:8130";
}

export const goalControlTool: Tool<GoalControlArgs, unknown> = {
  name: "goal_control",
  description:
    "下发目标/控制官方 goal 循环（openhands-mcp service 的 goal 命令封装，plan 27）：start（下发 objective 启动后台自治 loop）/ stop（停循环不删会话）/ resume（续跑）。后端 OPENHANDS_MCP_URL（openhands-mcp service，默认 http://127.0.0.1:8130）。前置：openhands-mcp service 已起（service start）。",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["start", "stop", "resume"],
        description: "goal 子操作（start/stop/resume）",
      },
      objective: { type: "string", description: "goal 目标（start 必填）" },
      "max-iterations": { type: "number", description: "最大迭代轮数（start 可选，官方默认 10）" },
    },
    required: ["action"],
  },
  capabilities: { scope: "system", latency: "slow", requiresConfirmation: true },
  async execute(args) {
    const base = mcpBase();
    try {
      if (args.action === "start" && (typeof args.objective !== "string" || args.objective.trim().length === 0)) {
        return { data: "[ERR_OPENHANDS_TOOL_GOAL] goal_control start 需要 objective（目标）", isError: true };
      }
      // goal 命令封装：POST /api/command {name:"goal", args:{action, objective?, "max-iterations"?}}
      const goalArgs: Record<string, unknown> = { action: args.action };
      if (typeof args.objective === "string") goalArgs["objective"] = args.objective;
      if (args["max-iterations"] !== undefined) goalArgs["max-iterations"] = String(args["max-iterations"]);
      const res = await fetch(`${base}/api/command`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "goal", args: goalArgs }),
      });
      const body = (await res.json()) as { status: string; data?: unknown; code?: string; message?: string };
      if (body.status !== "ok") {
        throw new Error(`[ERR_OPENHANDS_TOOL_GOAL] ${body.code ?? "ERR"} ${body.message ?? ""}`);
      }
      return { data: body.data, isError: false };
    } catch (e) {
      return {
        data: e instanceof Error ? e.message : String(e),
        isError: true,
      };
    }
  },
};

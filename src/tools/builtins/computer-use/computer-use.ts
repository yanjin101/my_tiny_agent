// =============================================================================
// src/tools/builtins/computer-use/computer-use.ts — computer_use 内置工具
// 主 agent（大脑）经此工具操控被管会话（消费大脑介入通道 serve HTTP，design §8）。
// 前置：serve 已起（OPENHANDS_SERVE_URL，默认 http://127.0.0.1:17892）——
//   主 agent 先用 bash 起 `node node_modules/tsx/dist/cli.mjs openhand_service/serve.ts`
//   或经 infra/service-manager 统一管理。
// actions：run / status / resume / pause / abort / confirm / finish / cleanup /
//   events（长轮询取事件——升级检测：engine.upgrade 落盘 Fact 可读）。
// =============================================================================

import type { Tool } from "../../types/index.ts";

export interface ComputerUseArgs {
  action:
    | "run"
    | "status"
    | "resume"
    | "pause"
    | "abort"
    | "confirm"
    | "finish"
    | "cleanup"
    | "events";
  /** run：workflow 引用（可选，默认 computer-use 内置） */
  workflow?: string;
  /** run/resume/confirm：大脑指令 */
  instruction?: string;
  /** finish：中止原因 */
  reason?: string;
  /** events：游标（上次 next_seq，首轮 0） */
  after?: number;
  /** events：长轮询超时 ms（默认 10s） */
  timeout?: number;
}

function serveBase(): string {
  return process.env.OPENHANDS_SERVE_URL ?? "http://127.0.0.1:17892";
}

async function command(base: string, name: string, args: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(`${base}/api/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, args }),
  });
  const body = (await res.json()) as { ok: boolean; data?: unknown; code?: string; message?: string };
  if (!body.ok) {
    throw new Error(`[ERR_OPENHANDS_TOOL_COMMAND] ${body.code ?? "ERR"} ${body.message ?? ""}`);
  }
  return body.data;
}

async function events(base: string, after: number, timeoutMs: number): Promise<unknown> {
  const res = await fetch(`${base}/api/events?after=${after}&timeout=${timeoutMs}`);
  const body = (await res.json()) as { ok: boolean; events?: unknown; next_seq?: number; message?: string };
  if (!body.ok) {
    throw new Error(`[ERR_OPENHANDS_TOOL_EVENTS] ${body.message ?? "读取事件失败"}`);
  }
  return { events: body.events ?? [], next_seq: body.next_seq ?? after };
}

export const computerUseTool: Tool<ComputerUseArgs, unknown> = {
  name: "computer_use",
  description:
    "操控 computer-use 会话（大脑通道，design §8）：run（启动被管会话）/ status（快照）/ resume --instruction（给指令续跑）/ pause / abort（放弃）/ confirm（升级确认续跑）/ finish（STUCK 中止收尾）/ cleanup（清场）/ events（长轮询取事件，升级检测——见 engine.upgrade）。前置：serve 已起（OPENHANDS_SERVE_URL，默认 127.0.0.1:17892）。",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["run", "status", "resume", "pause", "abort", "confirm", "finish", "cleanup", "events"],
        description: "控制面动作（对齐 design §8.4 决策矩阵）",
      },
      workflow: { type: "string", description: "run：workflow 引用（可选）" },
      instruction: { type: "string", description: "run/resume/confirm：大脑指令" },
      reason: { type: "string", description: "finish：中止原因" },
      after: { type: "number", description: "events：游标（上次 next_seq，首轮 0）" },
      timeout: { type: "number", description: "events：长轮询超时 ms（默认 10000）" },
    },
    required: ["action"],
  },
  capabilities: { scope: "system", latency: "slow", requiresConfirmation: true },
  async execute(args) {
    const base = serveBase();
    const { action } = args;
    try {
      if (action === "events") {
        const after = typeof args.after === "number" ? args.after : 0;
        const timeout = typeof args.timeout === "number" ? args.timeout : 10_000;
        const d = await events(base, after, timeout);
        return { data: d, isError: false };
      }
      const data = await command(base, action, {
        ...(typeof args.workflow === "string" ? { workflow: args.workflow } : {}),
        ...(typeof args.instruction === "string" ? { instruction: args.instruction } : {}),
        ...(typeof args.reason === "string" ? { reason: args.reason } : {}),
      });
      return { data, isError: false };
    } catch (e) {
      return {
        data: e instanceof Error ? e.message : String(e),
        isError: true,
      };
    }
  },
};

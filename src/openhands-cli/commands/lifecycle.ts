// =============================================================================
// src/openhands-cli/commands/lifecycle.ts — 生命周期命令（run/resume/pause/interrupt/status/abort/cleanup）
// 语义对齐参考源 cli.ts；run 裁剪 spawn（tool-service 未移植外设，用户拍板完全裁剪）。
// =============================================================================

import type { CliCommand, CliOptions } from "../types.ts";
import { ok, snapshotData } from "../output.ts";

export function lifecycleCommands(options: CliOptions): CliCommand[] {
  return [
    {
      name: "run",
      description: "启动被管会话：创建会话 → 注入 workflow/指令 → RUNNING",
      params: {
        type: "object",
        properties: {
          workflow: { type: "string", description: "workflow 文件引用" },
          instruction: { type: "string", description: "直接指令（无 workflow 时）" },
          model: { type: "string", description: "小脑快模型 id（默认 deepseek-v4-flash 级）" },
          mode: { type: "string", description: "小脑 session mode（默认 yolo）" },
          workdir: { type: "string", description: "小脑工作目录（AGENTS.md 角色注入）" },
        },
        required: [],
      },
      handler: async (ctx) => {
        const workflowRef = ctx.flags["workflow"] ?? options.workflowRef ?? undefined;
        const st = await ctx.client.run({
          ...(workflowRef !== undefined ? { workflowRef } : {}),
          ...(ctx.flags["instruction"] !== undefined ? { instruction: ctx.flags["instruction"] } : {}),
          ...(ctx.flags["model"] !== undefined ? { model: ctx.flags["model"] } : {}),
          ...(ctx.flags["mode"] !== undefined ? { sessionMode: ctx.flags["mode"] } : {}),
          ...(ctx.flags["workdir"] !== undefined ? { workDir: ctx.flags["workdir"] } : {}),
        });
        return ok(snapshotData(st));
      },
    },
    {
      name: "resume",
      description: "恢复续跑（PAUSED/WAITING/STUCK/ERROR → RUNNING）",
      params: {
        type: "object",
        properties: {
          instruction: { type: "string", description: "大脑指令（WAITING 必带）" },
        },
        required: [],
      },
      handler: async (ctx) => {
        const st = await ctx.client.resume({
          ...(ctx.flags["instruction"] !== undefined ? { instruction: ctx.flags["instruction"] } : {}),
        });
        return ok(snapshotData(st));
      },
    },
    {
      name: "pause",
      description: "暂停（RUNNING → PAUSED，等当前工具调用完成）",
      params: { type: "object", properties: {}, required: [] },
      handler: async (ctx) => ok(snapshotData(await ctx.client.pause())),
    },
    {
      name: "interrupt",
      description: "立即打断（RUNNING → PAUSED，含 mid-LLM）",
      params: { type: "object", properties: {}, required: [] },
      handler: async (ctx) => ok(snapshotData(await ctx.client.interrupt())),
    },
    {
      name: "status",
      description: "读快照（无副作用）",
      params: { type: "object", properties: {}, required: [] },
      handler: async (ctx) => ok(snapshotData(ctx.client.status())),
    },
    {
      name: "abort",
      description: "放弃（STUCK/WAITING → IDLE，弃会话）",
      params: { type: "object", properties: {}, required: [] },
      handler: async (ctx) => ok(snapshotData(await ctx.client.abort())),
    },
    {
      name: "cleanup",
      description: "清场（cancel + 关连接 + 状态重置 IDLE）",
      params: { type: "object", properties: {}, required: [] },
      handler: async (ctx) => ok(snapshotData(await ctx.client.cleanup())),
    },
  ];
}

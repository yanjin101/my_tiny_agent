// =============================================================================
// src/agent-gateway/commands/list.ts — capability 列表命令
// 列出 capabilities/ 声明目录下的 profile（name/description）
// =============================================================================

import { listCapabilities } from "../capability-loader.ts";
import { ok } from "../output.ts";
import type { CliCommand } from "../types.ts";

/** list 命令（capability 列表） */
export function listCommand(): CliCommand {
  return {
    name: "list",
    description: "列出 capabilities/ 目录下声明的 capability profile（name/description）",
    params: { type: "object", properties: {}, required: [] },
    handler: (ctx) => {
      const caps = listCapabilities(ctx.capabilityDir);
      return ok(caps.map((c) => ({ name: c.name, description: c.description })));
    },
  };
}

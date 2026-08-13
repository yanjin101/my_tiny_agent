// =============================================================================
// src/workflow/commands/list.ts — workflow 列表命令
// 列出 workflows/ 声明目录下的 workflow（name/description/步骤数）
// =============================================================================

import { listWorkflows } from "../workflow-loader.ts";
import { ok } from "../output.ts";
import type { CliCommand } from "../types.ts";

/** list 命令（workflow 列表） */
export function listCommand(): CliCommand {
  return {
    name: "list",
    description: "列出 workflows/ 目录下声明的 workflow（name/description/步骤数）",
    params: { type: "object", properties: {}, required: [] },
    handler: (ctx) => {
      const wfs = listWorkflows(ctx.workflowDir);
      return ok(wfs.map((w) => ({ name: w.meta.name, description: w.meta.description, steps: w.steps.length })));
    },
  };
}

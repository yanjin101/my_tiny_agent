// =============================================================================
// src/capability/index.ts — capability 模块入口（cordis 插件：apply(ctx) 注册 ctx.capabilities）
// 消费方（主 agent / workflow）同进程装配：
//   import { apply, CapabilitiesService } from "./capability/index.ts";
//   const ctx = new Context();
//   ctx.plugin(CapabilitiesService);   // 或 apply(ctx)
//   await ctx.capabilities.delegate(task, { capability, cwd });
// 模块结构：index（入口）+ services/（cordis 服务）+ runtime/（agent runtime 依赖，
//   原 agent-gateway 迁入：capability-loader + KimiProvider）+ templates/（插件骨架模板）+ types.ts（单一事实源）
// =============================================================================

import type { Context } from "@deepseek-ai/cordis";

import { CapabilitiesService } from "./services/capabilities.ts";

export { CapabilitiesService } from "./services/capabilities.ts";
export type { CapabilitiesServiceOptions } from "./services/capabilities.ts";
export * from "./types.ts";

/** 注册 ctx.capabilities 服务（cordis 函数插件形态——无依赖的 apply(ctx)）；返回 fiber 可 await 就绪 */
export function apply(ctx: Context) {
  return ctx.plugin(CapabilitiesService);
}

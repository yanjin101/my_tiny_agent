// =============================================================================
// src/develop-service/index.ts — develop-service 模块入口（cordis 插件：apply(ctx) 注册 ctx.develop）
// 消费方（CLI 薄壳 / 未来主 agent 进程内装配）：
//   import { apply, DevelopService } from "./develop-service/index.ts";
//   const ctx = new Context();
//   ctx.plugin(DevelopService);   // 或 apply(ctx)
//   await ctx.develop.run({ workflow: "develop", instance, delegate });
// 模块结构：index（入口）+ services/（cordis 服务）+ types.ts（单一事实源）+ agent.md/README.md/
//   devlog.md（三件套）+ develop-service.test.ts（测试接缝——服务注册/run/stage/list/共存/CLI 装配）
// 复用边界：workflow-executor/loader（编排/加载复用，零重写）+ capability 服务（经 executor 惰性 ctx
//   间接触达）——本模块不 import workflow/capability 的 runtime/（模块边界 check 强制）。
// =============================================================================

import type { Context } from "@deepseek-ai/cordis";

import { DevelopService } from "./services/develop.ts";

export { DevelopService } from "./services/develop.ts";
export * from "./types.ts";

/** 注册 ctx.develop 服务（cordis 函数插件形态——无依赖的 apply(ctx)）；返回 fiber 可 await 就绪 */
export function apply(ctx: Context) {
  return ctx.plugin(DevelopService);
}

// =============================================================================
// src/judge-service/index.ts — judge-service 模块入口（cordis 插件：apply(ctx) 注册 ctx.judge）
// 消费方（judge-engine judge 分支 / 未来主 agent 进程内装配）：
//   import { apply, JudgeService } from "./judge-service/index.ts";
//   const ctx = new Context();
//   ctx.plugin(JudgeService);   // 或 apply(ctx)
//   await ctx.judge.judge(task, { capability, cwd, delegate });
// 模块结构：index（入口）+ services/（cordis 服务）+ types.ts（单一事实源）+ agent.md/README.md/
//   devlog.md（三件套）+ judge-service.test.ts（测试接缝——服务注册/judge 方法/共存/改调回归）
// 复用边界：judge-engine parseJudgeVerdict（导出复用）+ capability 服务（ctx.capabilities.delegate
//   经惰性 ctx 装配）——本模块只装配 + 委派 + 裁决解析，不重写任何解析逻辑；不 import
//   workflow/capability 的 runtime/（模块边界 check 强制）。
// =============================================================================

import type { Context } from "@deepseek-ai/cordis";

import { JudgeService } from "./services/judge.ts";

export { JudgeService } from "./services/judge.ts";
export * from "./types.ts";

/** 注册 ctx.judge 服务（cordis 函数插件形态——无依赖的 apply(ctx)）；返回 fiber 可 await 就绪 */
export function apply(ctx: Context) {
  return ctx.plugin(JudgeService);
}

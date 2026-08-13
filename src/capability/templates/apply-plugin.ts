// =============================================================================
// 模板：函数插件（apply-plugin）——无依赖的 apply(ctx)（cordis-tutorial 三形态之一）
// 复制到 src/{你的模块}/ 下，改名 + 填业务即可。模板本身可编译（tsc 通过），
// 复制后把 MyPlugin 类名/name/apply 内逻辑换成你的业务。
//
// 【Scope 纪律】（对齐 kimi align.md：DI × Scope 模板）
// 本插件不持有跨生命周期状态——apply 内只做"注册/接线"，状态按身份归：
//   - App       → 进程级全局（模块级单例/注册表）
//   - Session   → 一次会话（sessionId 为 key，随会话销毁）
//   - Agent     → 一个 agent（agentId 为 key，随 agent 销毁）
// 自检句：当 scope 销毁时这份状态应该随之消失吗？是 → 归属正确；
// 必须存活于 scope 之外 → 上移一层；每单元一份却被共享 → 下移一层。
// 只注入自己 scope 或祖先 scope 的服务（如 ctx.capabilities），禁止依赖子 scope。
// =============================================================================

import type { Context } from "@deepseek-ai/cordis";

/** 插件显示名（fiber 诊断/日志标识，可选） */
export const name = "my-plugin";

/** 函数插件：无依赖，apply(ctx) 注册贡献 */
export function apply(ctx: Context) {
  // TODO: 你的业务——注册事件/服务/定时器，或装配其他插件
  // 例：ctx.on("ready", () => console.log("my-plugin 就绪"));
}

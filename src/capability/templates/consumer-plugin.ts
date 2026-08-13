// =============================================================================
// 模板：消费插件（consumer-plugin）——inject 声明依赖 + apply 内使用服务
// 复制到 src/{你的模块}/consumer/ 下，改名 + 填业务即可。模板本身可编译（tsc 通过），
// 复制后把服务名/apply 内逻辑换成你的业务。
// 参考实现：src/capability/consumer/demo.ts（inject: ['capabilities']）。
//
// 【Scope 纪律】（对齐 kimi align.md：DI × Scope 模板）
// 消费方 = 只注入自己 scope 或祖先 scope 的服务：
//   - App 级服务（如 ctx.capabilities）→ 任何插件可注入
//   - Session 级服务 → 只在对应 session scope 的插件注入
//   - Agent 级服务 → 只在对应 agent scope 的插件注入
// 禁止注入子 scope 的服务（父不可见子）。inject 列硬依赖——服务缺失时插件保持
// PENDING 不启动；可选依赖去掉 inject 用 ctx.get("name") 探测（undefined 时降级）。
// 自检句：当 scope 销毁时这份状态应该随之消失吗？是 → 归属正确。
// =============================================================================

import type { Context } from "@deepseek-ai/cordis";

export const name = "my-consumer";

/** 硬依赖声明：myService 服务就绪后本插件才启动（cordis 保持 PENDING 直到可用） */
export const inject = ["myService"] as const;

export function apply(ctx: Context) {
  // 类型化访问（服务方 declare module 后 ctx.myService 有类型）；或用 ctx.get("myService") 探测可选依赖
  const service = ctx.get("myService");
  // TODO: 你的业务——消费服务方法
  console.log(service?.doSomething?.("payload") ?? "myService 未就绪");
}

// =============================================================================
// src/capability/consumer/demo.ts — demo 消费插件（inject: ["capabilities"] + apply 内使用）
// 展示消费方写法（对齐 cordis-tutorial 03-services）：inject 列出所需服务，
// cordis 保持 PENDING 直到服务就绪，apply 内可保证 ctx.capabilities 可用。
// 复制到业务插件时：改 name + inject 服务名 + apply 内业务逻辑。
// =============================================================================

import type { Context } from "@deepseek-ai/cordis";

export const name = "capability-demo";

/** 硬依赖声明：capabilities 服务就绪后本插件才启动 */
export const inject = ["capabilities"] as const;

export function apply(ctx: Context) {
  const caps = ctx.capabilities.list();
  console.log(`[capability-demo] 可用 capability（${caps.length}）: ${caps.map((c) => c.name).join(", ")}`);
}

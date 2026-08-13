// =============================================================================
// 模板：服务插件（service-plugin）——Service 子类 + super(ctx, 'name') + declare module
// 复制到 src/{你的模块}/services/ 下，改名 + 填业务方法即可。模板本身可编译（tsc 通过），
// 复制后把 MyService/名称 myService/方法换成你的业务。
// 参考实现：src/capability/services/capabilities.ts（ctx.capabilities）。
//
// 【Scope 纪律】（对齐 kimi align.md：DI × Scope 模板）
// 服务类 = 由 cordis ctx 管理生命周期的实例（App/Session 级注册），方法内状态按身份归：
//   - App       → 进程级全局（服务实例字段，无 key）
//   - Session   → 一次会话（sessionId 为 key 的 Map，随会话销毁——禁止 App 级 Map 泄漏）
//   - Agent     → 一个 agent（agentId 为 key，随 agent 销毁）
// 自检句：当 scope 销毁时这份状态应该随之消失吗？是 → 归属正确；
// 必须存活于 scope 之外 → 上移一层；每单元一份却被共享 → 下移一层。
// 只注入自己 scope 或祖先 scope 的服务，禁止依赖子 scope。
// =============================================================================

import { Service, type Context } from "@deepseek-ai/cordis";

/** 类型合并：ctx.myService 在各处通过类型检查（编译时，不生成代码） */
declare module "@deepseek-ai/cordis" {
  interface Context {
    myService: MyService;
  }
}

/** 服务插件：Service 子类即类插件（ctx.plugin(MyService) 挂载，super 注册 + fiber 卸载时移除） */
export class MyService extends Service {
  constructor(ctx: Context) {
    super(ctx, "myService");
    // TODO: 初始化 App/Session 级状态（进程内无状态持有，不存会话级泄漏状态）
  }

  /** TODO: 你的业务方法 */
  doSomething(input: string): string {
    return `processed: ${input}`;
  }
}

export const name = "my-service";

/** 注册入口（同 index.ts apply——消费方 ctx.plugin(MyService) 或 apply(ctx) 装配） */
export function apply(ctx: Context) {
  ctx.plugin(MyService);
}

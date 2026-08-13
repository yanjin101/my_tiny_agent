# judge-service 模块（judge 验证 cordis 服务插件）规格

> 创建日期: 2026-08-14 06:40
> 场景: cordis 插件生态已有 capability（委派底座，plan 44）+ develop-service（开发流程业务服务，plan 46）。用户从候选方向选"2"——第三个插件：把 judge 验证（委派验证 capability 做 LLM 裁决 + 二次解析裁决 JSON）从 judge-engine 内联逻辑包成 cordis 服务插件（JudgeService）。

## 业务场景

**把"验证裁决"（judge）从 workflow 判据引擎的内联逻辑升级为 cordis 服务插件**——`JudgeService`（Service 子类）提供验证裁决的可注入服务入口：`judge(task, opts)` 委派验证 capability（LLM 裁决）→ 二次解析裁决 JSON `{ok, reason}`（契约破坏 throw）→ 返回结构化裁决结论。judge-engine 的 judge 分支改调服务（单一实现，消内联）。消费方（workflow 判据引擎 / 未来主 agent 进程内装配）`ctx.plugin(JudgeService)` 即用——验证裁决成为 cordis 插件生态正式成员，对齐 AI-native 范式（业务能力插件化）。

## 功能范围

### 什么要做

1. **`src/judge-service/` 独立模块**（依赖 cordis，新能力通道）：
   - `index.ts`：`apply(ctx)` 注册 `ctx.judge` 服务（Service 子类）
   - `services/judge.ts`：`JudgeService extends Service`——`judge(task, opts)`（委派验证 capability + 裁决解析）
   - `types.ts` + 模块三件套（agent.md/README/devlog）
2. **JudgeService 复用底座（零重复实现，plan 44 教训）**：
   - judge-engine 的 `parseJudgeVerdict`（裁决解析——导出复用，不重写）+ 委派通道（capability 服务 `ctx.capabilities.delegate`）
   - **judge-engine 的 judge 分支改调 `ctx.judge.judge()`**（单一实现——消除内联，消双份解析逻辑）
3. **消费闭环验证**：服务注册（ctx.judge 可解析）/ judge 方法（mock delegate + 复用 parseJudgeVerdict）/ judge-engine 改调后存量行为回归（judge 判据测试仍绿）/ 与 capability 服务同 ctx 共存

### 什么不做（Out of Scope，必填）

- **不做**：重写裁决解析逻辑（复用 judge-engine 的 parseJudgeVerdict——导出）
- **不做**：workflow 模块整体迁移进 judge-service（judge-engine 留 workflow，JudgeService 依赖它——依赖方向 judge-service → workflow → capability）
- **不做**：替代判据引擎（judge-engine 的确定性判据 file/grep/cmd 不动——只 judge 分支改调服务）
- **不做**：verifier capability 声明创建（judge 委派的目标 capability 由 workflow 声明引用，当前 capabilities/ 无 verifier.md——声明创建属能力面，不在本服务范围；测试用 mock delegate）
- **不做**：goal 集成 / 后台长跑 / 审批
- **不做**：存量其他模块迁移

## 约束

- 依赖 `@deepseek-ai/cordis` + workflow 模块（import services + types，不 import runtime/）+ capability 服务（ctx.capabilities.delegate）
- module-boundaries：judge-service → workflow → capability 单向依赖链；judge-service 不 import workflow/capability 的 runtime/（check 红线登记）
- 错误码 ERR_JUDGE_*（CLI Harness 标准）
- 复用 judge-engine 测试注入 seam（delegate 替身——不真实调 kimi）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 服务形态 | JudgeService 验证裁决服务（judge 方法：委派验证 + 裁决解析） | AskUserQuestion 拍板"JudgeService 验证裁决服务（推荐）"；排除 validation 聚合（确定性判据已在 judge-engine，聚合重复）与只导出纯函数（不算插件） | §功能范围 1 |
| 复用关系 | 复用 parseJudgeVerdict + judge-engine 的 judge 分支改调 ctx.judge（单一实现，消内联） | AskUserQuestion 拍板"复用+judge-engine 改调（推荐）"——plan 44 死代码教训（双份解析逻辑 = 双份维护）；排除独立实现（重复）与复用但不动 judge-engine（两条消费路径不一致） | §功能范围 2 |
| 模块落点 | 新建 `src/judge-service/` 独立模块（依赖 cordis） | AskUserQuestion 拍板"独立模块 src/judge-service/（推荐）"——对齐 capability/develop-service 模式；排除 workflow 子目录（workflow 是编排层不是插件生态） | §功能范围 1 |
| 依赖方向 | judge-service → workflow → capability（单向） | 分层：验证服务（上）→ 编排（中）→ 委派底座（下）；check 红线登记 | §约束 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在 **JudgeService 服务（cordis ctx 装配）** 上测试（单接缝覆盖全部原始目标）：
- 服务注册（`ctx.judge` 可解析——declare module 类型合并 + 运行时注册）
- judge 方法（mock delegate 替身：裁决 ok/fail/契约破坏 throw——复用 parseJudgeVerdict 行为）
- 与 capability 服务同 ctx 共存（ctx.plugin 两插件无冲突）
- **judge-engine 改调回归**（存量 judge 判据测试：passDelegate/fencedDelegate/failDelegate/errDelegate 四路径仍绿——judge 分支调 ctx.judge 后行为不变）
- CLI/装配冒烟（如 workflow CLI 装配 judge 服务后 judge 判据走服务链路）

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 服务形态 | JudgeService 验证裁决服务 / validation 聚合服务 / 只导出纯函数 | **JudgeService 验证裁决服务** | 用户要"judge 验证包成服务"——验证裁决是可注入服务；validation 聚合 = 把确定性判据也包（已在 judge-engine，聚合重复）；只导出纯函数不算插件（无 apply/服务生命周期） |
| 2 | 复用关系 | 复用+judge-engine 改调 / 独立实现不改造 / 复用但不动 judge-engine | **复用+judge-engine 改调** | plan 44 死代码教训（双份解析逻辑 = 双份维护）；独立实现 = 双份 parseJudgeVerdict；复用但不动 judge-engine = 两条消费路径（judge-engine 内联 + 服务）不一致——改调后单一实现，judge 判据走服务链路 |
| 3 | 模块落点 | 新建 src/judge-service/ / workflow 子目录 | **新建 src/judge-service/** | 对齐 capability/develop-service 模式（依赖 cordis 的独立模块，插件生态一员）；workflow 是编排层（judge-engine 是它的内部组件），judge 服务语义属验证层（独立消费面） |

## 接口定义

### judge 服务（cordis Service）

```ts
import { Service, type Context } from "@deepseek-ai/cordis";

// 声明合并：ctx.judge 类型
declare module "@deepseek-ai/cordis" {
  interface Context { judge: JudgeService }
}

export class JudgeService extends Service {
  constructor(ctx: Context) { super(ctx, "judge"); }
  judge(task: string, opts: JudgeOptions): Promise<JudgeVerdict>;  // 委派验证 capability + 裁决解析
}
export function apply(ctx: Context) { ctx.plugin(JudgeService); }
```

- `JudgeOptions`：`{ capability: string; cwd?: string; delegate?; timeoutMs? }`（capability 必填——验证 capability 名；delegate 测试注入）
- `JudgeVerdict`：`{ ok: boolean; reason: string }`（裁决结论——对齐 parseJudgeVerdict 输出）
- 裁决契约破坏（空/非 JSON）→ throw（fatal 穿透，对齐 judge-engine 现有行为）

### judge-engine 改调（单一实现）

```ts
// judge-engine judge 分支改造前：delegate(capability, task) → parseJudgeVerdict
// 改造后：ctx.judge.judge(task, {capability}) → JudgeVerdict
```

## 成功标准

1. `src/judge-service/` 模块落盘：index.ts（apply 注册 ctx.judge）+ services/judge.ts（Service 子类）+ types.ts + 三件套
2. `ctx.judge.judge()` 委派验证 capability + 裁决解析（mock delegate——不真实调 kimi；复用 parseJudgeVerdict）
3. judge-engine 的 judge 分支改调 ctx.judge——存量 judge 判据测试（pass/fenced/fail/err 四路径）仍绿（行为不变）
4. 与 capability 服务同 ctx 共存无冲突（ctx.plugin 两插件）
5. 测试全绿（服务注册/judge 方法/改调回归/共存）+ `npm run verify` 全绿 + `npm run check -- --strict` 全绿
6. 术语表登记 judge-service 词条 + AGENTS 树同步 + module-boundaries 新红线（judge-service → workflow → capability 单向）

## 待办/开放问题

- 2026-08-14：parseJudgeVerdict 从 judge-engine 导出方式（直接 export vs 移入共享模块）——design 定（倾向直接 export——judge-engine 是 workflow 内部组件，导出复用最小侵入）
- 2026-08-14：judge-engine 改调的装配方式（judge-engine 在 workflow 模块内，如何拿到 ctx.judge——经注入 seam 传服务引用 vs 模块级 ctx 装配）——design 定
- 2026-08-14：verifier capability 声明是否创建（当前 capabilities/ 只有 coder.md，judge 测试全 mock）——design 定（倾向不建——声明属能力面，本任务范围外）

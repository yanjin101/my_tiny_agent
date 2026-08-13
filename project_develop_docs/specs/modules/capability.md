# capability 模块（cordis 插件化，AI-native 开发范式）规格

> 创建日期: 2026-08-14 01:55
> 场景: 用户提出"workflow 重构不够彻底，需要更 AI-native 的开发范式"——引入 Cordis 插件框架（@deepseek-ai/cordis v4.0.1），capability 成为依赖 cordis 的独立模块（原 agent-gateway 迁入其 runtime 子模块），给 coding agent 提供模板代码/框架代码，让它理解业务后用有限模板代价快速开发。对齐 kimi align.md（DI×Scope 模板）+ dsh cordis-tutorial（插件模板）。
> 更新（2026-08-14, plan 50）：**verifier capability 声明**——新增 `src/capability/runtime/capabilities/verifier.md`（验证裁决 agent profile：正文写裁决纪律只输出 JSON {ok, reason} + outputContract 声明裁决契约），judge 判据（`judge: judge: verifier`）真实委派它（此前 capabilities/ 只有 coder.md，judge 判据测试全 mock）。见 §功能范围 7 / §成功标准 9。

## 业务场景

**把"新增能力"从"coder 读文档从零写"变成"coder 复制插件模板填业务"**——capability 模块是 cordis 插件生态的一员：提供 `ctx.capabilities` 服务（capability 声明 + 委派），内部 runtime 子模块容纳原 agent-gateway 的 capability-loader/KimiProvider（作为 capability 的 agent runtime 依赖）。coding agent 拿到插件骨架模板 = 拿到架构约束的物理形态，按模板写即自动获得能力挂载/依赖注入/配置校验。

## 功能范围

### 什么要做

1. **引入 Cordis**：`npm install @deepseek-ai/cordis`（隔离第三方框架，依赖进 node_modules；npm 已发布 v4.0.1，与 dsh vendor 版本一致）
2. **`src/capability/` 独立模块（依赖 cordis）**：
   - `index.ts`：`apply(ctx)` 注册 `ctx.capabilities` 服务（Cordis Service 子类）
   - `services/capabilities.ts`：`CapabilitiesService extends Service`——`list()` / `load(name)` / `delegate(task, opts)`（委派执行）
   - **`runtime/` 子模块（原 agent-gateway 迁入）**：capability-loader.ts + KimiProvider.ts（+ 相关文件）——capability 内部使用的 agent runtime 依赖
   - `types.ts` + 模块三件套（agent.md/README/devlog）
3. **agent-gateway 物理迁移**：`src/agent-gateway/` → `src/capability/runtime/`（git mv 保历史；原 spec/design 归档，plan 42 标"剩余项转移"）；**CLI 入口移除**（workflow 不再 spawn 它）
4. **workflow 委派通道改造**：执行器从 spawn agent-gateway CLI → 同进程 cordis ctx 装配 capability 插件 → 调 `ctx.capabilities.delegate()`（仅改委派通道，不整体插件化）
5. **插件骨架模板**（`src/capability/templates/`）：apply 函数模板 / Service 子类模板 / 消费 inject 模板——coder 复制填业务（对齐 align.md/cordis-tutorial）
6. **测试**：capability 服务注册/消费闭环 + workflow 委派改造（mock）+ 迁移后原测试仍绿
7. **verifier capability 声明（plan 50）**：`src/capability/runtime/capabilities/verifier.md`——验证裁决 agent profile：正文写裁决纪律（只输出一行 JSON `{ok, reason}`，不输出其他文本/围栏/说明）+ `outputContract` 声明裁决契约；judge 判据（`judge: judge: verifier`）真实委派它（不再全 mock）

### 什么不做（Out of Scope，必填）

- **不做**：存量其他模块迁移（workflow/openhands-client 等保持现状，capability 化是新能力通道；workflow 只改委派通道）
- **不做**：cordis.yml 文件格式（dsh 原版配置形态）——本项目用 TS 装配（createHost/直接 ctx.plugin）
- **不做**：HMR 热替换（dsh 教程第六章——开发期不需要热重载）
- **不做**：完整插件生态移植（dsh 周边插件如 hmr/logger-console/timer——只引核心运行时）
- **不做**：vendor 复制（用户拍板"隔离第三方框架"= npm 依赖进 node_modules）
- **不做**：capability 声明格式改造（md 声明保留——Cordis 服务包装加载器，不替代声明体系）
- **不做**：workflow 整体插件化（仅委派通道改进程内消费）

## 约束

- 依赖 `@deepseek-ai/cordis` + 2 传递依赖（@standard-schema/spec / @deepseek-ai/cosmokit）——npm view 已验证 v4.0.1 发布
- module-boundaries：cordis-host/capability → 现有模块边界需登记（capability 只依赖 cordis + 自身 runtime；workflow 可依赖 capability——新红线登记 check.config.json）
- 迁移保历史：`git mv` 保留原文件历史；原 agent-gateway spec/design 归档不删除

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 引入方式 | `npm install @deepseek-ai/cordis`（依赖进 node_modules） | 用户拍板"隔离第三方框架"——框架与业务分离；不 vendor 复制（无 patch 需求） | §功能范围 1 |
| agent-gateway 处置 | **迁入 capability 子模块**（runtime/）——"相当于 capability 内部使用的 agent runtime 依赖" | 用户原话："要不去掉agent-gateway 把它的功能包装进capability里面 capability是依赖cordis的独立模块"；物理迁移 git mv 保历史，CLI 入口移除 | §功能范围 3 |
| capability 定位 | 依赖 cordis 的独立模块，对外 = ctx.capabilities 服务 | 用户拍板"capability 是依赖 cordis 的独立模块"；cordis 插件生态一员 | §功能范围 2 |
| workflow 消费 | 进程内服务调用（同进程 ctx 装配 + ctx.capabilities.delegate()） | 用户拍板"进程内服务调用（推荐）"——快、无进程开销；仅改委派通道不整体插件化 | §功能范围 4 |
| 与 workflow 关系 | 互补——workflow 管流程，模板管代码写法 | 用户拍板"互补（推荐）" | §业务场景 |
| 模板范式 | 插件骨架模板（apply + inject + Service 子类），coder 复制填业务 | 用户洞察："本质上都是给 coding agent 提供一个模板代码或者框架代码 使得agent在理解业务的情况下 使用有限的模板代价进行开发" | §功能范围 5 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在 **capability 服务（cordis ctx 装配）** 上测试（单接缝覆盖全部原始目标）：
- capability 服务注册成功（`ctx.capabilities` 可解析）
- list/load/delegate 三方法正确（delegate mock 委派，不真实调 kimi）
- 消费插件 inject 闭环（`inject: ['capabilities']` 插件 apply 执行）
- 迁移后原 agent-gateway 测试仍绿（runtime/ 下保留）
- workflow 委派改造（executor 注入 ctx.capabilities，mock）

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 框架引入 | npm install / vendor 复制 | **npm install** | 用户拍板"隔离第三方框架"；dsh vendor 复制是因为它 fork 维护，本项目直接用发布版 |
| 2 | agent-gateway 处置 | 迁入 capability 子模块 / 保留原模块 | **迁入 capability/runtime/** | 用户原话"把它的功能包装进capability里面"——agent-gateway = capability 的 agent runtime 依赖，模块边界清晰（capability 对外服务，runtime 内部实现） |
| 3 | workflow 消费 | 进程内服务 / 进程间 / 插件化 | **进程内服务** | 用户拍板——同进程 ctx 装配，快、无进程开销；进程间多一层传输没必要；插件化超出本次目标 |
| 4 | 示范插件 | capability 服务 / toy 插件 | **capability 服务** | 第一个真实业务插件，验证闭环有实际价值 |
| 5 | 配置组合 | cordis.yml / TS 装配 | **TS 装配** | 本项目 config.ts 用 TOML，cordis.yml 是 dsh 原版；TS 直接 ctx.plugin 更简单，不引 YAML 依赖面 |

## 接口定义

### capability 服务（cordis Service）

```ts
import { Service, type Context } from "@deepseek-ai/cordis";

// 声明合并：ctx.capabilities 类型
declare module "@deepseek-ai/cordis" {
  interface Context { capabilities: CapabilitiesService }
}

export class CapabilitiesService extends Service {
  constructor(ctx: Context) { super(ctx, "capabilities"); }
  list(): { name: string; description: string }[];   // 复用 runtime/capability-loader
  load(name: string): CapabilityDeclaration | undefined;
  delegate(task: string, opts: { capability: string; cwd?: string; timeoutMs?: number }): Promise<DelegationResult>;  // 复用 runtime/KimiProvider
}
export function apply(ctx: Context) { ctx.plugin(CapabilitiesService); }
```

### workflow 委派改造（executor）

```ts
// 改造前：spawn agent-gateway CLI
// 改造后：同进程 ctx 装配 + ctx.capabilities.delegate()
const ctx = new Context();
ctx.plugin(CapabilitiesService);
const result = await ctx.capabilities.delegate(task, { capability, cwd });
```

## 成功标准

1. `@deepseek-ai/cordis` 在 package.json dependencies，npm install 可解析可运行
2. `src/agent-gateway/` → `src/capability/runtime/` 物理迁移完成（git mv 保历史；原 agent-gateway CLI 移除）
3. `src/capability/` 模块：apply 注册 ctx.capabilities 服务；list/load/delegate 三方法正确（delegate mock）
4. 消费插件 inject 闭环（`inject: ['capabilities']` 插件 apply 执行拿服务）
5. workflow 委派通道改造：executor 同进程 ctx 装配 + ctx.capabilities.delegate()（不再 spawn agent-gateway CLI）
6. 插件骨架模板 3 份落盘（templates/：apply/Service/consumer）
7. 迁移后原 agent-gateway 测试仍绿（runtime/ 下）+ 全量 `npm run verify` 全绿 + check --strict 全绿
8. 术语表登记 capability/cordis 词条 + AGENTS 树同步 + module-boundaries 新红线登记
9. **verifier 声明可用（plan 50）**：`ctx.capabilities.load("verifier")` 成功（outputContract 非空）；judge 判据 `judge: judge: verifier` delegate 前能力断言通过（不再 CAPABILITY_PREREQ）

## 待办/开放问题

- 2026-08-14：capability 模块名 src/capability/ vs src/capabilities/（倾向单数）——design 定
- 2026-08-14：runtime/ 迁移范围（agent-gateway 的 bin.js/cli.ts/commands 是否全迁，还是只迁 loader/provider 核心）——design 定（倾向只迁核心，CLI 层移除）
- 2026-08-14：plan 42 归档方式（spec/design 归档 + 剩余项转移标注）——plan 阶段定

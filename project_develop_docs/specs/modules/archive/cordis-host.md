# cordis 插件宿主（AI-native 开发范式）规格

> 已归档：2026-08-14（被 capability 模块方案取代——宿主并入 `src/capability/`，见 `project_develop_docs/specs/modules/capability.md`）
> 创建日期: 2026-08-14 01:45
> 场景: 用户提出"workflow 重构不够彻底，需要更 AI-native 的开发范式"——引入 Cordis 插件框架（@deepseek-ai/cordis v4.0.1，dsh 底层），给 coding agent 提供模板代码/框架代码，让它理解业务后用有限模板代价快速开发。对齐 kimi align.md（DI×Scope 移植模板）+ dsh cordis-tutorial（插件模板）——共同点 = 代码模板结构强制，不是文档 LLM 自觉。

## 业务场景

**把"新增能力"从"coder 读文档从零写"变成"coder 复制插件模板填业务"**——Cordis 提供 `apply(ctx)` + `inject` + `Service` 子类 + 配置组合的最小插件运行时；本项目在其上建宿主（ctx + 服务注册 + 配置组合），提供插件骨架模板。coding agent 拿到模板 = 拿到架构约束的物理形态，按模板写即自动获得能力挂载/依赖注入/配置校验。

## 功能范围

### 什么要做

1. **引入 Cordis**：`npm install @deepseek-ai/cordis`（隔离第三方框架，依赖进 node_modules；npm 已发布 v4.0.1，与 dsh vendor 版本一致）
2. **`src/cordis-host/` 插件宿主模块**（新建）：
   - 根 ctx 创建（Cordis `Context`）
   - 服务注册（`Service` 子类 + `ctx.plugin`）
   - 配置组合（插件列表从配置加载——对齐 cordis.yml 语义，但用本项目配置形态）
3. **示范插件（capability 服务）**：把 agent-gateway 的 capability 加载器包成 `ctx.capabilities` 服务（Service 子类，提供 `list()`/`load(name)`），加一个消费插件（`inject: ['capabilities']` 验证依赖闭环）
4. **插件骨架模板**（对齐 align.md/cordis-tutorial 模式）：插件 = `apply(ctx)` 函数模板 + 服务 = `Service` 子类模板 + 消费 = `inject` 声明模板——coder 复制填业务，新能力按模板开发
5. **测试**：宿主启动/服务注册/插件消费/配置组合

### 什么不做（Out of Scope，必填）

- **不做**：存量模块迁移（agent-gateway/workflow 等保持现状，Cordis 化是增量——新能力用插件，旧模块按需后续逐步迁）
- **不做**：cordis.yml 文件格式引入（dsh 原版配置形态——本项目用自身配置体系：TS 装配或 config.ts）
- **不做**：HMR 热替换（dsh 教程第六章功能——本项目开发期不需要热重载）
- **不做**：完整插件生态移植（dsh 的 hmr/logger-console/timer 等周边插件——只引核心运行时）
- **不做**：vendor 复制（用户拍板"隔离第三方框架"= npm 依赖进 node_modules，不复制源码）
- **不做**：capability 声明格式改造（agent-gateway 的 md 声明保留——Cordis 服务只是包装加载器，不替代声明体系）

## 约束

- 依赖 `@deepseek-ai/cordis` + 其 2 个传递依赖（@standard-schema/spec / @deepseek-ai/cosmokit）——确认可安装可运行（npm view 已验证 v4.0.1 发布）
- 宿主模块不 import agent-gateway 代码（模块边界 check 强制）——capability 服务通过**复用 capability-loader 的纯函数**或经 CLI 调用，与 workflow 同规（先确认 module-boundaries 规则是否需要登记 cordis-host → agent-gateway 例外）
- 模板落盘位置：`src/cordis-host/templates/`（coder 复制源）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 引入方式 | `npm install @deepseek-ai/cordis`（依赖进 node_modules） | 用户拍板"隔离第三方框架"——框架与业务代码分离；npm 依赖天然满足；不 vendor 复制（无 patch 需求） | §功能范围 1 |
| 与 workflow 关系 | 互补——workflow 管流程，模板管代码写法 | 用户拍板"互补（推荐）"；workflow 决定做什么，模板决定怎么写 | §业务场景 |
| 示范插件 | capability 服务（`ctx.capabilities` 包装 agent-gateway capability-loader） | 用户拍板"capability 服务（推荐）"；验证"插件消费服务"闭环，第一个真实业务插件 | §功能范围 3 |
| 宿主位置 | 新建 `src/cordis-host/`（业务代码区） | 用户拍板框架隔离进 node_modules；宿主 = 业务代码，放 src/ | §功能范围 2 |
| 模板范式 | 插件骨架模板（apply + inject + Service 子类），coder 复制填业务 | 用户洞察："本质上都是给 coding agent 提供一个模板代码或者框架代码 使得agent在理解业务的情况下 使用有限的模板代价进行开发" | §功能范围 4 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam，大功能必填）

在 **cordis 宿主启动**上测试（单接缝覆盖全部原始目标）：
- 根 ctx 创建成功（Cordis Context 可用）
- capability 服务注册成功（`ctx.capabilities` 可解析）
- 消费插件 inject 闭环（`inject: ['capabilities']` 的插件 apply 执行）
- 配置组合（插件列表从配置加载，缺失服务 → PENDING 不崩溃）
- 模板文件存在（templates/ 下 apply/service/consumer 三模板）

## 决策过程（wayfinder 内化，大块工作必填）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 框架引入 | npm install / vendor 复制 | **npm install** | 用户拍板"隔离第三方框架"= 框架与业务分离；npm 依赖天然满足；dsh vendor 复制是因为它 fork 维护 cordis，本项目直接用发布版无 patch 需求 |
| 2 | 与 workflow | 互补 / 并入 workflow | **互补** | workflow（已建）管流程编排，模板管代码写法——两个正交维度；并入会混淆"流程执行"与"代码范式" |
| 3 | 示范插件 | capability 服务 / toy 插件 | **capability 服务** | 第一个真实业务插件，验证"插件消费服务"闭环有实际价值；toy 插件多一步无收益 |
| 4 | 宿主位置 | src/cordis-host/ / 改造现有模块 | **新建 src/cordis-host/** | 宿主是独立基础设施（ctx + 注册 + 组合），不耦合现有业务模块；改造现有模块会把插件宿主和业务逻辑绑死 |
| 5 | 配置组合 | cordis.yml（dsh 原版）/ 本项目 TS 装配 | **TS 装配**（待 design 定） | 本项目用 TS 直接装配插件列表，不引 YAML 解析（config.ts 已用 TOML，再引 YAML = 新依赖面） |

## 接口定义

### cordis 宿主启动（TS 装配）

```ts
// src/cordis-host/index.ts — 创建根 ctx + 注册插件列表
import { Context } from "@deepseek-ai/cordis";
import { CapabilitiesService } from "./services/capabilities.ts";

export function createHost(plugins: Array<(ctx: Context) => void>): Context {
  const ctx = new Context();
  for (const plugin of plugins) {
    ctx.plugin(plugin);
  }
  return ctx;
}
```

### 插件模板（templates/，coder 复制填业务）

```ts
// 1. 服务插件（提供能力）
import { Service, type Context } from "@deepseek-ai/cordis";
declare module "@deepseek-ai/cordis" {
  interface Context { capabilities: CapabilitiesService }
}
export class CapabilitiesService extends Service {
  constructor(ctx: Context) { super(ctx, "capabilities"); }
  list() { /* ... */ }
  load(name: string) { /* ... */ }
}
export function apply(ctx: Context) { ctx.plugin(CapabilitiesService); }

// 2. 消费插件（依赖服务）
export const inject = ["capabilities"];
export function apply(ctx: Context) { /* ctx.capabilities 已就绪 */ }
```

## 成功标准

1. `@deepseek-ai/cordis` 在 package.json dependencies 中，`npm install` 可解析可运行
2. `src/cordis-host/` 宿主：创建根 ctx + 插件列表装配，运行无异常
3. capability 服务注册成功：`ctx.capabilities.list()` 返回 agent-gateway capability 列表
4. 消费插件 inject 闭环：`inject: ['capabilities']` 插件 apply 执行拿到服务
5. 插件骨架模板 3 份落盘（apply 函数模板 / Service 子类模板 / 消费 inject 模板）
6. 测试全绿 + `npm run check -- --strict` 全绿 + 术语表登记 cordis/插件宿主词条

## 待办/开放问题

- 2026-08-14：宿主模块名确认（src/cordis-host/ 候选）——spec 已定倾向，design 最终定
- 2026-08-14：capability 服务复用 agent-gateway capability-loader 的方式（import 纯函数 vs CLI 调用）——design 定（受 module-boundaries 约束）
- 2026-08-14：配置组合形态（TS 装配 vs config.ts TOML）——design 定

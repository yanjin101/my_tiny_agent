# 开发实例：Cordis 插件化（AI-native 开发范式）

> 创建日期: 2026-08-14 01:40
> 场景: 用户提出"workflow 重构不够彻底，需要更 AI-native 的开发范式"——引入 Cordis 插件框架（dsh 底层，@deepseek-ai/cordis v4.0.1），给 coding agent 提供模板代码/框架代码，让它理解业务后用有限模板代价快速开发（对齐 kimi align.md 的 DI×Scope 模板 + dsh cordis-tutorial 的插件模板）。

## 当前阶段

Orient（实例化完成）→ **Spec** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

`npm install @deepseek-ai/cordis`（隔离第三方框架）+ 新建 `src/cordis-host/` 插件宿主（ctx + 服务注册 + 配置组合）+ 示范插件（capability 服务）+ 插件骨架模板——给 coding agent 提供"复制模板填业务"的 AI-native 开发范式。

## 关键决策/上下文（用户拍板，勿重开）

- **方向（2026-08-14 拍板）**：引入 Cordis 插件框架（用户："我打算引入cordis插件框架 你看看这个框架工作量大不大"）——工作量大不大评估 = 框架 9 文件 2693 行、npm 已发布 v4.0.1（2026-08-13 发布，与 dsh vendor 一致）、依赖仅 2 个——**工作量可控**
- **引入方式（拍板）**：`npm install @deepseek-ai/cordis`——隔离第三方框架（用户意图 = 框架与业务分离，npm 依赖进 node_modules 天然满足，不 vendor 复制）
- **与 workflow 关系（拍板）**：互补——workflow（已建）管流程，本模板体系管代码写法；workflow 决定做什么，模板决定怎么写
- **示范插件（拍板）**：capability 服务——把 agent-gateway 的 capability 加载器包成 `ctx.capabilities` 服务，验证"插件消费服务"闭环
- **两个报告的模板核心（用户洞察）**：
  - kimi align.md = DI × Scope 树移植模板：状态按身份（App/Session/Agent）拆 Service + `registerScopedService` 固定注册范式 + 依赖方向铁律（只能注入自己 scope 或祖先）——模板让 agent 只能写对
  - dsh cordis = 插件化模板：插件 = `apply(ctx)` + `inject` 依赖声明 + 配置组合（cordis.yml）；服务 = `extends Service` + `super(ctx,'name')`——模板固定，能力挂载/卸载自动获得
  - 共同点：不是文档告诉你怎么做（LLM 自觉），而是**代码模板让你只能这么做**（结构强制）

## 本任务判据/验收要点

1. `@deepseek-ai/cordis` 加入 package.json dependencies
2. `src/cordis-host/` 宿主：根 ctx + 服务注册 + 配置组合（插件列表从配置加载）
3. 示范插件：capability 服务（`ctx.capabilities` 包装 agent-gateway capability-loader）+ 消费插件（验证 inject 闭环）
4. 插件骨架模板落盘（coder 复制填业务——对齐 align.md/cordis-tutorial 模式）
5. 测试：宿主启动/服务注册/插件消费/配置组合 + 契约
6. `npm run verify` 全绿 + check --strict 全绿 + 术语表登记 cordis/插件宿主词条

## 待确认项

- [ ] 宿主模块名：src/cordis-host/ vs src/plugin-host/？（spec 定，倾向 cordis-host——语义直白）
- [ ] 配置组合形态：cordis.yml（dsh 原版）vs 本项目 JSON/TS 配置？（design 定，倾向复用项目 config.ts 的 TOML 或直接 TS 装配）
- [ ] 示范插件拆几个：capability 服务插件 + 消费插件 2 个？（design 定）

## 参考

- kimi align.md：kimi-code 仓库 `.agents/skills/agent-core-dev/align.md`（DI×Scope 移植模板——只读参考源，不硬编码路径进文档）
- dsh cordis-tutorial：deepseek-harness 仓库 `docs/cordis-tutorial/`（01-first-plugin/03-services/06-composition 中文版——只读参考源）
- dsh vendor/cordis 源码（@deepseek-ai/cordis v4.0.1，研究源码区）
- 现有模块：src/agent-gateway/（capability-loader 要被包装成服务）、src/workflow/（互补编排层）

# 开发实例：capability 模块（cordis 插件化，AI-native 开发范式）

> 创建日期: 2026-08-14 01:40
> 场景: 用户提出"workflow 重构不够彻底，需要更 AI-native 的开发范式"——引入 Cordis 插件框架（@deepseek-ai/cordis v4.0.1），给 coding agent 提供模板代码/框架代码，让它在理解业务后用有限模板代价快速开发。架构重对齐后：capability 成为依赖 cordis 的独立模块（原 agent-gateway 迁入其 runtime 子模块），workflow 进程内消费 capability 服务。

## 当前阶段

Orient（实例化完成）→ **Spec** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

`npm install @deepseek-ai/cordis` + 新建 `src/capability/` 独立模块（依赖 cordis：ctx.capabilities 服务 + runtime 子模块容纳原 agent-gateway 的 capability-loader/KimiProvider）+ workflow 委派通道改为进程内消费 + 插件骨架模板——AI-native 开发范式底座。

## 关键决策/上下文（用户拍板，勿重开）

- **方向（2026-08-14 拍板）**：引入 Cordis 插件框架（用户："我打算引入cordis插件框架"）——npm 已发布 v4.0.1（2026-08-13，与 dsh vendor 一致），框架 9 文件 2693 行，依赖仅 2 个，**工作量可控**
- **引入方式（拍板）**：`npm install @deepseek-ai/cordis`——隔离第三方框架（框架进 node_modules，业务代码在 src/），不 vendor 复制
- **架构重对齐（拍板）**：**agent-gateway 迁入 capability 子模块**（"相当于 capability 内部使用的 agent runtime 依赖"）——src/agent-gateway/ 物理迁移到 src/capability/runtime/（git mv 保历史），原 spec/design 归档（plan 42 剩余项转移）；capability 对外 = cordis 服务（ctx.capabilities）
- **workflow 消费（拍板）**：进程内服务调用——workflow 执行器改 spawn agent-gateway CLI → 同进程 cordis ctx 装配 capability 插件 → 调 ctx.capabilities.delegate()；仅改委派通道，不整体插件化
- **与 workflow 关系（拍板）**：互补——workflow 管流程，模板管代码写法
- **示范插件（拍板）**：capability 服务（ctx.capabilities 包装 capability-loader）
- **两个报告的模板核心（用户洞察）**：kimi align.md = DI×Scope 模板（状态按身份拆 Service + 固定注册范式 + 依赖方向铁律）；dsh cordis = 插件模板（apply + inject + Service + 配置组合）——共同点 = 代码模板结构强制，不是文档 LLM 自觉

## 本任务判据/验收要点

1. `@deepseek-ai/cordis` 加入 package.json dependencies
2. `src/agent-gateway/` → `src/capability/runtime/` 物理迁移（git mv，代码/测试保留）
3. `src/capability/` 模块：index.ts（apply 注册 ctx.capabilities）+ services/（CapabilitiesService）+ runtime/（迁入的 loader/KimiProvider）+ types.ts + 三件套
4. workflow 执行器委派通道改造：spawn agent-gateway CLI → 同进程 ctx 装配 + ctx.capabilities.delegate()
5. 插件骨架模板落盘（templates/：apply/Service/consumer 三模板）
6. 测试：capability 服务注册/消费闭环 + workflow 委派改造（mock）+ 迁移后原测试仍绿
7. `npm run verify` 全绿 + check --strict 全绿 + 术语表登记 capability/cordis 词条 + AGENTS 树同步

## 待确认项

- [ ] capability 模块名：src/capability/ vs src/capabilities/（spec 定，倾向单数 capability——与 agent-gateway 的 capability 概念一致）
- [ ] workflow 委派改造细节：executor 的 delegate 注入点如何接 ctx.capabilities（design 定）
- [ ] agent-gateway CLI 是否保留最小壳（bridge 兼容）vs 完全移除（design 定，倾向移除——workflow 不再 spawn 它）

## 参考

- kimi align.md：kimi-code 仓库 `.agents/skills/agent-core-dev/align.md`（DI×Scope 移植模板——只读参考源）
- dsh cordis-tutorial：deepseek-harness 仓库 `docs/cordis-tutorial/`（01/03/06 中文版——只读参考源）
- dsh vendor/cordis 源码（@deepseek-ai/cordis v4.0.1，研究源码区）
- 现有模块：src/agent-gateway/（迁入 runtime）、src/workflow/（委派通道改造）

# Plan: capability 模块（cordis 插件化 + agent-gateway 迁移 + workflow 改造）

> 创建日期: 2026-08-14 02:00
> 场景: AI-native 开发范式——引入 Cordis 插件框架，capability 成为依赖 cordis 的独立模块（原 agent-gateway 迁入 runtime 子模块），workflow 委派通道改进程内服务调用，插件骨架模板给 coder 复制填业务。
> 状态：已完成
> 关联 spec: `project_develop_docs/specs/modules/capability.md`
> 关联 design: `project_develop_docs/designs/capability.md`
> Blocked by: plan 42（agent-gateway，迁移来源）、plan 43（workflow，委派改造目标）——均已完成

## 变更范围

- **依赖**：package.json 加 `@deepseek-ai/cordis`（npm install）
- **迁移**：`src/agent-gateway/` → `src/capability/runtime/`（git mv 保历史）——types.ts（重命名错误码 GATEWAY_→CAPABILITY_）、capability-loader.ts、kimi-provider.ts、capabilities/*.md、agent-gateway.test.ts（裁剪核心测试）；**移除 CLI 层**（cli.ts/main.ts/bin.js/registry.ts/output.ts/commands/ + package.json bin 的 agent-gateway 注册 + cliContract 登记）
- **新增**：`src/capability/`——index.ts（apply 注册 ctx.capabilities）、services/capabilities.ts（CapabilitiesService：list/load/delegate）、types.ts（重写）、templates/（apply/Service/consumer 三模板）、三件套（agent.md/README/devlog）
- **改造**：`src/workflow/workflow-executor.ts` 委派通道——spawn agent-gateway CLI → 同进程 ctx 装配 capability 插件 + ctx.capabilities.delegate()；workflow 测试同步
- **文档**：spec/design 新增（已写）；术语表登记 capability/cordis 词条；AGENTS.md 结构树（agent-gateway 条目→capability 条目）；check.config.json module-boundaries 新红线（capability→openhands-* 禁 / workflow→capability 允许）+ cliContract 移除 agent-gateway
- **归档**：agent-gateway 原 spec/design 归档（`specs/modules/archive/` + `designs/archive/`）；plan 42 标"剩余项转移由 plan 44 承接" + 状态改已完成
- 不改动：workflow 编排逻辑本身（仅委派通道）；openhands-client/openhands-mcp 等其他模块

## 验收标准（必填，可验证）

- [x] `@deepseek-ai/cordis` 在 package.json dependencies，npm install 可解析可运行（import 测试通过）——安装成功（3 包），capability 测试 import 通过
- [x] `src/agent-gateway/` 已迁到 `src/capability/runtime/`（git log 保历史），CLI 层移除（package.json bin + cliContract 无 agent-gateway）——git mv RM/R 保留 + CLI 7 文件删除
- [x] `src/capability/` 模块：apply 注册 ctx.capabilities；list/load/delegate 三方法正确（delegate mock，不真实调 kimi）——8 服务测试全绿
- [x] 消费插件 inject 闭环：`inject: ['capabilities']` 插件 apply 执行拿到服务——capability.test.ts 覆盖
- [x] workflow 委派改造：executor 同进程 ctx 装配 + ctx.capabilities.delegate()（不再 spawn agent-gateway CLI），原 workflow 测试仍绿——38 测试全绿
- [x] 迁移后 runtime/ 原测试仍绿（capability-loader/KimiProvider 核心测试）——13 测试全绿
- [x] 插件骨架模板 3 份落盘（templates/：apply/Service/consumer）——含 scope 纪律注释，tsc 可编译
- [x] 术语表登记 capability/cordis 词条 + AGENTS 树同步 + module-boundaries 新红线——terminology.md + AGENTS.md + check.config.json
- [x] 测试全绿（`npm test`）+ `npm run check -- --strict` 全绿——verify 全量 exit 0（25/25 check）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策推翻链完整：capability spec 登记 + workflow spec 头部标注被推翻 + devlog 决策标注 + plan 42 剩余项转移）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-14-capability-review.md——无 🔴，4 🟡 全处置，结论回填 plan）
- [x] postmortem 已落盘 audits/2026-08-14-capability-postmortem.md（复盘与审查报告成对）
- [x] 文档三件套一致（agent.md/README/devlog 与代码同步）/ 模块 README 同步 / AGENTS.md 结构树同步（agent-gateway 条目 → capability 条目）

## 前置条件

- [x] spec 已确认（用户拍板：npm 引入 / agent-gateway 迁入 runtime / workflow 进程内消费 / capability 独立模块 / 模板范式）
- [x] design 已确认（终态 + mermaid 2/2 + 迁移映射）
- [x] plan 42（迁移来源）、plan 43（改造目标）已完成

## 分步执行

### Step 1: 依赖引入 + 模块骨架（npm install + types.ts + 三件套 + 术语表）
- 文件：`package.json`、`src/capability/{types.ts,agent.md,README.md,devlog.md}`、`project_develop_docs/specs/project/terminology.md`
- 改动：`npm install @deepseek-ai/cordis`；types.ts（design §类型定义，错误码 CAPABILITY_*）；三件套（agent.md = subagent 任务书 ≤60 行）；术语表登记 capability/cordis 词条
- 验证：`npm run check -- --strict` 术语/文档项绿；`import { Context } from "@deepseek-ai/cordis"` 类型通过（tsc）
- 回滚：git revert 该 commit

### Step 2: agent-gateway 物理迁移到 capability/runtime/
- 文件：`src/agent-gateway/*` → `src/capability/runtime/*`（git mv）；types.ts 错误码重命名 GATEWAY_→CAPABILITY_；删除 CLI 层（cli.ts/main.ts/bin.js/registry.ts/output.ts/commands/）；package.json bin 移除 agent-gateway；check.config.json cliContract 移除 agent-gateway
- 改动：迁移保历史（git mv）；import 路径同步（runtime 内相对引用）；错误码重命名全仓扫描引用
- 验证：`npm run typecheck` 通过；迁移后 runtime/ 核心测试仍绿
- 回滚：git revert 该 commit（git mv 可逆）

### Step 3: capability 服务（index.ts + services/capabilities.ts + 消费插件 demo）
- 文件：`src/capability/index.ts`、`src/capability/services/capabilities.ts`、`src/capability/consumer/demo.ts`
- 改动：apply(ctx) 注册 CapabilitiesService；list/load 复用 runtime/capability-loader；delegate 复用 runtime/KimiProvider；demo 消费插件（inject: ['capabilities']）
- 验证：单测覆盖服务注册 + 三方法（delegate mock）+ 消费闭环
- 回滚：git revert 该 commit

### Step 4: 插件骨架模板（templates/）
- 文件：`src/capability/templates/apply-plugin.ts`、`service-plugin.ts`、`consumer-plugin.ts`
- 改动：三模板落盘（含 scope 纪律注释——对齐 align.md：状态按身份归 App/Session/Agent，只注入自己 scope 或祖先）
- 验证：模板文件存在 + 类型可通过（tsc 若含类型检查）
- 回滚：git revert 该 commit

### Step 5: workflow 委派通道改造
- 文件：`src/workflow/workflow-executor.ts`、`src/workflow/workflow.test.ts`
- 改动：executor 的 delegate 从 spawn agent-gateway CLI → 同进程 new Context() + ctx.plugin(CapabilitiesService) + ctx.capabilities.delegate()；judge-engine 的 judge 判据委派同步改造；测试 mock 同步（注入 ctx 或 mock delegate）
- 验证：workflow 测试全绿（38+ 用例）；`node src/workflow/bin.js help --json` 契约
- 回滚：git revert 该 commit

### Step 6: 全量验证 + 审查 + 收尾
- 文件：`src/capability/capability.test.ts`（新增服务测试）、`src/test/run-all.ts`（注册）、check.config.json（module-boundaries 红线）
- 改动：capability 服务测试注册；module-boundaries 登记（capability→openhands-* 禁 / workflow→capability 允许）；AGENTS.md 结构树更新
- 验证：`npm run verify` 全绿；对抗式审查（explore 只读，audits/ 落盘）；postmortem 落盘；plan 42 归档标注
- 回滚：git revert 该 commit

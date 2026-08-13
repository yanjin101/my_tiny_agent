# devlog — develop-service（开发流程 cordis 服务插件）过程记忆

> 创建日期: 2026-08-14 05:20
> 场景: 模块级过程记忆——决策/坑/演进/未决四节，防重开已否决决策、防重复踩坑。生命周期随模块：创建 → 活跃（闭环读写）→ 封存（提炼分流）→ 遗忘。

## 决策记录（已拍板，勿重开）

| 日期 | 决策 | 理由 | 预防分流 |
|------|------|------|---------|
| 2026-08-14 | 插件形态 = DevelopService 业务插件（Service 子类：run/stage/listWorkflows） | 用户 AskUserQuestion 拍板"DevelopService 业务插件（推荐）"——开发流程成为可注入服务；排除 workflow 整体插件化（改动面大）与只做示范插件（范围太小） | spec §核心决策 |
| 2026-08-14 | 复用关系 = 复用 workflow-executor（编排/注入/判据/路由不动），DevelopService = 薄服务壳 | 用户 AskUserQuestion 拍板"复用 executor（推荐）"——plan 44 死代码教训（零重复实现） | spec §核心决策 + 本 devlog |
| 2026-08-14 | 消费链 = CLI 装配插件（workflow CLI 进程内 ctx.plugin(DevelopService + CapabilitiesService)） | 用户 AskUserQuestion 拍板"CLI 装配插件（推荐）"——消费链不变，插件被 CLI 薄壳装配 | spec §核心决策 |
| 2026-08-14 | 模块落点 = 新建 src/develop-service/（业务服务层，不塞进 workflow） | 对齐 capability 模块模式（依赖 cordis 的独立模块）；业务服务层 ≠ 编排层 | spec §核心决策 |
| 2026-08-14 | 默认 delegate/loadCapability 走 executor 既有惰性 ctx 机制（不复制 getCapabilitiesCtx 私有机制） | executor 不传 delegate/loadCapability 时自己装配 capability 插件——DevelopService 最简路径，不 import executor 私有函数 | 📖 本 devlog |
| 2026-08-14 | CLI 装配内聚在 run handler（cli.ts 分发层零改动） | 装配是 run 命令专属行为，不污染分发层；help --json 契约不变 | 📖 本 devlog |
| 2026-08-14 | 服务层错误码（ERR_DEVELOP_*）经 run handler normalizeDevelopCode 归一化为 ERR_WORKFLOW_* | CLI 命令面契约保持（对外错误码零变化）——路径形式与名字形式对外表现一致 | 📖 run.ts 实现 + 本 devlog |

> **决策标注**：ERR_DEVELOP_INVALID_OPTIONS / DELEGATION_FAILED 已登记但当前无运行时抛出点（INVALID_OPTIONS 的 stage 缺 step 由类型系统兜底；DELEGATION_FAILED 的委派失败走 executor fail 分支返回 WorkflowResult 而非 throw）——留作未来扩展，不强行制造抛出路径。

## 坑记录（已踩过，勿重复）

| 日期 | 坑 | 避坑方式 | 预防分流 |
|------|-----|---------|---------|
| 2026-08-14 | **设计缺口 workflowDir**：design 的 DevelopRunOptions 无 workflowDir，但 CLI 既有 CliOptions.workflowDir 测试注入需要名字形式在自定义目录加载 | 补 `workflowDir?: string` 字段（CLI 消费必需）——design 回填 | 📖 本 devlog + design 回填 |
| 2026-08-14 | **回归双失败（无码 Error 不可区分）**：CLI 名字路径改走 develop 服务后两个存量测试失败——声明解析失败期望 INVALID_DECLARATION（loader 抛裸 Error）、委派通道异常期望 ERR_WORKFLOW（delegate 抛裸 Error），两者无码无法从 Error 区分来源 | 加载错误在服务层包码（resolveDeclaration catch loader 错误 → 包 INVALID_DECLARATION）；执行错误保持无码（CLI catch 兜底 WORKFLOW_ERROR，对齐 dispatchCommand） | 🔒 测试（存量回归捕获） |
| 2026-08-14 | **TS 合并声明冲突**：services/develop.ts import type { DevelopService } 与本地 class 同名冲突（TS2440/2395） | 去掉 type import + class 不写 implements（capability 同模式——interface + class 同名声明合并） | 📖 本 devlog |
| 2026-08-14 | **evaluate 类型 import**：typeof evaluateJudge 需 import type 自 workflow/judge-engine.ts | type-only import 编译后擦除，不构成对 runtime/ 的运行时依赖（模块边界安全）——但需注释说明 | 📖 本 devlog |

## 演进里程碑

- 2026-08-14：立项——spec/design/plan 46 + 三决策拍板 + agent.md 任务书 + 术语表登记
- 2026-08-14：实现完成（委托 coder agent-165）——DevelopService（run/stage/listWorkflows）+ CLI 装配两插件 + 11 测试全绿（develop-service）+ workflow 53 存量回归全绿；复用 executor 零重写（workflow 模块零改动）
- 2026-08-14：主 agent 文档同步——README + devlog 落盘、design 回填（workflowDir + 错误码归一化）、术语表 + AGENTS 树 + module-boundaries 红线
- 2026-08-14（plan 49 隐含变化）：**stage 服务级 API 保留，CLI 无消费方**——workflow CLI `--step` 语义改单步门禁（plan 49），名字形式 + --step 走 executor 直连（`{startStep, singleStep: true}`），不再经 develop.stage；stage 仍是可用服务级 API（测试直测），未来如需单步门禁给 DevelopRunOptions 加 singleStep 透传（README 接线图已同步）

## 未决与 TODO

- [ ] ERR_DEVELOP_INVALID_OPTIONS / DELEGATION_FAILED 无运行时抛出点——留作未来扩展
- [ ] 对抗式审查 + postmortem + 提交（plan 46 Step 7，主 agent 收尾）
- [ ] agent-core provider 接入（runtime/ 的 DelegationProvider seam——本期仍 kimi）

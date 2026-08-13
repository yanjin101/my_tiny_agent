# plan 47 对抗式审查报告（judge-service 验证裁决 cordis 服务插件）

> 创建日期: 2026-08-14 08:00
> 场景: plan 47（JudgeService 验证裁决服务插件——apply 注册 ctx.judge + judge 方法 + judge-engine 改调）实现完成后，主 agent 委托 explore 子 agent（agent-169）对抗式审查——结果导向复核已完成改动（假设实现有 bug/漏洞/契约破坏，逐条验证），非取证。
> 审查对象: src/judge-service/（index.ts + services/judge.ts + types.ts + judge-service.test.ts）+ src/workflow/judge-engine.ts（parseJudgeVerdict 导出 + judge 分支改调）+ src/workflow/workflow-executor.ts（judgeService 透传）+ src/test/run-all.ts（测试注册）

## 审查结论

**可交付（零 🔴）。** 核心契约（薄服务壳零重复、改调语义零变化、循环依赖安全、错误处理二分、21 用例覆盖、文档/红线/术语表同步）经逐行核对全部成立。2 🟡 + 3 💭 全部处置（见下）。

## 审查重点逐条核对

| 对抗点 | 结论 | 证据 |
|--------|------|------|
| 薄服务壳（零重复实现） | ✅ 复用 parseJudgeVerdict，无重写 | services/judge.ts:20 值 import；judge-engine.ts:186 export |
| judge 方法四语义 | ✅ 全对齐 | capability 缺失 throw judge.ts:65-67；委派失败 fail 非 throw :73-77；契约破坏 throw VERDICT_INVALID 消息原样 :83-90；delegate throw 透传不吞 :70-72 |
| 改调语义零变化 | ✅ diff 逐行核对 | 委派失败 = fail 非异常 / 契约破坏 = throw 穿透（executor 包 JUDGE_FAILED）两分支行为一致；pass/fail detail 模板逐字保留；file/grep/cmd 分支零改动；唯一差异 = 契约破坏错误对象新增 code（增强非破坏） |
| 循环依赖安全 | ✅ live binding 成立 | workflow→judge-service→workflow 环，但顶层零即时调用，所有引用在函数体内；CJS 转译部分 exports 运行时已就绪 |
| executor 无运行时环 | ✅ | workflow-executor.ts:21 import type（type-only 擦除） |
| 错误处理二分 | ✅ | 委派通道失败 = fail 非异常 / 契约破坏 = fatal throw，与 dsh fatal/null 二分一致 |
| 开发流程红线 | ✅ | coder 未改 .md；测试串行；错误码 ERR_JUDGE_*；no-user-path 跳过测试文件 |
| 文档同步 | ✅ | 术语表 terminology.md:188、AGENTS 树 AGENTS.md:172、红线 check.config.json:123-127（reason 注明装配豁免） |

## 🔴 必须修

无。

## 🟡 建议修（全部处置）

| # | 问题 | 证据 | 处置 |
|---|------|------|------|
| 🟡-1 | executor 层 judgeService 注入 seam 无测试覆盖（死 seam 风险）——透传若在重构中断裂测试测不出 | workflow-executor.ts:43（seam）+ :224（透传）；judge-service.test.ts 无 executeWorkflow({judgeService}) 调用（修复前） | 已修（agent-170）：补 executeWorkflow({judgeService 替身}) 测试——替身被调（capability+task）/ reason 进 judge.detail / ok=true→pass→completed、ok=false→fail→aborted；刻意不注入 evaluate（走真实 judge-engine 验证全链路） |
| 🟡-2 | DELEGATION_FAILED 错误码定义但从不抛出，devlog 未记录该决策——码的存在暗示"会 throw"与实现（fail 裁决）矛盾 | judge-service/types.ts:39 定义 + 全项目零引用（修复前） | 已修（主 agent）：devlog 补注同款决策（对齐 develop-service 惯例——"已登记但当前无运行时抛出点，留作未来扩展"） |

## 💭 建议（评估）

| # | 问题 | 处置 |
|---|------|------|
| 💭-1 | 默认 delegate 与调用方 ctx 解耦 → 进程内最多 3 套 CapabilitiesService 并存（各独立 ctx 各 new KimiProvider）+ judge-engine ctx 里装配的 capabilities 未被消费（死装配） | 接受（当前零危害——KimiProvider 无状态、delegate 每次 spawn）；将来 capability 引入有状态时改同 ctx 消费（this.ctx.capabilities ?? 惰性 ctx） |
| 💭-2 | 裁决 JSON 缺 ok 字段路径（{"reason":"x"}）未测——改调前后行为一致（verdict.ok === true 判断），无语义差异 | 接受（低风险边界）；后续如需收紧补一条 |
| 💭-3 | judge() 运行时漏传 opts 会 TypeError 而非 ERR_JUDGE_INVALID_OPTIONS（TS 类型强制 opts 必填，仅 JS 调用方违约触发） | 接受（可忽略）；TS 类型即契约 |

## 验证说明

审查为只读静态核对。处置后主 agent 重跑 `npm run verify` 全绿（exit=0，typecheck + 测试 + check -- --strict + 解耦断言），judge-service 22 + workflow 53 + develop-service 11 全绿。

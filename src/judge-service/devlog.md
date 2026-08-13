# devlog — judge-service（judge 验证 cordis 服务插件）过程记忆

> 创建日期: 2026-08-14 07:30
> 场景: 模块级过程记忆——决策/坑/演进/未决四节，防重开已否决决策、防重复踩坑。生命周期随模块：创建 → 活跃（闭环读写）→ 封存（提炼分流）→ 遗忘。

## 决策记录（已拍板，勿重开）

| 日期 | 决策 | 理由 | 预防分流 |
|------|------|------|---------|
| 2026-08-14 | 服务形态 = JudgeService 验证裁决服务（judge 方法：委派验证 + 裁决解析） | 用户 AskUserQuestion 拍板"JudgeService 验证裁决服务（推荐）"——验证裁决是可注入服务；排除 validation 聚合（确定性判据已在 judge-engine，聚合重复）与只导出纯函数（不算插件） | spec §核心决策 |
| 2026-08-14 | 复用关系 = 复用 parseJudgeVerdict + judge-engine 的 judge 分支改调 ctx.judge（单一实现，消内联） | 用户 AskUserQuestion 拍板"复用+judge-engine 改调（推荐）"——plan 44 死代码教训（双份解析逻辑 = 双份维护） | spec §核心决策 + 本 devlog |
| 2026-08-14 | 模块落点 = 新建 src/judge-service/（独立模块，依赖 cordis） | 用户 AskUserQuestion 拍板"独立模块 src/judge-service/（推荐）"——对齐 capability/develop-service 模式；排除 workflow 子目录（workflow 是编排层不是插件生态） | spec §核心决策 |
| 2026-08-14 | judge 分支收敛 = `opts.judgeService ?? resolveJudgeService()`（注入 seam 优先，默认惰性 ctx 装配）——默认装配放 judge-engine 自身 | executor 透传 undefined 即可（只 type-only 透传不引运行时环）；judge-engine 自持默认装配对齐 capability 惰性 ctx 模式 | 📖 本 devlog + judge-engine 实现 |
| 2026-08-14 | 依赖方向注豁免：judge-engine（workflow 内部组件）值 import JudgeService 用于默认装配——ESM 循环依赖但 live binding 安全（全量测试实证） | spec"judge-service → workflow → capability 单向"措辞需注明装配豁免（workflow → judge-service 是拍板装配链，不禁）——否则红线与实现矛盾 | 📖 本 devlog + module-boundaries 红线措辞 |
| 2026-08-14 | ERR_JUDGE_DELEGATION_FAILED 已登记但**当前无运行时抛出点**（委派失败走 {ok:false} fail 裁决而非 throw）——留作未来扩展，不强行制造抛出路径 | 对齐 develop-service 同款决策（其 devlog 明确记录"已登记但无抛出点——留作未来扩展"）——防维护者误判该码可 catch | 📖 本 devlog |

## 坑记录（已踩过，勿重复）

| 日期 | 坑 | 避坑方式 | 预防分流 |
|------|-----|---------|---------|
| 2026-08-14 | **TS 同名冲突**：services 层 `import type { JudgeService }`（interface）+ 本地 `export class JudgeService` → TS2395「merged declaration 必须全 export 或全 local」 | 项目既定模式 = services 层不 import interface，class 与 types.ts interface 形状一致独立存在（develop-service/capability 同） | 📖 本 devlog |
| 2026-08-14 | **CLI abort 断言误判**：CLI abort 是 `status ok` 包裹（exitCode 0 + data.ok:false），首版断言 exitCode 1 误判 | 存量 workflow 测试 1018 行即此语义——测试断言前先核对既有语义 | 📖 本 devlog |
| 2026-08-14 | **Context 值 import**：`new Context()` 惰性 ctx 装配需值 import `Context`（develop-service 不用 new Context 故 `type Context` 即可，judge-service 不同） | 需要 new Context 的服务模块值 import Context | 📖 本 devlog |

## 演进里程碑

- 2026-08-14：立项——spec/design/plan 47 + 三决策拍板 + agent.md 任务书 + 术语表登记
- 2026-08-14：实现完成（委托 coder agent-168）——JudgeService（judge 方法）+ judge-engine 改调（parseJudgeVerdict 导出 + judge 分支收敛）+ 21 测试全绿（judge-service）+ workflow 53 存量回归全绿（语义零变化：pass/fenced/fail/err/契约破坏/委派异常全路径）
- 2026-08-14：主 agent 文档同步——README + devlog 落盘、术语表 + AGENTS 树 + module-boundaries 红线

## 未决与 TODO

- [ ] verifier capability 声明是否创建（当前 capabilities/ 只有 coder.md，judge 测试全 mock）——声明属能力面，后续按需
- [ ] 对抗式审查 + postmortem + 提交（plan 47 Step 7，主 agent 收尾）
- [ ] agent-core provider 接入（runtime/ 的 DelegationProvider seam——本期仍 kimi）

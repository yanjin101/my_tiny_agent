# plan 52 对抗式审查报告（develop-workflow skill 降级重写——知识源 + workflow 强制收尾）

> 创建日期: 2026-08-14 16:30
> 场景: plan 52（skill 降级为知识源 + 阶段推进走 workflow CLI 强制门禁——重构收尾 10%）实现完成后，主 agent 委托 explore 子 agent（agent-184）对抗式审查——结果导向复核已完成改动（文档声明 ↔ workflow 实际实现逐条核对），非取证。
> 审查对象: .agents/skills/develop-workflow/（SKILL.md + 5 阶段文件）+ AGENTS.md + terminology.md（8 文件纯 .md）

## 审查结论

**可交付（零 🔴）。** 文档声明与 workflow 实际实现（命令语法/单步门禁/self 纯门禁/{instance_file}/五步判据）逐条核对全部吻合，无失真、无矛盾、无残留旧表述；纯 .md 改动范围与 plan 变更范围一致；plan 52 唯一进行中。3 🟡 + 3 💭 全部处置。

## 核心事实核对（全部通过）

| 审查点 | 结论 | 证据 |
|--------|------|------|
| 命令语法 `workflow run --file develop --step <阶段> --instance <实例>` | ✅ 与 run.ts:80-128 一致 | package.json:12 bin |
| 单步门禁（plan 49）跑完即停不连锁 | ✅ 与 executor:426-430 一致 | test:911 |
| self 纯门禁（plan 48）跳过委派只跑 judge | ✅ 与 executor:302-347 一致 | develop.md 五步 type 标注 |
| 五步判据（orient file/design cmd/implement delegate+typecheck/test npm test/verify npm run verify） | ✅ 与 develop.md:17-52 逐一吻合 | SKILL.md 路由表 + 5 阶段文件头部三方一致 |
| {instance_file} 变量未绑定 fail-loud / 单步只查执行步 | ✅ 与 executor:117-160 一致 | test 覆盖 |
| 阶段文件知识细则保留（写作纪律/coder 边界/检查五连/Red lines） | ✅ 未删 | orient:24-66 / design:6-51 / implement:6-50 / test:6-25 / verify:6-35 |
| 两存并行职责清晰（skill=知识源 / workflow=推进强制） | ✅ 无歧义 | SKILL.md:27,40 + 5 文件统一句式 |
| AGENTS.md:120 + 术语表同步 | ✅ 已改 | AGENTS:120 + terminology:165 |
| 残留旧表述（"阶段推进靠 skill 自觉"） | ✅ 零残留 | 全仓 grep 仅历史 research 命中 |
| 纯 .md 任务 / plan 52 唯一进行中 | ✅ | git diff 8 文件全 .md；plans/ 仅 52 进行中 |

## 🔴 必须修

无。

## 🟡 建议修（全部处置）

| # | 问题 | 处置 |
|---|------|------|
| 🟡-1 | SKILL.md 路由表 design 门禁列缩写失真（`cmd: check --strict` 省略 npm run——实际是 `cmd: npm run check -- --strict`） | 已修（主 agent）：改为 `cmd: npm run check -- --strict` |
| 🟡-2 | AGENTS.md:288 路由段未同步 workflow 强制（读者经路由段进入会得"skill 仍是主路径"印象） | 已修（主 agent）：该行补"阶段推进走 workflow CLI" |
| 🟡-3 | 实例文件待确认项残留（已按倾向落地但未勾） | 已修（主 agent）：勾除 + 注"已按倾向落地" |

## 💭 建议（评估）

| # | 问题 | 处置 |
|---|------|------|
| 💭-1 | SKILL.md 生命周期图无 workflow 标注（首次读者只看图回到旧理解） | 已修（主 agent）：图下加"推进 = workflow CLI（见下节）" |
| 💭-2 | SKILL.md 未讲 implement（delegate）时 --instance 是子 agent 任务上下文注入通道 | 接受（plan 45 机制，任务书/develop.md task 已覆盖——不重复展开） |
| 💭-3 | 术语表表格行 "≠ develop-workflow skill" 未补降级表述（主段落已补） | 接受（表格行是 ≠ 语义，可不动） |

## 验证说明

审查为只读静态核对。处置后主 agent 重跑 `npm run verify` 全绿（exit=0，typecheck + 测试 + check --strict + 解耦断言）——纯文档改动不破测试。

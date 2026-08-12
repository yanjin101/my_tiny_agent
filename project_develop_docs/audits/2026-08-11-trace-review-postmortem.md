# Postmortem：plan 31 trace review

> 创建日期: 2026-08-11 22:35
> 场景: plan 31（mytiny-trace review 子命令——复盘聚合器）阶段完成复盘——过程合规、审查报错根因、决策同步、坑预防分流（与 review 成对，audits/2026-08-11-trace-review-review.md）

## 过程概述

用户拍板 review 定位（复盘聚合器：workflow 迭代闭环的指标证据）→ 混合驱动边界（确定性 trivial 只做指标记录，C1-C4 判定全靠 agent）→ 位置选型（mytiny-trace 子命令 B 方案）→ spec/design/plan 31 → 委托 coder（agent-107，移植原项目 review.ts）→ 主 agent 验收（verify 全绿）→ 对抗式审查（agent-108，🔴 无）→ 🟡/💭 处置 → 收尾。

## 审查报错根因分析

| 审查发现 | 根因 | 可避免？ |
|---------|------|---------|
| review.ts 移植差异无注释（failedTools statuses 语义变化） | coder 移植时做了合理语义改进（仅收 error span 状态），但只改了行为没在注释说明——维护者会误判为 bug | ✅ 可避免：移植/适配逻辑变化时注释必写差异（任务书已要求"两处差异注释说明"，coder 漏了一处，审查补上） |
| AGENTS.md 结构树未同步 review | 收尾动作（文档同步）在审查时未完成 | ✅ 流程上 plan 收尾时补（验收标准 8 措辞已含） |
| bin/trace.js 注释漏 html（存量） | 修改命令列表注释时只按任务范围加了 review，存量 html 缺失没顺手补 | 💭 顺手补全（已修） |
| instance_workflow 阶段表漂移（再次） | Step 0 实例化后没随阶段推进更新——plan 30 同坑复现 | ✅ 可避免：阶段切换即更新实例文件（workflow 已有要求，两次漏执行——本次审查再次提醒） |

**共性教训**："实例化文件阶段表不随进度更新"连续两个 plan 复现（30/31）——这个动作太容易被忽略，审查每次都发现。可考虑：实现完成后主 agent 先更新实例文件阶段表再进下阶段（把"更新实例文件"加进阶段切换检查习惯）。

## 决策同步记录

- review 定位：workflow 迭代闭环的"指标证据"（每轮 e2e 后大脑跑 review 拿指标做 C1-C4 判定）
- 位置：mytiny-trace 子命令（B 方案，用户拍板"读 trace 是消费端本职"）
- 混合驱动边界（用户拍板"确定性占比尽可能 trivial 做好重要信息指标的记录 不要复杂化 剩下的靠agent"）：
  - 确定性 = analyzeTrace 纯函数（重要指标记录：耗时/步数/最慢/失败/感知质量/版本）
  - 不做 C1/C4 程序预判、不做跨轮对比（需要历史存储=复杂化）
  - Agent = C1-C4 判定 + 修订方向（动态决策）
  - 行为规范 = 软约束（修改 workflow 前先 review 拿证据，有理有据；版本块附 review 引用）
- 移植适配：根 span subagent→run、traceId 取 spans[0]、perceive 匹配收窄 screen_perceive*、failedTools statuses 仅收 error span

## 坑预防分流

| 坑（现象/根因） | 避免措施 | 分流去向 |
|---------------|---------|---------|
| 移植差异无注释（行为改了注释没改） | 任务书要求移植/适配逻辑变化必写差异注释；审查复核 | 📖 workflow（委托任务书含"移植差异注释"要求——已有，审查补漏） |
| 实例文件阶段表不随进度更新（30/31 连续复现） | 阶段切换即更新实例文件——实现完成后先更新再进下阶段 | 📖 workflow（已有要求，需强化执行习惯） |

## 结论

plan 31 完成：mytiny-trace review 子命令落地（analyzeTrace 聚合 + reviewCommand + 测试 26 用例），verify --strict 全绿，对抗式审查通过，🟡/💭 全处置。review = workflow 迭代闭环的指标证据（确定性 trivial），C1-C4 判定与 workflow 修订决策交给 agent（有理有据：先 review 拿证据再改）。

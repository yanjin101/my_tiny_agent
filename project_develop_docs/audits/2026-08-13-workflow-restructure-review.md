# 对抗式审查报告：工作流粒度重构（plan 41）

> 时间：2026-08-13
> 场景: plan 41 拆分实施后对抗式审查——检查 8+4 文件拆分完整性/内容丢失/红线落地/引用一致性
> 审查方式：git show 取旧版（develop-workflow 281 行 / integration-test-workflow 94 行）逐节对照新 12 文件 + 文档三件套；`npm run check -- --strict` 实测（25 项全绿）

## 总评

拆分主体完成度高（8/4 文件映射落实、红线三层落地、引用真实、check 全绿、AGENTS.md 已同步），审查发现 **4 🔴 + 6 🟡 + 5 💭**，🔴 全修、🟡 高价值项修、其余落盘追踪。

## 🔴 必须修（4 项，全部处置）

| # | 问题 | 证据 | 处置 |
|---|------|------|------|
| 1 | 入口行数超预算：integration-test SKILL.md 61 行 vs ≤45；develop-workflow SKILL.md 71 行 vs ≤70 | `wc -l` 实测 | ✅ 压缩：integration-test 压到 45 行（熔断红线缩为引用 execute.md、实例化/相邻机制合并）；develop-workflow 压到 70 行（workflow 索引精简） |
| 2 | 对话纪律 3 条规则丢失（grill-me 拷问方案 / 复杂决策先读设计文档 / 目录即信息）——spec"无丢失"承诺未兑现 | grep 新 8 文件零命中（AGENTS.md「关于对话」「核心原则」有兜底） | ✅ 补回 orient.md「对话纪律」节（3 条）；AGENTS.md 兜底保留（双登记防单点丢失） |
| 3 | orient.md 红线 2（"无 agent.md 先补再开发"）与同文件正文（"无 agent.md → 读 spec+README+reviewer"）矛盾 | orient.md:55 vs :17 | ✅ 统一正文："无 agent.md 先补再开发（默认）——agent.md 是 subagent 任务书；补前临时兜底可读 spec/README/reviewer，但补 agent.md 是硬动作" |
| 4 | test.md 红线 4/5（测试串行/后台 task 纪律）为新增规则，违背 spec"不增补规则"承诺 | 来源 = src/openhands-tools/agent.md:45、openhandstools-reviewer.md:38、integration-test Step 4 | ✅ spec 核心决策表登记"测试纪律上提"（从模块级坑固化，非新增，含来源） |

## 🟡 建议（6 项）

| # | 问题 | 处置 |
|---|------|------|
| 1 | review-check.md 丢失「历史实例追溯」节（旧版有"模块 README「审查」节记录上次审查实例+时点"） | ✅ 补回（代码审查节加"历史实例追溯"条） |
| 2 | orient.md 丢失"与委托的区别"子句（委托 = coder 可写实现；取证 = explore 只读查证） | ✅ 补回（取证委托节末） |
| 3 | 核心流程表"谁负责"列丢失（Spec=人和 AI 讨论 / Design=AI 起草人确认 / Plan=AI 写人批准） | 📝 落盘——负责人分工信息在 AGENTS.md「模块开发规范」/设计流程中有，入口空间有限不强塞；后续需要时补 SKILL.md 路由表 |
| 4 | integration-test SKILL.md "托管壳"存量措辞（术语表禁"壳"） | ✅ 随重写修复（"agent-server service 常态化"） |
| 5 | test.md 注入点例子矛盾（brain-link 已删 goalMemoryRoot，:10 仍举它） | ✅ 改为 brain-save 的 goalMemoryRoot 注入点（对应生产 GOAL_MEMORY_ROOT） |
| 6 | design 生命周期阶段名过时（写 Spec→Design→Plan→Review→Verify，实际 Orient→Design→Implement→Test→Verify） | ✅ 改 design.md:40 为实际 5 阶段 |

## 💭 小改进（5 项，落盘追踪不修）

1. 拍板原话/实证数据在搬移中被精简删（Step 0 拍板原话、git diff 背景、AgentSwarm 实测数据、对抗式审查实证、坑号标注）——规则指令保留、依据丢失；后续需要溯源时从 devlogs/audits 查
2. orient.md "参考源映射表"路径被精简为名称（无全路径）
3. orient.md 标题"四种 md 定位"与正文（agent.md/README/spec 三角色）不完全对应——"四种"是 AGENTS.md 口径（含 devlog）
4. implement.md 未引用"模块开发规范.md §5"（旧版核心流程表有）
5. plan 41 完成 checklist 未勾（属进行中正常态）

## 结论

- **内容丢失**：🔴2 已补（对话纪律 3 条）+ 🟡1/2 已补——现无关键规则丢失
- **红线与正文一致**：🔴3 已统一；🔴4 已登记来源
- **check**：修复后 25 项全绿（0 错误）
- plan 41 验收标准 1-6 全部可勾选（无丢失/红线落地/入口行数达标/check 全绿/AGENTS.md 同步/自包含）

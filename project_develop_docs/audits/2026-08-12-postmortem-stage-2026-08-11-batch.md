# Postmortem: 2026-08-11 阶段批次复盘（plan 28/29 + e2e 测试 + pit 78/79 + 架构梳理）

> 创建日期: 2026-08-12 03:57
> 场景: 阶段复盘（retrospective skill）——plan 28（观测页重建）→ e2e-goal-closure 测试 + pit 78/79 → plan 29（空闲回收 watchdog）+ 术语/架构梳理（服务托管分工/观测页归属）。per-plan postmortem 已成对落盘（audits/2026-08-11-*），本文件 = 阶段级共性复盘（找共性根因，不逐条流水）。

## 报错点与修复回顾（审查报错汇总）

| 报错 | 修复 | 根因归类 |
|------|------|---------|
| plan 28 🔴3：README 注册表/AGENTS.md 结构树/spec 措辞未同步 | 主 agent 补齐三处 | 文档层（check 盲区） |
| plan 28 🟡4/5：30s 无条件重连断流 + 手动选择被覆盖 | connect() 复用 OPEN + userOverride 标记 | 代码层（交互缺陷） |
| plan 28 🟡7/10：fetch 无超时 + id 双重编码 | AbortSignal.timeout + decode 再 encode | 代码层（健壮性） |
| plan 29 🔴F1：回收后"下次 start 重拉"不可达（防重阻断） | serviceStart 增量补拉三态判定 | 流程层（闭环验证盲区） |
| plan 29 🟡F2：taskkill 失败过度乐观 | Get-Process 确认活/死 | 代码层 |
| plan 29 🟡F3：watchdog fetch 无超时 | AbortSignal.timeout(5s) | 代码层（一致性遗漏） |
| plan 29 🟡F4：env 数值未校验（空串→0 误杀） | parsePositiveNumber 回退 | 代码层 |
| plan 29 🟡F5：ORPHAN_PATTERNS 裸词 | 精确化 + 手动枚举验证 | 代码层（pit 79 教训未扩散） |
| pit 79（测试发现）：stop exit 1 零输出 | killOrphans 模式精确化 + -cmatch | 代码层（自杀误伤） |
| pit 78（测试发现）：goal 不连真实壳 | OPENHANDS_BASE_URL env 注入 | 配置层（service 配置缺口） |

## 共性根因（归类，不逐条流水）

1. **文档同步缺失（check 盲区，2 次出现）**：README 注册表/AGENTS.md 结构树/spec-实现措辞无静态检查——主 agent 验收 git diff 后未主动查文档三处。plan 26/28 postmortem 都记过，**本次复盘确认仍未代码化**（难静态检查：README 内容 vs 代码一致性）。
2. **闭环验证盲区（1 次，plan 29 F1）**：真实冒烟只验正向路径（回收）没验恢复路径（重拉）——"闭环验证先行"原则在服务生命周期的落地盲区。
3. **pit 教训未扩散（2 次，pit 79 → F5）**：pit 79（模式精确）刚修，新代码又用裸词——教训只留在 devlogs，没进"新代码对照既有模式"的检查习惯。
4. **一致性遗漏（2 次，F3 + pit 79）**：新增轮询/fetch 代码没对照既有 readyCheck 模式（超时）。**共性**：委托 coder 实现时，主 agent 验收没做"对照既有实现模式"的一致性检查。

## 预防分流（踩坑闭环）

### 🔒 可代码化 → check（本次已执行）

- **pit 78 env 断言**：service.test 加 OPENHANDS_BASE_URL 注入断言（agent-server 配置注入 / 未配置不注入）——**已执行**（service 29/29 绿）

### 📖 流程约束（高频，进 workflow）

- **主 agent 验收一致性检查**（共性根因 3/4）：委托验收时对照既有模式检查新代码（新服务定义 → 对照其他 defs 的 env/超时/模式精确性）——develop-workflow ⑤ git diff 验收已有框架，本次确认执行到位即覆盖
- **真实冒烟含恢复路径**（共性根因 2）：服务生命周期类真实冒烟，判据必须含"回收/停止 → 恢复/重拉"双向——plan 29 验收已补增量补拉判据

### 📝 案例留档（低频）

- 文档同步 check 盲区：**沉淀 check 项是演进目标**（serviceDefs key vs README 注册表行一致性可静态比对——技术可行，排期做）；当前靠 develop-workflow ⑤ git diff 验收软约束
- pit 78/79 已落 devlogs（2026-08-11 两份）

## 结论

- 本阶段 4 个 plan 级交付（观测页/空闲回收/e2e 闭环/架构术语）全部闭环，verify + check 全绿
- 审查报错 10 项**全部可自我拦截**（时机问题：验收/冒烟时该做的检查没做全，不是能力问题）——改进 = 验收动作标准化（git diff 后主动查文档三处 + 对照既有模式 + 双向冒烟）
- 决策同步无腐化（术语表/spec 决策表全更新）
- 遗留：文档同步 check 项（演进目标）；watchdog 💭 F7-F9（低危）

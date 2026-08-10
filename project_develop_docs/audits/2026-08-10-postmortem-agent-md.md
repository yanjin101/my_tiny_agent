# Postmortem: 2026-08-10 模块 agent.md 机制落地（plan 17）

> 时间：2026-08-10
> 场景: 模块 agent.md（AI 开发指南）机制落地——三种 md 本体论从理念到实现 + check 程序化防腐化 + 试点 3 模块。阶段复盘：过程合规 + 审查根因 + 预防分流。
> 工作流：Spec → Design → Plan → Implement → Review → Verify → Commit（完整）
> 角色链：主 agent（implementer + verifier）+ 对抗式审查（agent-48）

## 做了什么

1. agent.md 机制：每个 src/ 模块一份 AI 开发指南（世界观 Scope 表 / 接口规范落点 / 开发纪律 ≤15 / 文档地图，≤60 行）
2. check 程序化：module-structure 加 requireAgentMd + 新 checker agent-md-rules（size + freshness）
3. SKILL 更新：develop-workflow 加"进模块先读 agent.md"
4. 试点 3 模块：openhands-client / serve / ocr

## 自检结果

| 检查项 | 结果 |
|--------|------|
| spec→design→plan 时序 | ✅ 完整（research 判定 → spec → design → plan） |
| 实施后对抗式审查 | ✅ agent-48 发现 2🔴+5🟡 |
| 决策变更同步 spec | ✅ |
| **postmortem** | ✅ 本文件（与审查报告成对） |
| verify | ✅ 全绿（module-structure 4 + agent-md-rules 6 + 25 check 项） |

## 发现的问题

### 根因 1：新 checker 接入 runner 时漏了 isCheckEnabled map（E1）

加新 checker 只改了 import + CHECKERS 数组，**漏了 `isCheckEnabled` 的 name→configKey 映射**——导致 enabled 开关形同虚设（设 false 检查照跑）。这是 check 引擎扩展的标准步骤缺失，**不是新问题，是既有模式没走全**（参照既有 24 个 checker 的注册模式，少抄了 map 那行）。

**预防**：加新 checker 的完整步骤 = import → CHECKERS 数组 → **isCheckEnabled map** → config 类型 → default-config → 项目 config → run-all 注册测试。写进 develop-workflow SKILL「检查项」或 agent.md 开发纪律？——这是 check 引擎自身的开发纪律，应进 check 模块的 agent.md（当前无，归阶段 C）。

### 根因 2：design 与 plan 决策不同步（E2）

design 写"requireAgentMd 默认 true"，但 plan Step 1 拍板"默认 false（试点期间）"——design 先写（假设真），plan 后改（试点策略），design 没回改。**同一份三件套内部自相矛盾**。

**预防**：写 plan 时若决策与 design 冲突，必须回改 design（三件套一致性是硬要求）；本次靠对抗式审查抓出。

### 根因 3：试点 agent.md 内容有"假纪律"（W1）和"混入他模块状态"（W2）

serve/agent.md 写"只 import 门面"——但代码深 import TraceRecorder（门面瘦身决策）；openhands-client/agent.md 把 serve 的 eventBuffer/COMMANDS 写进自己世界观表。**从 README/记忆写 agent.md 时凭印象，没对照代码取证**。

**预防**：写 agent.md 必须**对照代码取证**（grep 实际 import/符号，不凭 README 印象）——这正是 agent.md 的 freshness check 能查路径、查不了语义的部分，靠写作者纪律 + 对抗式审查兜底。

## 改进措施（预防分流）

| 坑 | 分流去向 |
|----|---------|
| 新 checker 接入漏 isCheckEnabled map | 📖 check 引擎开发纪律——归阶段 C check 模块 agent.md 开发纪律条 |
| design/plan 决策不同步 | 📖 三件套一致性（写 plan 时决策变化必须回改 design）——既有纪律，本次靠审查兜底 |
| 写 agent.md 凭印象不取证 | 📖 写 agent.md 必须对照代码 grep 取证（语义部分 freshness 查不了，靠纪律 + 审查） |

## 下次如何避免

1. 扩展 check 引擎：完整 7 步（import/数组/map/config 类型/default-config/项目 config/run-all），逐项核对
2. 写 agent.md：先 grep 代码取证（import/符号/状态归属），再动笔；三件套同步
3. 新机制落地 = research → spec → design → plan → 试点 → 审查 → 铺开（阶段 C 按此节奏）

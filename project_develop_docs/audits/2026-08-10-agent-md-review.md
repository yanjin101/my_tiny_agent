# Review: 17-agent-md 对抗式审查报告（模块 agent.md 机制）

> 时间：2026-08-10
> 场景: 模块 agent.md 机制落地（plan 17——三种 md 本体论 → AI 开发指南 + check 程序化）实施完成后后台对抗式审查的发现与处置落盘。

## 审查阵容

- **agent-48**（new 实例，explore）：check 引擎正确性（size/freshness 正则、runner 注册、config 合并）+ 文档一致性（spec/design/plan + 三份试点 agent.md 语义核验）+ 流程（plan ticket、requireAgentMd 开关）

## 发现与处置

### 🔴 Error（2 条，全修）

| # | 发现 | 处置 |
|---|------|------|
| E1 | runner `isCheckEnabled` map 漏注册 "agent-md-rules" → `config.checks.agentMdRules.enabled` 永远不生效（设 false 检查照跑，破坏"全 disabled 兜底"契约） | ✅ runner.ts map 加条目 |
| E2 | design 写"requireAgentMd 默认 true"，实现/plan 是 false（试点期间）——设计文档与决策不符 | ✅ design 改"默认 false（试点期间），试点后翻 true（阶段 C）" |

### 🟡 Warning（5 条，全修）

| # | 发现 | 处置 |
|---|------|------|
| W1 | serve/agent.md rule 7"只 import 门面"是假纪律——serve.ts 深 import TraceRecorder（门面瘦身决策不 re-export） | ✅ 措辞改"门面 + 同模块子路径（trace-recorder 既有事实）" |
| W2 | openhands-client/agent.md 世界观表混入 serve 状态（eventBuffer/COMMANDS 是 serve 组件）——本体论违规 + 重复 | ✅ 删行，改"事件总线 EventBus（本模块真实组件）" |
| W3 | size 行数 off-by-one：尾随换行算行 → 恰好 60 行误报超限 | ✅ `replace(/\n$/, "")` + 边界测试（60 行 + 尾换行 → pass） |
| W4 | module-structure.test.ts 不存在，requireAgentMd 分支零覆盖 | ✅ 补测试（4 用例：requireAgentMd 三态 + skipModules）+ run-all 注册 |
| W5 | no-process-timestamp 豁免过宽（裸"创建日期:"全局生效，会豁免代码注释里的过程性日期）+ 冗余 | ✅ 删裸模式，保留精确 `> 创建日期:`（agent.md 头部 blockquote） |

### 🔵 Info（处置）

- I4/I5 spec/design 命名与实现统一（structure/size/freshness 三合一 vs requireAgentMd + agent-md-rules）——docRef 统一带 project_develop_docs/ 前缀（I6）
- I9 Scope 标签用规范值（"App 级复用"→"App（无状态复用）"）
- I1 default-config 缺 planTicketClosure/cliContract 键（存量，非本次）——留档
- I2/I3/I7/I8/I10 低优先——留档追踪（statSync isFile 比 design 多一条件/PATH_REF_RE glob 边界/collectAgentMds 无 SKIP_DIRS/--only 未注册/AGENTS.md 结构树同步归收尾）

## 合规确认（做得对的）

- **三份试点 agent.md 语义核验全对**：resetTaskState WAITING 清 session_id（防复用死锁）、serve 静态托管防护（normalize+sep + isFile + try/catch）、SHELL_BASE_URL 转义（`\u003c`/`\u003e`）、parseLimit（NaN/0/负 → 400）、connectEventsWs 关旧 WS、ocr parseV6Dict（U+3000 + `''` 转义）——agent.md 纪律与代码事实逐条一致
- **freshness 引用**：20 个路径全部真实存在
- **requireAgentMd 保持 false 正确**：翻 true 后 13 个模块缺 agent.md → 13 error（阶段 C 铺开，本 plan 不强制）
- **行数/规则合规**：47/43/44 行，纪律 9/8/8 条

## 统计

| 级别 | 数量 | 处置 |
|------|------|------|
| 🔴 Error | 2 | 全部修复 |
| 🟡 Warning | 5 | 全部修复 |
| 🔵 Info | 10 | 4 处置，6 留档追踪 |

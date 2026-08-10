# Plan: 17-agent-md — 模块 agent.md 落地（三种 md 本体论 → AI 开发指南 + check 程序化）

> 创建日期: 2026-08-10 09:50
> 场景: 研究 kimi-code 模块 AGENTS.md 机制（research/2026-08-10-0931）后判定高可行——本项目三种 md 本体论只有理念、0 落地。本 plan 落地：每个 src/ 模块一份 agent.md（进模块先读的 AI 开发指南）+ check 三项程序化防腐化 + 试点 3 模块。
> 状态：已完成（2026-08-10 实施 + 对抗式审查处置闭环（E1 runner map 漏注册/E2 design 默认值/W1 serve 假纪律/W2 世界观混入/W3 行数边界/W4 测试覆盖/W5 豁免过宽 全修）+ 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/modules/agent-md.md`
> 关联 design: `project_develop_docs/designs/agent-md.md`
> Blocked by: 无——可立即开工（研究结论已出）

## 变更范围

- 新增/修改文件：
  - `project_develop_docs/specs/modules/agent-md.md`（spec）+ `project_develop_docs/designs/agent-md.md`（design）——已写
  - `built-in-cli/check/src/checkers/module-structure.ts`（加 requireAgentMd）+ `agent-md-rules.ts`（新：size + freshness）+ 测试
  - `project_develop_docs/specs/project/check.config.json`（moduleStructure 加 requireAgentMd + agentMdRules 配置）
  - `.agents/skills/develop-workflow/SKILL.md`（加"进模块先读 agent.md"）
  - 试点模块 agent.md：`src/openhands-client/agent.md` + `src/openhands-serve/agent.md` + `src/ocr/agent.md`
  - `AGENTS.md` 结构树（module-structure 描述补 requireAgentMd 或 agent.md 提及）
- 不改动：各模块 README/types.ts（agent.md 是新增独立文件）；built-in-cli/ 不建 agent.md（Out of Scope）

## 验收标准（必填，可验证）

- [x] 1. `agent-md-rules.ts` 存在，测试全绿（size 超限/freshness 失效引用 → error；6 用例含 60 行边界）
- [x] 2. module-structure 加 requireAgentMd：src/ 模块无 agent.md → error（测试 4 用例覆盖）
- [x] 3. 试点三模块 agent.md 写完（openhands-client/serve/ocr），≤60 行 + 热路径 ≤15 条（实测 47/43/44 行，纪律 9/8/8 条）
- [x] 4. `npm run check` 全绿（25 项含 agent-md-rules；requireAgentMd 保持 false——其余 18 模块阶段 C 铺开）
- [x] 5. develop-workflow SKILL 有"进模块先读 agent.md"指引
- [x] 6. 全量 verify 通过 + 对抗式审查处置闭环（E1-E2 + W1-W5 全修）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策表/成功标准）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-agent-md-review.md，结论回填 plan）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-agent-md.md（复盘与审查报告成对——先审查后复盘，两项各自独立勾选；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步

## 前置条件

- [x] spec 已确认（research 判定高可行，用户拍板"开始"）
- [x] design 已确认（模板结构 + check 三项）

## 分步执行

### Step 1: module-structure 加 requireAgentMd

- 文件：`built-in-cli/check/src/checkers/module-structure.ts` + `check.config.json`
- 改动：config 加 `requireAgentMd`（默认 false——试点期间不强制全部）；checker 加 `MODULE_AGENT_MD_MISSING`（requireAgentMd=true 且无 agent.md → error）
- 验证：module-structure.test 补用例

### Step 2: 新 checker agent-md-rules.ts（size + freshness）

- 文件：`built-in-cli/check/src/checkers/agent-md-rules.ts` + 测试
- 改动：
  - size：行数 ≤60（error AGENT_MD_TOO_LONG）；热路径规则（`^\d+\. ` 编号行）≤15（error AGENT_MD_TOO_MANY_RULES）
  - freshness：反引号内路径（`src/` 开头的相对路径、`project_develop_docs/` 下的路径、`.agents/` 下的路径）→ existsSync 校验（error AGENT_MD_STALE_REF）
  - config `agentMdRules: { enabled, maxLines: 60, maxRules: 15, severity }`
- 验证：单测（超行数/超规则/失效引用 → error；合法 → pass）

### Step 3: check.config.json 注册 + SKILL 更新

- 文件：`check.config.json`（moduleStructure.requireAgentMd + agentMdRules）+ `develop-workflow/SKILL.md`（Implement 节加"进模块先读 agent.md"）
- 验证：`npm run check` 不报配置错

### Step 4: 试点三模块 agent.md

- 文件：`src/openhands-client/agent.md` + `src/openhands-serve/agent.md` + `src/ocr/agent.md`
- 改动：按模板 4 节写（世界观 Scope 表 / 接口规范落点 / 纪律 ≤15 / 文档地图），从 spec 决策表 + README + reviewer 已知坑提炼
- 验证：`npm run check` 全绿（三份过 size/freshness）；行数 ≤60

### Step 5: 试点后放开 requireAgentMd

- 文件：`check.config.json`
- 改动：requireAgentMd 从 false 改 true（试点验证后，src/ 模块都强制）
- 注意：其余 18 模块无 agent.md → check 会报 MODULE_AGENT_MD_MISSING——**处置**：本 plan 只试点 3 个，其余模块 agent.md 归阶段 C（另立 plan）；本 plan 结束前 requireAgentMd 保持 false，或为未试点模块加 skipModules 过渡（避免 check 红）
- 验证：check 全绿

### Step 6: 验证 + 审查 + 提交

- 验证：`npm run verify` 全绿
- 对抗式审查：agent-md 机制审查（模板/check 正确性 + 试点内容质量）
- 提交：按 plan 边界分批

## 回滚方式

- `git revert` 对应提交（check 改动/试点 agent.md 可整体回退）
- agent.md 是新增文件，删除即回滚（不影响现有代码）

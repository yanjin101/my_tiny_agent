# Plan: 18-agent-md-rollout — 阶段 C：铺开 13 模块 agent.md（子模块开发委托实测）

> 创建日期: 2026-08-10 10:30
> 场景: plan 17 试点 3 模块（openhands-client/serve/ocr）验证 agent.md 机制有效后，铺开剩余 13 个 src/ 模块。同时**实测子模块开发委托链路**（develop-workflow「子模块开发委托」节刚补）：主 agent 开 coder subagent 并行写 agent.md，验证"不占主 agent 上下文"是否成立。
> 状态：已完成（2026-08-10 AgentSwarm 13 子 agent 并行委托完成 + 主 agent 统一验证全绿 + 对抗式审查处置闭环 + 全量 verify 通过）
> 关联 spec: `project_develop_docs/specs/modules/agent-md.md`
> 关联 design: `project_develop_docs/designs/agent-md.md`
> Blocked by: 17-agent-md（已完成）——试点验证 + check 三项就位

## 变更范围

- 新增 13 个 `src/{模块}/agent.md`：
  - 有 spec + reviewer：openhands-cli / openhands-tools / screen-tools / screen-mcp / hooks / subagent-runtime
  - 有 spec 无 reviewer：tools（tool-system-v2）/ memory / tui（tool-system-v2 相关）
  - 无独立 spec 纯 README：compaction / cli-harness / agent-profiles / helpers
- 修改：`check.config.json`（requireAgentMd false → true——全部模块有 agent.md 后强制）
- 委托机制：主 agent 不逐模块写，AgentSwarm 并行 coder subagent（每组 2-3 模块）

## 验收标准（必填，可验证）

- [x] 1. 13 个 src/ 模块 agent.md 写完（共 16 个含试点），全部 ≤60 行 + 纪律 ≤15 条（实测 35-52 行，纪律 6-14 条）
- [x] 2. `npm run check` 全绿（agent-md-rules size/freshness 全过；requireAgentMd=true 后 MODULE_AGENT_MD_MISSING 零报）
- [x] 3. 抽查语义：openhands-tools（per-session keyed Map 对照 spec）/hooks（observe-only 对照 bridge.ts）/tui（红线对照 check.config.json）核验属实
- [x] 4. 委托链路有效：13 模块并行 subagent 完成，主 agent 仅收 SubagentResult 摘要 + 统一验证（上下文未被实现细节填满）
- [x] 5. 全量 verify 通过（agent-md-rules 7 + module-structure 4 测试全绿）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表/成功标准）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-agent-md-rollout-review.md，结论回填 plan）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-agent-md-rollout.md（复盘与审查报告成对——先审查后复盘，两项各自独立勾选；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步（结构树 src/ 模块描述补 agent.md——16 模块全覆盖）

## 前置条件

- [x] spec/design 已确认（plan 17 试点验证通过）
- [x] 委托机制已补（develop-workflow「子模块开发委托」节 + agent-profiles implementer 前置）

## 分步执行

### Step 1: AgentSwarm 并行委托（6 组 coder subagent）

- 分组：
  - G1：openhands-cli + openhands-tools（有 spec + reviewer，素材最全）
  - G2：screen-tools + screen-mcp（有 spec）
  - G3：hooks + subagent-runtime（有 spec）
  - G4：tools + memory（有 spec/README）
  - G5：tui + compaction + cli-harness（无独立 spec，纯 README + 代码）
  - G6：agent-profiles + helpers（无独立 spec，纯 README + 代码）
- prompt 模板：a) 先读 `specs/modules/agent-md.md`（模板结构）+ 参考试点 `src/openhands-client/agent.md`；b) 读目标模块素材（spec/README/reviewer）；c) **对照代码取证**（grep import/符号，不凭 README 印象）；d) 写 agent.md（4 节 + ≤60 行 + 纪律 ≤15）；e) 引用路径必须真实存在（freshness check 会拦）
- 验证：subagent 返回 SubagentResult（模块 + 行数 + 纪律条数）

### Step 2: 主 agent 收尾验证

- 文件：`check.config.json`（requireAgentMd → true）
- 改动：全部模块有 agent.md 后翻 true（MODULE_AGENT_MD_MISSING 程序化强制）
- 验证：`npm run check` 全绿 + 抽查 3 份语义核验 + `npm run verify`

### Step 3: 审查 + 提交

- 对抗式审查：抽查 agent.md 质量（假纪律/混入他模块状态/Scope 错）
- 提交：按模块边界分批

## 回滚方式

- agent.md 是新增文件，删除即回滚；requireAgentMd 翻 true 可改回 false
- 委托 subagent 若产出质量问题 → 主 agent 修复或重委托该模块

# Plan: 20-judge-agent — judge agent 落地（verdict JSON 模板 + 验证消息模板 + judge CLI）

> 创建日期: 2026-08-10 03:45
> 场景: spec `specs/judge-agent.md` 决策表已定（独立 judge agent 验收大脑任务，手动触发，kimi acp），但**无实现**（查证：src/ 无 judge 代码，openhands-mcp commands/judgment.ts 是控制面 confirm/finish 非 judge 验证；plans/ 无专项 plan）。本 plan 落地：verdict JSON 结论模板 + 验证消息模板 + `openhands-mcp judge` 命令 + 工具面接线（复用现有接口，不新建 runtime）。
> 状态：已完成（2026-08-10 实施 + 真实冒烟 verdict pass（3 条事件流证据）+ 双路对抗式审查 1🔴+9🟡+12💭 全处置（🔴 会话隔离 sessionId 标签修复）+ 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/judge-agent.md`
> 关联 design: `project_develop_docs/designs/judge-agent.md`（v1：模板/命令/工具面设计）
> Blocked by: 15-session-reuse（已完成——sessionPrompt 复用/fallback 基础）+ 16-brain-dashboard（已完成——serve events 查询）

## 变更范围

- 新增/修改文件：
  - `src/openhands-mcp/commands/judge.ts`（**新增**：judge 命令——spawn/resume judge session + 组装验证消息 + 轮询 verdict + JSON 解析校验）
  - `src/openhands-mcp/registry.ts`（挂载 judge 命令）
  - `src/openhands-mcp/commands/judge.test.ts`（**新增**：单测——复用/sessionNew 分支、消息模板组装、verdict 解析容错、MALFORMED/TIMEOUT 错误码）
  - `src/openhands-mcp/types.ts`（如需：judge 参数类型）
  - 文档：spec §成功标准勾选 + design 同步 + openhands-mcp README 命令表补 judge
- 不改动：openhands-client 状态机语义（新增 `sessionOps` 会话直通薄封装：types.ts SessionOps 接口 + commands.ts client.sessionOps + index.ts re-export，**不改状态机/不污染被管会话**）；壳/kimi（外部项目零改动）；官方 goal 循环（spec 决策）

## 验收标准（必填，可验证）

- [x] 1. `openhands-mcp judge` 注册（help --json 含 judge + 参数 schema）且 CLI Harness 合规（单测断言 required=["acceptance","brain-session"]）
- [x] 2. verdict 解析：容错提取 JSON（```json 块/前后缀/平衡对象扫描）+ 枚举校验（pass/fail）+ 非 JSON/非枚举 → `ERR_JUDGE_VERDICT_MALFORMED`（单测 6 断言覆盖含尾随 }/前置 {）
- [x] 3. 证据组装：验证消息含验收标准（--acceptance）+ 大脑事件流（sessionEventsSearch，>8KB 写临时文件注入路径深查）+ trace（--trace 时 exec mytiny-trace 分析注入，失败回退 `.mypi/traces/{id}.jsonl` 绝对路径）（单测断言消息文本）
- [x] 4. 复用语义：`--session` → sessionPrompt 复用；无 → sessionNew spawn（单测断言调用序列）
- [x] 5. 轮询等待：发消息后轮询 judge 状态到 finished → sessionFinalResponse 读 verdict；超时（--timeout）→ `ERR_JUDGE_TIMEOUT`；终态非 finished（error/stuck）提前返回（单测覆盖状态序列 + 快速失败）
- [x] 6. 全量 `npm run verify`（--strict）全绿（18 judge 单测 + 会话隔离 2 测试 + 全量）+ 真实冒烟 verdict pass + 对抗式审查 + postmortem 闭环（audits 成对）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（成功标准勾选 + 待办 2"验证消息模板"落地登记 design §3）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/2026-08-10-judge-agent-review.md，1🔴+9🟡+12💭 全处置）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-judge-agent.md（复盘与审查报告成对——先审查后复盘，两项各自独立勾选；勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design 终态无过程残留——trace 分析/事件深查/边界补记已同步 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（openhands-mcp 命令表 15→16 + 错误码补 judge 专属码 + 结构树 judge.ts；openhands-client 核心 API 补 sessionOps）
- [x] AGENTS.md 结构树 + 移植节奏同步（如需——无新目录则无需，判断留痕）

## 前置条件

- [x] spec 已确认（specs/judge-agent.md 决策表，用户 2026-08-10 拍板"开工"）
- [x] design 已确认（designs/judge-agent.md v1，本 plan 前置取证：无 judge 实现、复用接口齐备）

## 分步执行

### Step 1: 实现 judge 命令

- 文件：`src/openhands-mcp/commands/judge.ts` + `registry.ts`
- 改动：
  - judge 命令参数：`--acceptance`（必填）/ `--brain-session` / `--session` / `--events-limit`（默认 50）/ `--trace` / `--workdir` / `--timeout`（默认 300）
  - 流程（design §4 时序）：无 --session → sessionNew（kimi acp）→ 组装验证消息（模板 + acceptance + 事件流 + trace）→ sessionPrompt → 轮询 sessionListFull 到 finished（有界 timeout）→ sessionFinalResponse 读输出 → 解析 verdict JSON
  - 错误码：`ERR_JUDGE_VERDICT_MALFORMED` / `ERR_JUDGE_TIMEOUT` / 复用 transport 错误
  - 证据注入：事件流（sessionEventsSearch limit 默认 50，>8KB 截断 + 提示深查）+ trace（`--trace` 时注入 `.mypi/traces/{id}.jsonl` 路径，不子进程调 CLI）
- 验证：registry 挂载 + help --json 含 judge

### Step 2: 测试

- 文件：`src/openhands-mcp/commands/judge.test.ts`
- 用例：复用分支（--session → sessionPrompt）/ spawn 分支（无 session → sessionNew）/ 消息含 acceptance+事件流 / verdict 解析（```json 块 + 前缀容错）/ verdict 非枚举 → MALFORMED / 超时 → TIMEOUT / 状态序列轮询
- 验证：`npm run test`（openhands-mcp 相关）

### Step 3: 全量验证 + 文档闭环

- 文件：spec §成功标准 + openhands-mcp README 命令表 + design 终态核对
- 验证：`npm run verify`（--strict 已固化）

### Step 4: 对抗式审查 + postmortem + 闭环

- 文件：audits/2026-08-10-judge-agent-review.md + audits/2026-08-10-postmortem-judge-agent.md
- 验证：plan 状态"已完成" + 验收全勾 + 完成 checklist 全勾

## 回滚方式

- `git revert` 对应提交（judge.ts + registry + test 可整体回退）
- 复用接口/壳/kimi 零改动（无回滚面）
- spec 成功标准勾选回退 = 还原 §成功标准

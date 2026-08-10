# Plan: 25-judge-steer-split — judge/steer 拆两版本（验证裁决 vs 监督纠偏）

> 创建日期: 2026-08-10 18:30
> 场景: 用户拍板拆两版本——"3我说要拆开两个版本啊"（方向 3）。judge 英文原语 = 裁决，但监督桥要的是**纠偏**（steer）——当前 `/api/judge/check` 监督端点名字带 judge 语义却是监督纠偏，judge 一词混用验证裁决 + 监督纠偏两场景。拆分：**judge = 验证裁决**（openhands-mcp judge 命令：trace 唯一证据 + verdict JSON——语义正确保留）；**steer = 监督纠偏**（serve 监督端点 + 监督桥：提醒文本——从 judge 命名解耦）。runSubagent 骨架保持通用（拆的是命名与端点，非骨架）。
> 状态：已完成（2026-08-10 委托 coder 实现（agent.md 作任务书）+ 主 agent 验收（抽查 + 残留清理：subagent-mcp 描述/README/brain-subagent 文档）+ 双路对抗式审查 2🟡+5💭 全处置（404 测试补/spec 重写对齐/plan 清单补记/mock 改名）+ 全量 verify 全绿（serve 36 + judge 25 + check 25/25））
> 关联 spec: `project_develop_docs/specs/modules/subagent-bridge.md`（决策表"命名现状"→ 拆两版本 + 端点/响应字段 steer）
> 关联 design: `project_develop_docs/designs/subagent-bridge.md`（v2：端点/常量/响应字段 steer 命名，骨架保持通用）
> Blocked by: 24-subagent-timing（已完成——监督纠偏机制定型）

## 变更范围

- 新增/修改文件：
  - `src/openhands-serve/serve.ts`（`POST /api/judge/check` → **`POST /api/steer/check`**；`DEFAULT_SUPERVISOR_TASK` → **`DEFAULT_STEER_TASK`**；响应字段 `judge_session` → **`steer_session`**；注释同步 steer 语义）
  - `src/openhands-serve/types.ts`（`JudgeCheckRequest` → **`SteerCheckRequest`**）
  - `src/openhands-serve/serve.test.ts`（端点路径/类型/断言更新：监督端点测试 → `/api/steer/check` + `steer_session`；补旧路径 404 测试；mock 改名 steerMock）
  - `src/openhands-serve/scripts/supervisor-bridge.sh`（检查模式 curl 端点 `/api/judge/check` → `/api/steer/check`；头部注释同步）
  - `src/openhands-serve/README.md`（监督桥节端点名 + judge/steer 语义区分）
  - `src/openhands-serve/agent.md`（监督端点命名 steer；judge/steer 区分）
  - `src/openhands-client/README.md`（run-subagent 描述微调：judge 验证 / steer 监督端点）
  - `project_develop_docs/specs/project/terminology.md`（**新增词条**：judge = 验证裁决 / steer = 监督纠偏——防止后续混用）
  - `src/openhands-tools/subagent-mcp/subagent-mcp.ts`（subagent_status 工具 description 监督语义残留"一个 judge 轮询多个执行者"→"一个监督者（steer）"——验收标准 5 的 grep 范围，主 agent 清理，工具契约零改动）
  - `src/openhands-tools/README.md`（大脑 workflow 节同残留清理——同上）
  - `project_develop_docs/specs/modules/brain-subagent.md` + `designs/brain-subagent.md`（正文"一个 judge 轮询多个执行者"残留 → 监督者（steer）+ 旧路径 `/api/judge/check` → `/api/steer/check`；决策表用户原话引用保留）
  - spec/design 已同步（本 plan 前置完成）
- **实现方式：委托 coder subagent**（agent.md 作任务书）→ 主 agent 验收（抽查 serve 端点/桥 + spec/design 同步）
- **不改动**：runSubagent 骨架（通用，judge/steer 共用——零改动）；judge 命令（验证裁决保留——`src/openhands-mcp/commands/judge.ts` 零改动）；subagent-mcp **工具契约**（name/schema 零改动；description 监督语义残留清理见变更范围）；异步 subagent 端点（`/api/subagent/start` 通用，无 judge 语义）；壳/kimi 宿主

## 验收标准（必填，可验证）

- [x] 1. serve 监督端点改名：`POST /api/steer/check` 存在（响应 `{reminder?, steer_session}`）；`POST /api/judge/check` 不再存在（404）——serve 测试绿（36 passed，含旧路径 404 断言）
- [x] 2. 常量/类型解耦：`DEFAULT_STEER_TASK` + `SteerCheckRequest` 存在；`DEFAULT_SUPERVISOR_TASK`/`JudgeCheckRequest` 无残留（grep 零命中）
- [x] 3. 监督桥脚本同步：supervisor-bridge.sh 检查模式调 `/api/steer/check`（grep 零命中 `/api/judge/check`）
- [x] 4. 回归：judge 命令行为不变（judge 测试 25 绿——验证裁决语义保留）；runSubagent 骨架零改动
- [x] 5. 文档术语解耦：serve README/agent.md/术语表 judge≠steer 明确；grep 监督语义无 judge 词残留（judge 只出现于验证裁决语境）
- [x] 6. 全量 `npm run verify`（--strict）全绿 + 对抗式审查 + postmortem 闭环（audits 成对：2026-08-10-judge-steer-split-review.md + postmortem）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（拆两版本决策表 + 端点/响应字段 steer；成功标准勾选）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-judge-steer-split-review.md，2🟡+5💭 全处置）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-judge-steer-split.md（成对——先审查后复盘，勾前 ls 确认文件真实存在）
- [x] 文档三件套一致（design v2 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（serve 监督桥端点 steer + judge/steer 区分）
- [x] 术语表已登记（judge = 验证裁决 / steer = 监督纠偏词条）
- [x] AGENTS.md 结构树 + 移植节奏同步（无需——无新目录，判断留痕）

## 前置条件

- [x] spec 已确认（用户 2026-08-10 拍板拆两版本："我说要拆开两个版本啊"）
- [x] design 已确认（v2 端点/常量/响应字段 steer 命名，骨架保持通用）

## 分步执行

### Step 1: serve 监督端点改名（judge → steer）

- 文件：`src/openhands-serve/serve.ts` + types.ts + serve.test.ts
- 改动：`POST /api/judge/check` → `POST /api/steer/check`；`DEFAULT_SUPERVISOR_TASK` → `DEFAULT_STEER_TASK`；`JudgeCheckRequest` → `SteerCheckRequest`；响应 `judge_session` → `steer_session`；路由注释 steer 语义
- 验证：serve.test 更新（端点路径 + 响应字段断言）；旧路径 404

### Step 2: 监督桥脚本同步

- 文件：`src/openhands-serve/scripts/supervisor-bridge.sh`
- 改动：检查模式 curl 端点 `/api/judge/check` → `/api/steer/check`；头部注释同步
- 验证：脚本测试（mock 端点）或 grep 断言

### Step 3: 文档术语解耦 + 术语表登记

- 文件：serve README / serve agent.md / openhands-client README / terminology.md
- 改动：监督桥节端点名 + judge/steer 语义区分；术语表新增词条（judge = 验证裁决 / steer = 监督纠偏）
- 验证：grep 监督语义无 judge 残留（judge 只出现于验证裁决语境）

### Step 4: 全量验证

- 验证：`npm run verify`（--strict）全绿

### Step 5: 对抗式审查 + postmortem + 闭环

- 验证：审查报告落盘（openhandsserve-reviewer / openhandsserve-doc-reviewer 双路）→ 处置 → postmortem → 勾 checklist → 标"已完成" → 提交（plan 边界分批）

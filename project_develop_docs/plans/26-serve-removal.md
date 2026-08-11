# Plan: 26-serve-removal — serve 模块移除 + agent-server 替代 + 模块名规则

> 创建日期: 2026-08-10 20:30
> 场景: 用户拍板（2026-08-10）："把serve模块移除 使用agent-server"——serve 模块无用户拍板（主 agent 依据"移植清单有 serve"自行设计 spec/design/plan，spec 决策表无 serve 模块本身用户原话），属"无中生有"；用户心智模型"openhand核心定位是 agent server，状态端点是用户的可观测性端点"——serve 职责回归壳（agent-server）+ openhands-client 消费层。同时拍板新硬规则："所有模块名必须在 spec 有用户讨论的定义，不能无中生有"。
> 状态：已完成（serve 移除（Step 1）+ 模块名规则 check（Step 4）+ serve 注释清理完成；剩余监督功能项（原 Step 2/3）按 2026-08-10 术语表重定向由 **plan 27** 承接——steer 命令内部托管 openhands-mcp / computer_use → goal_control / supervisor 角色用例。审查/postmortem 由 plan 27 批次统一覆盖；**观测页去处已拍板（2026-08-11）：归 openhands-client 模块 + service manager 静态托管，由 plan 28 承接**）
> 关联 spec: `project_develop_docs/archive/serve-removed-2026-08-10/spec-openhands-serve.md`（已移除归档）+ `project_develop_docs/specs/modules/openhands-mcp.md`（steer 命令）+ `project_develop_docs/specs/project/check.config.json`（module-structure 扩展）
> 关联 design: `project_develop_docs/archive/serve-removed-2026-08-10/design-openhands-serve.md`（移除决策与替代架构 v2）
> Blocked by: 25-judge-steer-split（已完成——steer 语义已拆，监督端点从 judge 解耦）

## 变更范围

- 删除：
  - `src/openhands-serve/`（serve.ts / serve.test.ts / types.ts / README.md / agent.md / scripts/supervisor-bridge.sh）
  - `src/test/run-all.ts` 中 serve 测试注册（2 处）
- 新增/修改（openhands-mcp 承载 serve 职责——消费层封装直连壳）：
  - `src/openhands-mcp/commands/subagent.ts`（**新增通用 subagent 命令**：复用 runSubagent 骨架 + 任务书参数——judge 命令同构；supervisor/judge 都是它的角色用例，任务书/角色定义由调用方提供）
  - `src/openhands-mcp/commands/subagent.test.ts`（新增测试）
  - `src/openhands-mcp/registry.ts`（注册 subagent 命令）
  - `src/openhands-mcp/README.md`（subagent 命令 + serve 移除说明）
  - **`src/openhands-mcp/agent.md` 或独立 `supervisor.agent.md`**（新建监督者角色定义：监督任务书 + trace 证据软约束 + 越权纪律——supervisor = subagent CLI 加载本 agent.md 的角色用例；serve.ts 的 DEFAULT_STEER_TASK 内容移入此处，serve 移除即消亡）
  - 监督桥改造：`supervisor-bridge.sh` 从 serve 端点改为调 **openhands-mcp subagent**（任务书 = supervisor.agent.md 内容；脚本保留作宿主 task 薄包装——主 agent run_command 后台跑，等信号 → notification）
  - `src/openhands-client/run-subagent.ts`（注释去 serve 引用；骨架不动）
  - `src/openhands-tools/subagent-mcp/subagent-mcp.ts` + `src/openhands-tools/README.md`（描述去 serve GET /api/subagent 引用——大脑走 MCP 直连，无 serve 依赖）
- 模块名规则（🔒 程序强制）：
  - `built-in-cli/check/src/checkers/module-structure.ts` 扩展：src/{module}/ 必须对应 `project_develop_docs/specs/modules/` 下同名 spec + spec 决策表含用户拍板原话（"用户"引用）
  - `project_develop_docs/specs/project/check.config.json`（moduleStructure 配置 + 存量违规 baseline 登记）
  - `AGENTS.md` 硬规则表登记"模块名必须在 spec 有用户定义"
- 文档同步：
  - `AGENTS.md`（结构树去 openhands-serve/ + 移植节奏标注 serve 已移除回退）
  - `project_develop_docs/archive/serve-removed-2026-08-10/05-openhands-serve.md`（已归档，状态"已移除"）
  - terminology.md（若有 serve 相关词条）
  - 历史 plan/audits 保留（标注历史参考，不改内容）
- **待用户确认（plan 批准时定）**：
  - 观测页（brain-dashboard.html + static/ + /api/sessions 消费层端点）去处：A 还回壳静态目录（D2 推翻）/ B 独立托管（built-in-cli 或 openhands-mcp）/ C 移除（随 serve 删除已移除）——**已拍板（2026-08-11）：归 openhands-client 模块 + service manager 静态托管（plan 28 承接）**
  - 监督桥形态：supervisor-bridge.sh 保留改调 openhands-mcp steer（推荐）/ 移入 openhands-mcp 内部（用户已拍板：监督 = subagent CLI 加载 supervisor agent.md——方向已定，实现待 openhands-mcp 形态）
  - **computer_use 工具面（src/tools/builtins/computer-use/，大脑通道 design §8）**：连 serve HTTP（OPENHANDS_SERVE_URL 17892，/api/command + /api/events）——serve 已删失联，功能已被 openhands-mcp 命令面替代；存废/改造待用户拍板（plan 26 验收标准 1 该工具面 17892 引用豁免登记）

- **实现方式：委托 coder subagent**（openhands-mcp agent.md 作任务书）→ 主 agent 验收
- **不改动**：openhands-client 核心逻辑（消费层封装）；壳（agent-server）；subagent-mcp 工具契约（name/schema）；service（serve 未注册无影响）；kimi 宿主

## 验收标准（必填，可验证）

- [x] 1. serve 移除干净：`src/openhands-serve/` 不存在；`grep -rn "openhands-serve\|/api/steer/check\|/api/subagent\|17892" src/ built-in-cli/` 仅剩 computer_use 工具面（src/tools/builtins/computer-use/，serve 失联待拍板——豁免登记）；run-subagent.ts/brain-link.ts serve 注释已清理
- [x] 2. 重定向：steer 命令（原 subagent 命令）由 **plan 27** 承接（openhands-mcp 内部托管 steer_start/steer_status，2026-08-10 用户拍板）——本 plan 不再实施
- [x] 3. 重定向：supervisor.agent.md / 监督桥由 **plan 27** 承接（监督 = subagent CLI 加载 supervisor agent.md 角色用例，2026-08-10 用户拍板）——本 plan 不再实施
- [x] 4. run-all.ts 无 serve 注册；全量测试绿（coder 已验证：openhands-mcp 22 + judge 25 + steer 12 + http-server 6 + goal_control 6 + service 全绿）
- [x] 5. 模块名规则 check 生效：module-structure 检查 src/{module} → specs/modules/ 同名 spec + 决策表用户原话；存量违规 baseline 登记（audit 结果——7 个存量模块 agent-profiles/cli-harness/compaction/helpers/memory/tools/tui 登记，8 个有 spec 模块全含用户引用）
- [x] 6. 文档一致：AGENTS.md 结构树/移植节奏 + plan 05 归档标注 + spec/design 已同步（terminology 已更新）
- [x] 7. 全量 `npm run verify`（--strict）全绿（plan 27 批次验证覆盖）+ 对抗式审查 + postmortem 闭环（audits 成对，plan 27 批次统一落盘）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（serve 移除决策 + 模块名规则 + openhands-mcp steer 命令——spec v2 登记 4 项拍板）
- [x] 对抗式审查已执行（审查报告落盘 audits/2026-08-10-openhands-mcp-service-review.md——plan 27 批次统一覆盖本 plan 变更，分级全处置）
- [x] postmortem 已落盘 audits/2026-08-10-postmortem-openhands-mcp-service.md（plan 27 批次统一落盘，成对）
- [x] 文档三件套一致（design 移除章节终态 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（openhands-mcp steer + serve 移除说明）
- [x] AGENTS.md 结构树 + 移植节奏同步（serve 移除 + 模块名规则登记）
- [x] 模块名规则 check 已实现并生效（module-structure 扩展 + baseline 登记）

## 前置条件

- [x] spec 已确认（用户 2026-08-10 拍板：移除 serve、使用 agent-server、模块名必须 spec 有用户定义）
- [x] design 已确认（移除决策与替代架构 v2）

## 分步执行

### Step 1: 删 serve 模块 + 注册清理

- 删 `src/openhands-serve/`；`src/test/run-all.ts` 去 serve 测试注册
- 验证：grep serve 零命中（src/ 除历史）

### Step 2: openhands-mcp 新增 steer 命令（监督纠偏 CLI 版）

- 迁移：serve.ts 的 DEFAULT_STEER_TASK + parseReminder（提醒解析）→ openhands-mcp/commands/steer.ts
- 复用：runSubagent 骨架（sessionOps + 任务书 + 轮询 + 输出）——同 judge 命令模式
- registry.ts 注册 + steer.test.ts
- 验证：steer 命令测试绿 + help --json 契约

### Step 3: 监督桥改造

- supervisor-bridge.sh 改调 openhands-mcp steer（或按用户确认形态）
- 验证：脚本 grep 无 serve 端点

### Step 4: 模块名规则 check

- module-structure.ts 扩展（src/{module} → specs/modules/ 同名 spec + 决策表用户原话）
- check.config.json 配置 + 存量 audit（24 个模块哪些 spec 无用户原话 → baseline 登记）
- AGENTS.md 硬规则表登记
- 验证：check 全绿（含新检查项）+ 存量 baseline

### Step 5: 文档同步

- AGENTS.md 结构树/移植节奏 + plan 05 标注 + terminology + 相关 README
- 验证：check 全绿（doc-reference / tree-consistency / term-consistency）

### Step 6: 全量验证 + 审查 + 闭环

- `npm run verify`（--strict）全绿 → 双路对抗式审查（openhandscli-reviewer / openhandscli-doc-reviewer）→ 处置 → postmortem → 勾 checklist → 标"已完成" → 提交

# Plan: 15-session-reuse — openhands-client 会话复用（推翻一次性执行器）

> 创建日期: 2026-08-10 22:10
> 场景: 09/10 移入后发现 openhands-client run 每次 sessionNew——壳会话堆积（每轮新建）+ 每次重 spawn 付 kimi 首轮前缀重建成本（usage.inputOther 34k）+ 冷启动。用户 2026-08-08 已在 `specs/computer-use/session-reuse.md` 拍板"角色级固定会话"（大脑/小脑各一固定会话 id 跨轮复用），但模块 spec/design（08-08 凌晨）登记的是"一次性执行器"——文档与实现长期不同步。本 plan 落地代码（09 已实施）+ 同步文档三件套。
> 状态：已完成（2026-08-10 代码实施 + 文档三件套同步 + 对抗式审查处置闭环（2🔴+12🟡+5💭，审查报告落盘 audits/2026-08-10-openhands-client-review.md）+ 全量 verify 全绿）
> 关联 spec: `project_develop_docs/specs/modules/openhands-client.md`（小脑语义决策表，本 plan 同步）+ `project_develop_docs/specs/computer-use/session-reuse.md`（用户拍板源）
> 关联 design: `project_develop_docs/designs/openhands-client.md`（会话管理策略节）
> Blocked by: 09-openhands-locator-fix（已完成）——08-08 凌晨定位修正建立了纯适配层基线；本 plan 在其上改会话生命周期语义

## 变更范围

- 新增/修改文件：
  - `src/openhands-client/commands.ts`（run 复用 session_id → sessionPrompt；复用失败 fallback sessionNew；FINISHED→resetTaskState 再 assertStatus）
  - `src/openhands-client/state.ts`（resetTaskState 保留 session_id）
  - `src/openhands-client/transport-openhands.ts`（handleTransportEvent 的 state_update(finished) → 状态机 RUNNING→FINISHED 镜像）
  - 测试（InMemoryTransport 支持复用路径）
  - `project_develop_docs/specs/modules/openhands-client.md` / `designs/openhands-client.md`（小脑语义决策同步）
- 不改动：run 的 workflow 注入/事件透传/审批语义（定位修正基线保持）；goalStart 仍每次 sessionNew（goal loop 与 run 语义差异，spec 注明）

## 验收标准（必填，可验证）

- [x] 1. 连续两次 run（同一 client 实例）→ 第二次复用同一 kimi 会话（`conversations/` 目录不新增，实测省 74% 时延：run1 62.8s → run2 16.1s）
- [x] 2. 复用失败（会话失效）→ fallback sessionNew（新会话可执行，不抛错）
- [x] 3. 复用后新任务不被旧 running 状态阻塞（坑 50 不复发：resetTaskState 任务状态归 IDLE，session_id 保留）
- [x] 4. 文档三件套一致：spec/design 小脑语义 = 会话复用（grep "一次性执行器" 在 openhands-client spec/design 终态表述零残留）
- [x] 5. 全量测试通过 + check 通过 + 对抗式审查处置闭环

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾；开工前保留本节省去逐项补）

- [x] 决策变更已同步 spec（决策表/成功标准——改了决策没更新 spec = 文档腐化）
- [x] 对抗式审查已执行（大任务必做：审查报告落盘 audits/，结论回填 plan——跳过即交付不完整）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（结构/API/审查节）
- [x] AGENTS.md 结构树 + 移植节奏同步
- [x] 坑记录分流（postmortem 或 reviewer 已知坑）

## 前置条件

- [x] spec 已确认（用户 2026-08-08 session-reuse.md 拍板；本 plan 前已与用户讨论 run2 时延拆解）
- [x] design 已确认（会话管理策略节 2026-08-10 更新）

## 分步执行

### Step 1: run 命令复用会话（已实施，09 落地）

- 文件：`src/openhands-client/commands.ts`
- 改动：run 开头 FINISHED→resetTaskState（IDLE）再 assertStatus；state 有 session_id → `transport.sessionPrompt` 复用；无 → sessionNew；复用抛错（会话失效）→ fallback sessionNew
- 验证：`npm test`（openhands-client 27 通过）+ serve e2e（run1 62.8s → run2 16.1s，inputOther 34k→19）

### Step 2: resetTaskState 保留 session_id（已实施）

- 文件：`src/openhands-client/state.ts`
- 改动：update 合并语义，不传 session_id 即保留（区别于 cleanup 清空）
- 验证：状态测试 + 复用 e2e

### Step 3: state_update 镜像（已实施）

- 文件：`src/openhands-client/transport-openhands.ts`
- 改动：handleTransportEvent 的 state_update(finished) → RUNNING→FINISHED 镜像（cli 场景无常驻 client 不镜像，design 注明后续会话状态查询）
- 验证：transport 测试

### Step 4: 文档三件套同步（2026-08-10 审查处置）

- 文件：`specs/modules/openhands-client.md` / `designs/openhands-client.md` / `designs/openhands-serve.md` / `specs/modules/openhands-serve.md`
- 改动：小脑语义 = 会话复用（决策表 + 决策过程 #5/#6/#7 推理 + Scope 归属表 + 反模式对照 + 时序图 + serve 继承表述）
- 验证：grep "一次性执行器" 在四份文档的终态表述零残留（历史快照 plan/audits 保留）

### Step 5: 审查处置 + 机制加固（2026-08-10）

- 文件：`plans/template.md` / `plans/README.md`（完成 checklist 加"对抗式审查已执行"项，check 引擎强制）+ `src/openhands-client/trace-recorder.ts`（补 conclusion/errHits/延迟关根）
- 改动：见 todo 5/6/7
- 验证：trace-recorder 7 测试 + 全量 verify

## 回滚方式

- 代码：`git revert 9aa8926`（run 复用）+ 相关文档提交
- 文档：`git revert` 对应提交；决策回退需重新拍板（用户已拍板复用，回滚 = 推翻拍板）

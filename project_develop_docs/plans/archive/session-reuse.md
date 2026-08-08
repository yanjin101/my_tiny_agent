# Plan: 角色级固定会话实现（会话复用 + 堆积修复）

> 创建日期: 2026-08-08 22:50
> 场景: 端到端测试发现壳会话堆积 50 个 + 执行者每轮失忆。实现角色级固定会话（大脑/小脑各一个固定会话 id 跨轮复用）——StateStore 加 resetTaskState()（保留 id 重置任务状态），改造 cu_run/e2e_spawn 复用逻辑。
> 状态：已废弃（2026-08-08 归档）——被 03-openhands-locator-fix 定位修正取代：小脑语义改 call 级（每次 run 新建会话），角色级固定会话（session-reuse）设计推翻，保留留档
> 关联 spec: project_develop_docs/specs/computer-use/session-reuse.md
> 关联 design: project_develop_docs/designs/computer-use/session-reuse.md
> Blocked by: 无——可立即开工（spec/design 已确认）

## 变更范围

- 修改：`openhand_service/state.ts`（+resetTaskState()）、`openhand_service/commands.ts`（run 复用逻辑）、`openhand_service/tools/brain-control.ts`（cu_run 不删 state）、`openhand_service/tools/e2e-mcp.ts`（清残留改 resetTaskState）
- 新增：测试（resetTaskState 单测 + run 复用单测）
- 不改动：壳（openhands-sdk，外部仓库）、kimi 侧、workflow 语义、大脑/小脑工具面

## 验收标准（必填，可验证）

- [ ] 1. 连续两次 `cu_run`（同 cerebellum target）→ 壳 `conversations/` 目录数量不增（复用同一小脑会话 id）
- [ ] 2. 连续两次 `e2e_spawn` → 复用同一大脑会话 id（`conversations/` 不新增）
- [ ] 3. 复用后新任务不被旧 running 状态阻塞（坑 50 不复发）
- [ ] 4. 全量测试通过（含新增 resetTaskState/复用单测）+ check 通过

## 前置条件

- [x] spec 已确认（specs/computer-use/session-reuse.md）
- [x] design 已确认（designs/computer-use/session-reuse.md）

## 分步执行

### Step 1: StateStore.resetTaskState()

- 文件：`openhand_service/state.ts`
- 改动：新增 `resetTaskState()` 方法——`update({ execution_status: IDLE, workflow_ref: null, stage: null, checkpoint: null, escalation: null })`，**保留 session_id**
- 验证：单测——resetTaskState 后 execution_status=IDLE 且 session_id 保留
- 回滚方式：git revert 该 commit

### Step 2: run() 复用逻辑（commands.ts）

- 文件：`openhand_service/commands.ts`
- 改动：`run()` 中——`session_id !== null` 时走 `sessionResume`（复用既有会话 + prompt），否则 `sessionNew`（首次）。参考 `resume()` 已有逻辑
- 验证：单测——state 有 session_id 时 run 不调 sessionNew（mock transport 断言）
- 回滚方式：git revert 该 commit

### Step 3: cu_run 不删 state（brain-control.ts）

- 文件：`openhand_service/tools/brain-control.ts`
- 改动：`cu_run` 中——删掉 `rmSync(engine.state)` 和 `targets.delete + createTarget` 重建，改为 `ctx.client` 直接 `resetTaskState()` 后 `run()`（不复用旧 client 的 stale 状态问题——resetTaskState 已清任务状态）
- 注意：保留 `rmSync(engine.facts.jsonl)`（任务审计每轮清合理）
- 验证：单测——cu_run 调 resetTaskState 而非 rmSync
- 回滚方式：git revert 该 commit

### Step 4: e2e_spawn 清残留改 resetTaskState（e2e-mcp.ts）

- 文件：`openhand_service/tools/e2e-mcp.ts`
- 改动：e2e 前不再 `rm -rf .run/e2e-mcp-brain`（外部清理），改为 client 构造后 `resetTaskState()`（保留 session_id）
- 验证：单测——goalStart 复用既有 session_id（不 sessionNew）
- 回滚方式：git revert 该 commit

### Step 5: 测试补全

- 文件：`openhand_service/tools/brain-control.test.ts`、`openhand_service/tools/e2e-mcp.test.ts`、`openhand_service/state.test.ts`（若无则新增）
- 改动：resetTaskState 单测 + run 复用单测 + cu_run 复用单测
- 验证：`npm test` 全过
- 回滚方式：git revert 该 commit

### Step 6: 验证

- 文件：无（验证动作）
- 改动：service start → 连续两次 e2e_spawn → 查壳 `conversations/` 目录数量不增；连续两次 cu_run → 数量不增
- 验证：验收标准 1-4
- 回滚方式：—

## 注意（坑）

- **坑 50 本质**：不是"删 state"能解决，是"任务状态重置 + 壳状态对齐"——resetTaskState 只清本地镜像，壳才是权威；若壳会话实际 PAUSED/STUCK，run 前需 cleanup/reset 对齐壳
- **复用 ≠ resume 同任务**：复用是"同角色会话 id 续用"，每次 cu_run 注入新 workflow = 新任务（壳 run 语义续跑，kimi 历史累积）
- **不要清 session_id**：任何"清残留"动作若删 state 文件/字段，都会回到每轮新建的老路

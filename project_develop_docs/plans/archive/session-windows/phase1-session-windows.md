# Plan: Session 容器模型（fork 深拷贝 + 废弃多窗口）

> 状态：已完成（2026-08-02）
> 关联 spec: project_develop_docs/specs/session-windows.md
> 关联 design: project_develop_docs/designs/session-windows.md
> 创建日期: 2026-08-02 22:20
> 场景: 方向修正——废弃"1 agent : N session 多窗口"（上一版实现），回到容器模型：fork = 深拷贝完整容器（engram + wire 快照），窗口即容器

## 变更范围

新增：
- 无新增文件（fork 深拷贝在现有 forkAgent 内扩展）

修改：
- `src/memory/agent-store.ts` — fork 相关：复制 wire.jsonl 快照（深拷贝完整容器）
- `built-in-cli/memory/src/agent-cli.ts` — forkAgent 加 wire 复制；删除 session 子命令（listSessions/newSession/switchSession）
- `built-in-cli/memory/bin/memory.js` — 删除 session 分发；help 更新
- `built-in-cli/memory/README.md` — 删除 session 命令说明

删除：
- `src/memory/session-store.ts` — SessionStore（废弃多窗口）
- `src/memory/session-store.test.ts` — 配套测试
- `src/memory/types.ts` 的 `SessionMeta` / `ISessionStore`（清理）

回退（撤销上一版多窗口改动）：
- `src/memory/index.ts` — 移除 SessionStore 导出 + SessionMeta/ISessionStore 类型导出
- `src/index.ts` — 恢复链移除"选窗口"步骤（回 agent 目录直读 wire）

不改动：
- SessionManager（src/session.ts）——dir 指向 agent 目录即容器直读
- AgentStore 的 list/findResumeTarget/switch（容器恢复逻辑）
- wire 格式与重放逻辑
- engram（agent 级，容器级）

## 前置条件

- [x] spec 已确认（容器模型）
- [x] design 已确认（fork 深拷贝 + 废弃多窗口）

## 分步执行

### Step 1: fork 深拷贝（wire 快照）

- 文件：`built-in-cli/memory/src/agent-cli.ts`
- 改动：`forkAgent` 中创建子 agent 后，复制父 `wire.jsonl` 到子目录（存在才复制，`copyFileSync`）
- 验证：fork 后子目录含 wire.jsonl，内容 = 父 fork 时刻全部历史；父子后续写入互不影响
- 回滚方式：删除 wire 复制两行

### Step 2: 删除多窗口代码

- 文件：`src/memory/session-store.ts`、`src/memory/session-store.test.ts`（删除）；`src/memory/types.ts`、`src/memory/index.ts`（清理）
- 改动：
  - 删 session-store.ts + test
  - types.ts 删 SessionMeta/ISessionStore
  - index.ts 删导出
- 验证：grep 无 session-store/SessionMeta/ISessionStore 残留（除记忆设计文档）
- 回滚方式：git revert（若可用）或按 plan 反向恢复

### Step 3: 恢复链回退

- 文件：`src/index.ts`
- 改动：删 SessionStore import/实例/选窗口步骤，SessionManager dir = join(agentsDir, agentEntry.agentId)（回旧布局直读）
- 验证：启动恢复最近活跃容器 wire（getWindow/getState 正常）
- 回滚方式：还原该处

### Step 4: CLI 清理

- 文件：`built-in-cli/memory/src/agent-cli.ts`、`built-in-cli/memory/bin/memory.js`、`built-in-cli/memory/README.md`
- 改动：删 session 子命令（listSessions/newSession/switchSession + 分发 + help + README 表）
- 验证：`memory help --json` 无 session；`memory fork` 正常（深拷贝）
- 回滚方式：还原

### Step 5: 闭环验证

- 命令：`npm run typecheck` + `npm test` + 手动 fork 验证深拷贝 + `npm run check`
- 验证所有原始目标：
  1. `memory fork` 新容器 = 完整快照（engram + wire 都复制，带 fork 时全部历史）
  2. 父子容器互不影响（父写不进子，子写不进父）
  3. `mypi` 启动自动恢复最近活跃容器
  4. 无 sessions/ 目录残留、无 session-store 代码残留
- 回滚方式：验证失败修至通过；不可修复整体还原

## 完成定义

- [x] fork 深拷贝（engram + wire 快照）——验证通过：engramCopied ✅ wireCopied ✅ wireContent（含父历史）✅ parentMarked ✅
- [x] 多窗口代码全部删除（session-store/命令/恢复链）——grep 零残留
- [x] `memory fork/list/switch` 正常，无 session 子命令——help --json 仅三命令
- [x] 恢复链回到容器直读（agent 目录）——index.ts:91 `dir: join(agentsDir, agentEntry.agentId)`
- [x] `npm run check` 0 error——17 项检查 0 error 0 warning

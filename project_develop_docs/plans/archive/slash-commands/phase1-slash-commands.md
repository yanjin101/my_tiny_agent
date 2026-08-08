# Plan: Slash 命令实施

> 状态：已完成（2026-08-02）
> 关联 spec: project_develop_docs/specs/slash-commands.md
> 关联 design: project_develop_docs/designs/slash-commands.md
> 创建日期: 2026-08-02 23:00
> 场景: 实现 `/` 开头命令（/fork /resume /new /help）——容器模型（agent = 自包含容器）的进程内热切换交互

## 变更范围

新增：
- `src/slash-commands.ts` — slash 命令解析 + 分发（isSlashCommand / parseSlashCommand / SlashContext）
- `src/slash-commands.test.ts` — 解析纯函数测试

修改：
- `src/agent.ts` — Agent 加 `updateSystemPrompt(prompt)` 方法（切换容器时换 engram 注入）
- `src/index.ts` — tui.onSubmit 前插 slash 分发；实现 switchContainer（session/prompt/bridge/compat 重建）
- `src/memory/agent-store.ts`（或新 container.ts）— 暴露可复用的 fork/create 容器操作（供 slash 用）

不改动：
- SessionManager（src/session.ts）——重建实例而非改 dir
- agent 内部 loop / tools / parser
- 启动自动恢复逻辑
- CLI `memory fork/list/switch`（保留，与 slash 并存）

## 前置条件

- [x] spec 已确认（slash 命令用户视角）
- [x] design 已确认（热切换：session/prompt/bridge 重建）

## 分步执行

### Step 1: slash 命令解析纯函数

- 文件：`src/slash-commands.ts`
- 改动：`isSlashCommand(input)`（/ 开头非 /exit /quit）、`parseSlashCommand(input)`（提取 name/arg）
- 验证：单测覆盖 `/fork`、`/resume`、`/new`、`/help`、`/` 开头未知命令、非 / 输入
- 回滚方式：删除文件

### Step 2: Agent.updateSystemPrompt

- 文件：`src/agent.ts`
- 改动：加 `updateSystemPrompt(prompt: string): void`（更新内部 systemPrompt，供切换容器时换 engram）
- 验证：typecheck；调 setter 后下次 run 用新 prompt
- 回滚方式：移除方法

### Step 3: 容器操作复用（fork/new）

- 文件：`src/memory/agent-store.ts` 或 `built-in-cli/memory/src/agent-cli.ts` 导出
- 改动：抽出 `forkContainer(agentsDir, parentAgentId)` / `createContainer(agentsDir, workspacePath)` 纯函数（复制 wire+engram / 建空），CLI 与 slash 共用
- 验证：单测覆盖 fork 复制（wire+engram）与 create 空容器
- 回滚方式：还原导出

### Step 4: index.ts 热切换 + 分发

- 文件：`src/index.ts`
- 改动：
  - tui.onSubmit 开头：`if (isSlashCommand(input)) { handleSlash(...); return; }`
  - `switchContainer(agentId)`：重建 session/hookBridge/compatDispatcher + 更新 agent prompt + touch + tui 显示
  - `/resume` 选择模式：tui 列表 + 收编号
- 验证：手动 `/fork` → 新窗口带历史；`/resume` → 列窗口选编号切换；`/new` → 空白；`/help` → 命令表；普通输入不受影响
- 回滚方式：还原 index.ts

### Step 5: 闭环验证

- 命令：`npm run typecheck` + `npm test` + 手动 slash 全链路 + `npm run check`
- 验证所有原始目标：
  1. `/fork` 新窗口带当前全部内容，两窗口独立
  2. `/resume` 目标窗口恢复，当前暂停保存可切回
  3. `/new` 空白新窗口
  4. `/help` 命令表
  5. 非 / 输入正常对话
  6. 全程进程内，不退出
- 回滚方式：验证失败修至通过；不可修复整体还原

## 完成定义

- [x] slash 解析 + 分发（isSlashCommand/parseSlashCommand）——5 单测通过
- [x] Agent.updateSystemPrompt——切换容器换 prompt
- [x] 容器操作复用（fork 复制 wire+engram / create 空容器）——端到端验证通过
- [x] 热切换 switchContainer（session/prompt/bridge 重建）——实现完成
- [x] 手动验证 /fork /resume /new /help 全链路——端到端脚本全过
- [x] `npm run check` 0 error——17 项检查 0 error 0 warning

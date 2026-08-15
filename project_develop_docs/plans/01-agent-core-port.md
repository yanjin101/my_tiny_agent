# Plan: 01-agent-core-port — agent 核心接口移植（scope 原语解耦重构）

> 状态：已完成（2026-08-08 全部验收标准达成）
> 创建日期: 2026-08-08 01:58
> 场景: 新项目 src/ 从零开始——复制旧 mypi agent 核心接口（参考源 = MYPI_REF）到新项目，按 Scope 原语解耦改造，作为可运行的 agent 起点
> 关联 spec: `project_develop_docs/specs/agent-core-port.md`
> 关联 design: `project_develop_docs/designs/agent-core-port.md`
> Blocked by: 无——可立即开工

## 变更范围

**新增（复制自参考源 `$MYPI_REF` = 旧 mypi 的 `mypi-agent-core` 子仓库，参考源 = MYPI_REF）**：

- `src/**` —— agent 核心源码（agent/llm/parser/config/session/types/slash-commands/compaction/agent-profiles/cli-harness/hooks/memory/subagent-runtime/tui/tools），含 `src/tools/docs/*.md`（?raw 描述）与 src 内 9 个 `.test.ts`
- `src/bin/` —— 原 `bin/` 的 `register-raw-text-loader.mjs` / `raw-text-loader.mjs` 内移（根目录白名单不允许 bin/）
- `src/profiles/` —— 原根级 `profiles/roles/*.yaml` 内移（loader 路径同步调整）
- `test/` —— 核心测试（run-all + 7 个 test 文件）
- `tsconfig.json` —— NodeNext / strict / allowImportingTsExtensions / noEmit，exclude `src/tools/harness`、`src/cli-harness`

**修改（解耦改造 + 本项目硬规则适配）**：

- `src/memory/agent-store.ts` —— `defaultAgentsDir()` 改当前目录 `{cwd}/.mypi/agents`（用户拍板）；resume 匹配键 `process.cwd()`
- `src/tools/builtins/data/state-update.ts` —— 工厂注入 `createStateUpdateTool(() => session)`（getter 活引用），删自探测，修 process.cwd bug
- `src/tools/builtins/data/memory-append.ts` —— 工厂注入 `createMemoryAppendTool(engramStore, agentId)`，删自探测
- `src/index.ts` —— `createTools(deps)` 注入；hooks 目录 `.agents/skills/mypi-hooks`；错误提示路径清理
- `src/config.ts` —— 硬编码 config.toml 路径 → `MYPI_CONFIG` env + `join(homedir(),".agent","config.toml")`
- `src/tools/builtins/network/search.ts` —— 硬编码 bash.exe → `resolveBashPath()`
- `src/agent-profiles/loader.ts` —— profiles 路径调整到 src 内
- `package.json` —— deps += `@earendil-works/pi-tui`；scripts += dev/typecheck/test/verify
- `project_develop_docs/specs/project/check.config.json` —— moduleBoundaries 红线 + moduleStructure 开启

**不改动**：

- `built-in-cli/check/`（check 引擎已迁移，直接复用）
- `.agents/skills/`（mypi-hooks 已存在，装配层指向它）
- `project_develop_docs/` 已有文档
- 外设接口（openhand_service / mcp_service / computer-use 工具）—— 本次范围外；`computer-use.ts` 复制但保持未注册

## 验收标准（可验证）

- [x] 文档三件套落盘：`specs/agent-core-port.md` + `designs/agent-core-port.md` + `plans/01-agent-core-port.md`（design 含 mermaid + scope 归属表）
- [x] `npm run typecheck` 通过（tsc --noEmit 零错误）
- [x] `npm run test` 通过（迁移核心测试全绿：config/tools/compaction/parser/agent/memory-integration/state-update + src 内 9 个）
- [x] `npm run check` 通过（no-user-path 零违规；moduleBoundaries 红线生效）
- [x] 解耦验证：`grep -rn "new AgentStore\|new SessionManager" src/tools/builtins/data/` 零命中；state/memory 工具经注入句柄工作
- [x] 存储位置验证（用户拍板）：`defaultAgentsDir()` 返回项目内路径；冒烟后 `{projectRoot}/.mypi/agents/` 出现 agent 目录 + wire.jsonl（不在用户主目录）
- [x] resume 机制验证：二次启动 `npm run dev` 自动恢复同一 agent（"已自动恢复"日志）；wire 重放窗口/状态/engram 注入生效
- [x] `npm run verify` 通过（闭环：typecheck + test + check + 解耦断言一次跑完）
- [x] 冒烟启动：`npm run dev` 能进入 TUI 且完成 agent 恢复/创建

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表/成功标准——01 决策如存储定位后续修正已登记 03 spec）
- [x] 文档三件套一致（spec/design/plan 终态，无过程残留）
- [x] 模块 README 同步（src/ 各核心模块 README）
- [x] AGENTS.md 结构树 + 移植节奏同步
- [x] 坑记录分流（pit57 认领教训 + postmortem）

## 前置条件

- [x] spec 已确认（`specs/agent-core-port.md`，用户已批 plan 附 spec 决策）
- [x] design 已确认（`designs/agent-core-port.md`，用户已批 plan 附 design 决策）

## 分步执行

### 步骤 1：文档三件套 ✅（本 plan 已含，spec/design 已落盘）

- 已写：`specs/agent-core-port.md` / `designs/agent-core-port.md` / `plans/01-agent-core-port.md`
- 验证：`npm run check`（doc-order / workflow-completeness）

### 步骤 2：复制源码与配置

- `cp -r $MYPI_REF/src/* src/`
- `cp -r $MYPI_REF/bin/ src/bin/`（register 内部相对路径微调）
- `cp -r $MYPI_REF/profiles/ src/profiles/`
- `cp -r $MYPI_REF/test/ test/`
- `cp $MYPI_REF/tsconfig.json .`（调整 include/exclude）
- package.json：deps += `@earendil-works/pi-tui ^0.81.1`；scripts += dev/typecheck/test/verify
- `npm install`（经代理 <PROXY_PORT>）
- 验证：`ls src/` 结构完整；`npx tsc --noEmit` 报错清单 = 待改造点清单
- 回滚：`git checkout -- src test tsconfig.json package.json`

### 步骤 3：解耦改造（scope 原语核心动作）

- `state-update.ts`：`applyStateUpdate` 改签名接收 SessionManager；导出 `createStateUpdateTool(() => session)`（getter 活引用，容器切换跟随）；删 new AgentStore/findResumeTarget/new SessionManager(process.cwd())
- `memory-append.ts`：导出 `createMemoryAppendTool(engramStore, agentId)`；删 new AgentStore 自探测
- `src/index.ts`：`createTools({session, engramStore, agentId})` 注入；注册处用工厂产物；computer-use/mcp 保持不注册
- 验证：grep 零命中；`npm run typecheck` 通过
- 回滚：`git checkout -- src/tools/builtins/data src/index.ts`

### 步骤 3.5：存储位置改造（用户拍板：项目内 `.mypi/agents`）

- `agent-store.ts`：`defaultAgentsDir()` 改 `join(process.cwd(), ".mypi", "agents")`（当前目录，不向上找，无则新建）；MemoryStore 默认参数同步
- `index.ts` 装配：agentsDir 用 defaultAgentsDir()；cwd 判定用 process.cwd()；session 目录 = join(agentsDir, agentId)
- resume 适配：findResumeTarget/createAgent 的 workspacePath 匹配键用当前目录（从哪启动存哪/恢复哪）
- state-update/memory-append 注入句柄由装配层用项目内 agentsDir 构造
- 验证：typecheck 通过；冒烟后 `{cwd}/.mypi/agents/` 有 agent 目录；二次启动"已自动恢复"
- 回滚：`git checkout -- src/memory/agent-store.ts src/index.ts src/tools/builtins/data`

### 步骤 4：硬编码路径清理（no-user-path 合规）

- `config.ts`：用户配置路径硬编码 → MYPI_CONFIG env + join(homedir(), ".agent", "config.toml")
- `search.ts`：bash.exe 硬编码 → resolveBashPath()
- `index.ts`：API Key 错误提示路径文本 → 通用描述
- 验证：`npm run check` no-user-path 零违规
- 回滚：`git checkout -- src/config.ts src/tools/builtins/network/search.ts src/index.ts`

### 步骤 5：装配适配（本项目路径）

- `src/index.ts`：hooks 加载目录 `.agents/skills/mypi-hooks`（相对 cwd，目录已存在）
- `src/agent-profiles/loader.ts`：profiles 路径 `join(import.meta.dirname, "../profiles")`
- 验证：`npm run check` 全绿；`npm run test` 全绿
- 回滚：`git checkout -- src/index.ts src/agent-profiles/loader.ts`

### 步骤 6：check 配置迁移

- `check.config.json`：moduleBoundaries.rules += `{"from":"*","to":"hooks"}`、`{"from":"tui","to":"*"}`；moduleStructure.enabled = true（requireTypes/requireReadme）
- 若产生新违规（src 模块缺 README/types），按规则补
- 验证：`npm run check` 全绿
- 回滚：`git checkout -- project_develop_docs/specs/project/check.config.json`

### 步骤 7：闭环自测命令（npm run verify）

- 新增 `verify` script：串联 `typecheck && test && check` + 解耦断言（grep 零命中 + state-update 注入测试）
- 验证：`npm run verify` 一次通过
- 回滚：`git checkout -- package.json`

### 步骤 8：Review + Verify（开发流程强制）

- 加载 `code-review` skill 审查本次全部变更（5 支柱），🔴 修复后继续
- `npm run verify` 最终全绿；冒烟启动一次（npm run dev 进入 TUI 后退出）
- 验收标准逐条打勾确认

## 风险与缓解

| 风险 | 缓解 |
|------|------|
| pi-tui 依赖安装失败（网络） | npm 走代理 <PROXY_PORT>；必要时 npm install 单独重试 |
| 原核心测试依赖网络（search 工具 curl） | 保持原测试设计（mock/隔离优先），失败则单独评估 |
| tsx `?raw` loader 在本项目运行路径差异 | src/bin 内移后 register 相对路径调整；npm run dev 冒烟验证 |
| moduleStructure 开启后 src 存量违规 | 步骤 6 一并补齐 README/types，不产生新债 |

## 参考源标注

参考源路径 = `$MYPI_REF`（用户环境变量定位，未设置时由实施方从旧 mypi 的 `mypi-agent-core` 子仓库读取；文档中按"参考源 = MYPI_REF"标注，不硬编码路径）。

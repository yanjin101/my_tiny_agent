# Plan: 40-cu-save-commands — cu_save_* 复盘命令（大脑文件写能力命令化，wrap-before-exposing）

> 创建日期: 2026-08-13 04:45
> 场景: plan 38 沙箱门控废弃后，大脑文件写方案改为工具面限制——Bash 全拒（approval-gate），大脑文件写改由 brain-link 工具面命令化承接。参考 edge-exposure.md「wrap before exposing」规范：命令内写死路径，大脑不传 path，零逃逸面。
> 状态：已完成（2026-08-13 收尾——验收全勾）
> 关联 spec: `project_develop_docs/specs/modules/openhands-tools.md`（cu_save_* 决策登记）
> 关联 design: `project_develop_docs/designs/openhands-tools-cu-save.md`
> Blocked by: plan 38（已完成——沙箱废弃 + Bash 全拒，本 plan 为其替代方案）

## 变更范围

### 1. 新增 brain-save-mcp.ts（src/openhands-tools/brain-save-mcp.ts）——独立 stdio MCP

> **2026-08-13 修正（用户指正）**：cu_save_* **不进 brain-link**——brain-link 是"大脑控制小脑"的工具面（http 长驻，跨会话操作）；cu_save_* 是"大脑写自己 workspace 文件"（本地操作）——职责域不同，分开。cu_save_* 做**独立 stdio MCP server**（壳为大脑会话 spawn，进程随会话生灭，本地直写文件）。

- 3 个工具注册：
  - `cu_save_workflow`：参数 `content` + `goalKey` → 写 `.mypi/goal_memory/{goalKey}/workflow-{v}.md`（覆盖写；v 由命令内扫描现有 workflow-*.md 递增）
  - `cu_save_pitfall`：参数 `content` + `goalKey` → 写 `.mypi/goal_memory/{goalKey}/pitfalls.md`（追加写）
  - `cu_save_audit`：参数 `content` + `goalKey` → 写 `.mypi/goal_memory/audits/postmortem-{日期}-{goalKey}.md`（覆盖写）
- 路径拼接：`{goalMemoryRoot}/{goalKey}/...`（goalKey 非路径，只作路由 key——命令内拼接固定结构，无逃逸面）
- 形态：stdio MCP server（McpServer + StdioServerTransport，官方 SDK——对齐 e2e-mcp stdio 入口；或手写 stdio 对齐 brain-link——选型见 design D0）

### 2. service-manager.ts：OH_BRAIN_MCP_CONFIG 追加 stdio 条目

- `mcpServers` 加 `cu_save: { command: node tsx .../brain-save-mcp.ts }`（openhands-sdk `_mcp_config_to_acp_servers` 映射 `command` → `McpServerStdio`，kimi acp 会话自行 spawn）
- 大脑会话工具面 = brain-link（http，控制小脑）+ cu_save（stdio，写自己文件）——两个工具面，职责分离

### 3. review skill（.agents/skills/）

- 新建 `review` skill（或并入 retrospective）——复盘方法论：读上下文 → 写 workflow 修订 + 坑记录 + 审计，三写点路径规范（对应 cu_save_* 三命令）
- skill 是知识（LLM 决定用不用），cu_save_* 是执行（固定命令）——分层

### 4. 测试（brain-save-mcp.test.ts）——Resolve SUT（test.md 原则）

> **对齐 test.md「Resolve SUT in tests」**：通过**生产入口**解析被测系统，不 `new` 生产服务绕过接线；依赖经注入点提供测试替身（本项目无 DI 容器，等价物 = 生产入口工厂 + 构造注入点）。

- **SUT 解析方式**：通过生产入口 `startBrainSaveMcpServer({input, output, goalMemoryRoot?})`（生产工厂）启动——**不直接 `new BrainSaveMcpServer`**（对齐 brain-link.test.ts 用 `startBrainLinkServer` 的既有模式，见 `src/openhands-tools/brain-link.test.ts:62`）
- **依赖注入点**：`goalMemoryRoot`（测试注入临时目录）——对应生产 `GOAL_MEMORY_ROOT` env；`AUDITS_DIR` 同理
- **用例**（3 命令 + 边界）：
  - `cu_save_workflow` 写死路径断言（注入临时 goalMemoryRoot → 落盘 `{root}/{goalKey}/workflow-{v}.md`，v 递增）
  - `cu_save_pitfall` 追加语义（两次调用内容累积）
  - `cu_save_audit` 覆盖写 + 日期命名
  - `goalKey` 拼接（非路径仅路由，无 `..` 逃逸——resolve 校验）
  - 未知命令 → isError（工具面白名单）
- **协议层测试**：MCP initialize / tools/list / tools/call 走 stdio PairIO（对齐 brain-link.test.ts 模式）——测生产协议分发路径

### 不改动

- approval-gate（Bash 全拒已定）
- **brain-link.ts（工具面不变——cu_save_* 不塞入，职责域分离）**
- e2e-mcp / openhands-sdk
- env（复用 GOAL_MEMORY_ROOT / AUDITS_DIR 已有）

## 验收标准（必填，可验证）

- [x] 1. `cu_save_workflow` 落盘 `.mypi/goal_memory/{goalKey}/workflow-{v}.md`（v 自动递增，覆盖写）——单测断言
- [x] 2. `cu_save_pitfall` 追加写 `.mypi/goal_memory/{goalKey}/pitfalls.md`——单测断言（两次调用内容累积）
- [x] 3. `cu_save_audit` 落盘 `.mypi/goal_memory/audits/postmortem-{日期}-{goalKey}.md`（覆盖写）——单测断言
- [x] 4. 无 path 参数（大脑只传 content + goalKey；goalKey 非路径仅路由）——单测断言入参 schema
- [x] 5. cu_review 从工具面移除 + review skill 建立（三写点路径规范）——2026-08-13 收尾完成：brain-link.ts 删 cu_review（TOOLS/call/callReview/构造参数）+ types.ts 删 BrainLinkServerOptions.goalMemoryRoot + brain-link.test.ts 删 2 用例改 4 用例（tools-list 断言 cu_review 不在）+ 新建 `.agents/skills/review/SKILL.md`（复盘三写点方法论）+ README/spec/agent.md/devlog 同步
- [x] 6. `npm run verify --strict` 全绿（2026-08-13：brain-save 7 + service 50 + check 0 错误）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（cu_save_* 决策登记——已同步）
- [x] 对抗式审查已执行（审查报告落盘 audits/）——2026-08-13-cu-save-commands-review.md（1 🔴 + 7 🟡 处置）
- [x] postmortem 已落盘 audits/（成对）——2026-08-13-cu-save-commands-postmortem.md
- [x] 文档三件套一致（spec/design/plan——审查 🔴1 处置后表述一致）
- [x] 模块 README 同步（openhands-tools/README.md brain-save 工具表 + AGENTS.md 结构树 + agent.md 挂载点）
- [x] AGENTS.md 结构树同步（openhands-tools 行 brain-save + service 行 plan 38 描述修正）
- [x] plan 收尾：cu_review 移除 + review skill 建立（brain-link 10 工具 + 测试更新 + README/spec/agent.md/devlog 同步——验收 5）

## 前置条件

- [x] 命令内固定路径用户拍板（"路径是写死到命令里面 只能调有限的命令"）
- [x] 命令集用户拍板（复盘三命令 cu_save_workflow/pitfall/audit）
- [x] cu_review 处置用户拍板（封装为 review skill）
- [x] wrap-before-exposing 规范参考（edge-exposure.md 映射完成）

## 分步执行

### Step 1: 委托 coder 实现（openhands-tools 域，md 即知识源）

- coder 先读 `src/openhands-tools/agent.md` + README + spec + design
- 改动：**新增 `brain-save-mcp.ts`（3 命令，独立 stdio MCP）+ `brain-save-mcp.test.ts`**（brain-link.ts 不改动——cu_save_* 不塞入，职责域分离）+ service-manager.ts（OH_BRAIN_MCP_CONFIG 加 stdio 条目）
- 测试按 test.md「Resolve SUT」：通过生产入口 `startBrainSaveMcpServer` 解析 + `goalMemoryRoot` 注入替身
- 边界：只改代码（.ts），不碰 .md（review skill 由主 agent 建）
- 验证：brain-link 单测 + typecheck
- 回滚：git revert

### Step 2: 主 agent 验收

- git diff --stat（范围对照）+ verify --strict + 一致性（cu_save_* 符号 grep 同步）

### Step 3: 对抗式审查（new 实例）

- openhandstools-reviewer——写死路径拼接/无 path 逃逸面/测试质量
- 处置：🔴 修 / 🟡💭 落盘 audits/

### Step 4: 收尾

- checklist 全勾 → 状态已完成
- 提交（用户确认）

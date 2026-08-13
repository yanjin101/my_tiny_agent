# Design: cu_save_* 复盘命令（wrap-before-exposing——大脑文件写能力命令化）

> 创建日期: 2026-08-13 04:40
> 场景: plan 38 沙箱门控废弃后，大脑文件写方案改为**工具面限制**——Bash 全拒（approval-gate），大脑文件写改由**独立 stdio MCP 工具面**承接（2026-08-13 修正：**不进 brain-link**——brain-link 是"大脑控制小脑"的工具面（跨会话操作，http 合理），cu_save_* 是"大脑写自己 workspace 文件"（本地文件操作，stdio 随会话生灭）——职责域不同，分开）。参考 `edge-exposure.md`（kimi-code agent-core-dev skill）「wrap before exposing」规范设计。
> 关联 spec: `project_develop_docs/specs/modules/openhands-tools.md`（cu_save_* 决策登记）
> 关联 plan: `project_develop_docs/plans/40-cu-save-commands.md`

## 设计原则（wrap before exposing 映射）

> 来源：kimi-code 项目模块开发规范 `edge-exposure.md`（"wrap before exposing"——设计时参考方法论，不复制代码；参考源路径见参考源映射表，非本项目硬编码）。核心：**不能把裸能力暴露给外部，要 wrap 成受控 facade**。

| edge-exposure 原则 | 本项目映射 | 大脑文件写落地 |
|---|---|---|
| 不可直接暴露（§2/§4：返回 handle/流/任意命令需 wrap） | **bash = 裸能力**（任意命令+任意路径+任意副作用） | ❌ Bash 全拒（approval-gate，plan 38 废弃后保持） |
| wrap 成 facade（§4） | **cu_save_* 命令化工具面** | ✅ 大脑只调有限命令 |
| actionMap 白名单（§1/§6：只有映射的 resource:action 可调） | 工具面注册表 | ✅ 只注册 3 个写命令 |
| JSON 契约（§2：参数/返回 JSON 可序列化） | MCP 工具参数 | ✅ content 字符串，返回 `{ok, path}` |
| 内部 token 不暴露（§6） | 不暴露 fs API / workspace 内部句柄 | ✅ 大脑不传 path（命令内固定路径） |

## 核心决策

### D0: 形态 = 独立 stdio MCP（2026-08-13 修正，用户指正）

**cu_save_* 不进 brain-link**——两者职责域不同：

| | brain-link（控制小脑） | cu_save_*（写自己 workspace） |
|---|---|---|
| 语义 | 大脑 → 小脑（跨会话控制） | 大脑 → 自己文件（本地操作） |
| 传输 | http 长驻（:8125，service 托管，跨会话共享） | **stdio**（壳为大脑会话 spawn，进程随会话生灭） |
| 生命周期 | App 级（service 管理） | **会话级**（随大脑会话） |

**接线**：`OH_BRAIN_MCP_CONFIG` 的 `mcpServers` 加 stdio 条目（`command` 字段 → openhands-sdk `_mcp_config_to_acp_servers` 映射为 `McpServerStdio`，kimi acp 会话自行 spawn 进程）。**大脑会话工具面 = brain-link（http，控制小脑）+ cu_save（stdio，写自己文件）**——两个工具面，职责分离。

### D1: 命令内固定路径（用户拍板"路径是写死到命令里面 只能调有限的命令"）

**不做通用文件工具（cu_file_read/write + path 参数）**，改为**复盘三命令 + 命令内写死路径**：

| 命令 | 写死目标路径 | 大脑传参 |
|---|---|---|
| `cu_save_workflow` | `.mypi/goal_memory/{goalKey}/workflow-{v}.md` | 仅 content |
| `cu_save_pitfall` | `.mypi/goal_memory/{goalKey}/pitfalls.md` | 仅 content |
| `cu_save_audit` | `.mypi/goal_memory/audits/postmortem-{日期}-{goalKey}.md` | 仅 content |

**零逃逸保证**：大脑无 Bash（全拒）+ 无 path 参数（命令内固定）→ 大脑只能写三个固定写点。相比 cu_review（path 参数 + goal_memory 白名单校验），逃逸面从"goal_memory 下任意路径"缩到"三个固定文件"。

**为什么不做通用 cu_file_* 四命令**：用户拍板"路径写死"——通用命令（哪怕 workspace 白名单）仍有 path 参数逃逸面（白名单边界 bug = 逃逸）；命令内固定路径 = 逃逸面归零（无参数可逃逸）。wrap-before-exposing 最严格形态。

### D2: cu_review 封装为 review skill（用户拍板）

cu_review（path + goal_memory 白名单）**不再作为工具面命令**——通用 path 能力提升为**方法论 skill**（review 复盘流程：读/写 workflow 修订 + 坑记录 + 审计），供主 agent/子 agent 开发时参考，不暴露给大脑作为自由写入口。避免两条写路径并存（工具面 cu_save_* 固定写点 vs cu_review 任意 path——写入口分散违背单一事实源）。

**skill 形态**：`.agents/skills/` 下 review 相关 skill（参考现有 retrospective skill）——描述"复盘 = 读上下文 → 写 workflow/坑/审计"的方法论 + 三写点路径规范。**skill 是知识（LLM 决定用不用），工具是执行（固定命令）**——分层：skill 教大脑"复盘要写什么"，cu_save_* 执行"写到哪里"。

### D3: goal 主题来源

`{goalKey}` 从 cu_save_* 调用时上下文取——当前 goal 指令模板内 `loadGoalInstruction` 生成 `e2e-{Date.now().toString(36)}` 主题。**命令内部如何知道当前 goal 主题**：
- 方案 A：命令参数传 `goalKey`（大脑从指令模板读）——仍有一个"定位参数"，但非路径（无逃逸，只是路由）
- 方案 B：server 进程内维护当前活跃 goal key（cu_run 建会话时记录）——隐式状态，跨会话残留风险
- **选 A**：`goalKey` 参数（如 `e2e-msrikg33`），命令内拼接固定路径——goalKey 非路径可逃逸（只拼在 goal_memory 下），且显式无残留。对齐 e2e-mcp BRAIN_STATE_DIR per-session keyed 模式（scope 原语：goal 会话级状态显式 keyed）

### D4: 追加写 vs 覆盖写

- `cu_save_workflow`：**覆盖写**（workflow 版本迭代 vN→vN+1，每次保存新版本文件）
- `cu_save_pitfall`：**追加写**（坑记录累积，每条追加）
- `cu_save_audit`：**覆盖写**（postmortem 单文件，每次复盘更新）
（内容由大脑在 content 参数里组织完整文本；工具按命令语义 append/overwrite）

## 架构

```mermaid
graph TD
    B["大脑（kimi acp 会话）"] -->|stdio MCP spawn| CS["cu_save MCP server（独立进程，随会话生灭）"]
    B -->|http MCP| BL["brain-link :8125（控制小脑，service 托管）"]
    CS -->|写死路径拼接| GM[".mypi/goal_memory"]
    GM --> W["workflow-{v}.md"]
    GM --> P["pitfalls.md"]
    GM --> A["audits/postmortem-{日期}-{主题}.md"]
    B -. 无 Bash .-> X["✗ Bash 全拒（approval-gate）"]
```

## 边界与依赖

- **新增 `src/openhands-tools/brain-save-mcp.ts`**：独立 stdio MCP server（3 个 cu_save_* 工具注册 + 写死路径分发 + goalMemoryRoot 拼接）——**不进 brain-link.ts**（职责域分离）
- **service-manager.ts**：`OH_BRAIN_MCP_CONFIG` 的 mcpServers **追加 stdio 条目**（`cu_save: { command: node tsx .../brain-save-mcp.ts }`）
- **env**：复用 `GOAL_MEMORY_ROOT`（已有，brain-save-mcp ENV 注入）；`AUDITS_DIR`（已有）
- **测试**：brain-save-mcp.test.ts 新增 3 命令用例（写死路径断言 + goalKey 拼接 + 无 path 参数）
- **skill**：`.agents/skills/` review skill（参考 retrospective skill 结构）
- **不改**：approval-gate（Bash 全拒已定）；brain-link.ts（工具面不变）；e2e-mcp；openhands-sdk

## 验证策略

| 接缝 | 方式 |
|---|---|
| 单元 | brain-save-mcp.test.ts：3 命令写死路径断言（注入临时 goalMemoryRoot）、goalKey 拼接、未知命令拒绝 |
| 集成 | 大脑 goal 闭环实测：大脑 cu_save_workflow/pitfall/audit → 文件落盘 goal_memory 正确路径 |
| 全量 | `npm run verify` |

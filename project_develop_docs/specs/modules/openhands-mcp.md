# Spec: openhands-mcp（OpenHands 控制面）

> 创建日期: 2026-08-08 20:13
> 场景: openhands-client 核心骨架（02/03）落地后，首个消费方——主 agent（大脑）经 CLI 操控被管会话（CLI Harness 标准）。参考源 = MYPI_REF（`openhand_service/cli.ts` + `cli-main.ts`），按"复制实现 + 适配层解耦"移植。
> 更新: 2026-08-10 用户拍板 **service 级形态**（长驻 + 内部托管 followup mcp + computer_use 工具归属 openhands-mcp 工具面）——serve 移除后主 agent 会话操控入口回归本模块。

## 业务场景

大脑/用户在命令行操控 openhands-client 的被管会话：启动（run）、暂停/恢复（pause/resume/interrupt）、读状态（status）、人工审批（confirm）、收尾（abort/finish/fork/navigate/cleanup）、官方 goal 循环控制（goal/list/result）。输出 JSON（`{status:"ok",data}` / `{status:"error",code,message}`），供 Agent/程序消费。

**service 形态（2026-08-10 用户拍板）**：openhands-mcp 同时是 **service 级**——长驻 HTTP 服务（service manager 托管），统一注册工具面（goal/judge/followup/会话操控）；**内部托管 followup mcp**（followup_start/followup_status，不再独立进程）；**computer_use 工具（主 agent 工具面）归属本模块**——后端指向 openhands-mcp，goal 为其核心动作。

## 功能范围

### 什么要做

- `src/openhands-mcp/` 模块：`runCli(args, options)` 纯逻辑（可测试，注入 clientFactory/log）+ `bin.js` 入口 + 测试
- **命令面（18 命令：15 基础 + judge + followup_start/followup_status）**：help / run / resume / pause / interrupt / status / abort / confirm / finish / fork / navigate / goal(start|stop|resume) / list / result / cleanup / judge / followup_start / followup_status
- **命令分发 = 注册表**（命令名 → handler，开闭原则：新增命令 = 注册表加一项 + handler，不改分发链）
- **参数输入双支持**：`--flag value` 风格（参考源形态）+ `--json '{"k":"v"}'`（cli-harness-spec 硬规则 2，Agent 机器调用）
- **输出契约**：`help --json` 含 `version/cli/description/commands`；命令输出 `{status:"ok",data}`；错误 `{status:"error",code,message}` + `ERR_OPENHANDS_MCP_*` 错误码
- **Transport 可插拔**：`OPENHANDS_BASE_URL` 环境变量 → `OpenHandsTransport`（真实壳）；否则 `InMemoryTransport`（骨架/测试）
- **门面适配**：`createOpenHandsClient({dir, workflowRef?, transport?})`（03 修正后签名，无 allowPrefixes——审批不在适配层）
- **可执行**：`package.json bin` 注册全局命令 + Windows cmd 三件套（对齐 mytiny 封装模式，用户 2026-08-08 拍板"封装成 Windows cmd"）
- **service 模式（2026-08-10 用户拍板）**：`--http --port` 长驻 HTTP 服务（service manager 托管，端口 8130 登记 PORTS）——**HTTP JSON API**：`POST /api/command {name, args}` → `{status:"ok",data}` / `{status:"error",code,message}`（包 runCli 逻辑：args 转 flags/positionals → 注册表 handler → JSON 输出；命令面与 CLI 同一套 runCli，零逻辑分叉）
- **内部托管 followup mcp（2026-08-10 用户拍板）**：followup 工具（followup_start/followup_status，委派启动——复用原 openhands-tools/steer-mcp 的实现逻辑，2026-08-13 改名）注册进 openhands-mcp 工具面（`POST /api/command {name:"followup_start"|"followup_status"}`），独立 steer-mcp server（8127）停用移除
- **computer_use 工具归属（2026-08-10 用户拍板）**：`src/tools/builtins/computer-use/` 工具（主 agent 工具面）改造为 **goal 命令的封装**——后端 `OPENHANDS_SERVE_URL`（serve 已删）→ `OPENHANDS_MCP_URL`（openhands-mcp service）；语义 = goal（start/stop/resume，objective 下发）；**不用保留 computer_use 这个名字**

### 什么不做（Out of Scope，本次明确不做）

- **tool-service 进程管控**（run spawn 屏幕工具服务 + cleanup 杀进程树）——依赖未移植的 screen-mcp 外设，**完全裁剪**（用户拍板 2026-08-08）；后续随屏幕工具服务一起移植
- **mcp-config**（screen 工具 MCP 配置，`makeScreenToolsMcpConfig`）
- **readWorkflowVersion 版本提醒**（computer-use 特有 workflow 文件读取）
- **serve / cu_\* / e2e_\* / screen 工具服务**（其余消费方，按需后续阶段）
- **自动审批**（ToolStateTracker 白名单审批）——CLI 是**手动命令面**，confirm = 人工审批；自动审批属消费方判定层（serve/cu_\* 场景再挂）
- **多会话切换**（`--session` 参数）——本次**单会话**：stateDir 定位当前会话，fork 产生的新会话切换后续按需（用户拍板 2026-08-08）
- 不新增 openhands-client 门面导出（门面只 re-export 核心，无 cli 反向引用——ESM 环消除，03 决策继承）

## 约束

- **依赖方向**：openhands-mcp → openhands-client（import 门面/transport）；门面不反向依赖（03 已消除 ESM 环，保持）
- **CLI Harness 标准 4 条硬规则**：help --json / 子命令 --json 输入 / stdout JSON / 自测试命令输出 JSON
- **Scope 原语**：client **call 级**（每次命令新建，状态机从 engine.state 文件恢复）；transport **App 级复用**（OPENHANDS_BASE_URL 单例，消费方工厂持有注入）
- **no-user-path**：路径经环境变量注入（`OPENHANDS_STATE_DIR` 默认 `{cwd}/.mypi/openhands`，`OPENHANDS_BASE_URL`），不硬编码盘符/主目录
- **错误码**：`ERR_XXX` 明确（`ERR_OPENHANDS_MCP_*` 前缀）
- **测试**：mock clientFactory 注入，不依赖真实壳/网络

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 模块命名/放置 | `src/openhands-mcp/` | 用户拍板（排除 computer-use/control-plane）；对齐已一般化的 openhands-client 核心 | §功能范围 |
| spawn 裁剪 | run 完全不做 spawn，tool-service 不移植 | 用户拍板"完全裁剪"——tool-service 依赖未移植的 screen-mcp 外设，保留注入点是死代码 | §Out of Scope |
| 命令分发形态 | **注册表**（命令名→handler），非 if/else 链 | 开闭原则——用户关切"新增命令做成可扩展接口"；if/else 链新增命令要改分发逻辑且难测试 | §接口定义 |
| 参数输入 | `--flag` + `--json` 双支持 | cli-harness-spec 硬规则 2（Agent 机器调用）；参考源仅 --flag | §接口定义 |
| 判定权 | CLI 是手动命令面；自动审批（ToolStateTracker）不在 CLI | "适配层薄、判定权在消费方"（03 决策继承）；CLI 的 confirm = 人工审批，不是自动判定 | §Out of Scope |
| 门面适配 | 用 03 修正后签名（无 allowPrefixes），参考源 makeClient 的 allowPrefixes 参数删除 | 03 门面 `createOpenHandsClient({dir, workflowRef?, transport?})` 已定 | §功能范围 |
| help 契约 | 对齐本项目 scanner/README：`version:"1.0"`（协议版本）+ `cli` + `description` + **`base_dir`** + `commands[].params` = 标准 JSON Schema（**键不带 `--`**）；参考源形态（params 键带 `--`、无 base_dir）废弃 | 本项目 `src/cli-harness/types.ts` `CLIHelpResponse` 要求 base_dir 必填；README teach 示例 = JSON Schema + 无 `--` 键 | §接口定义 |
| 位置参数 | goal 的 action / navigate 的 event_id **双支持**：位置参数（`goal start`、`navigate <id>`）+ `--json` 键（`{"action":"start"}`、`{"event_id":"..."}`）；help schema 登记属性 | 用户拍板"双支持"——位置参数兼容人肉调用，--json 供 Agent（Agent 无位置参数概念） | §接口定义 |
| 多会话 | 本次**单会话**：无 `--session`，stateDir 定位当前会话 | 用户拍板——fork 会话切换后续按需；对齐参考源 | §Out of Scope |
| 状态目录 | 默认 `{cwd}/.mypi/openhands`（`OPENHANDS_STATE_DIR` 可覆盖） | 用户拍板——模块已一般化 openhands-mcp，弃 computer-use 遗留命名 | §约束 |
| **service 级（2026-08-10）** | openhands-mcp 是 service（长驻 HTTP，service manager 托管） | 用户拍板"1 service级"——serve 移除后主 agent 会话操控入口回归本模块；统一注册工具面（原项目 agent openhand cli 即 service 形态） | §功能范围 |
| **暴露形态（2026-08-10）** | **HTTP JSON API**：`POST /api/command {name,args}` → `{status,data}`（包 runCli） | 用户拍板"HTTP JSON API（包 runCli）"——computer_use 工具 fetch 直连（与旧 serve /api/command 同形态），CLI 逻辑复用零分叉 | §功能范围 |
| **followup 内部托管（2026-08-10 拍板 + 2026-08-13 改名）** | followup 工具注册进 openhands-mcp 工具面，独立 8127 停用（原 steer_start/steer_status 改名 followup_start/followup_status） | 用户拍板"注册进 openhands-mcp，移除 8127"——openhands-mcp 统一托管工具面（术语表：openhands-mcp 托管 followup mcp） | §功能范围 |
| **computer_use 归属（2026-08-10）** | 主 agent computer_use 工具 = **goal 命令封装**（后端 openhands-mcp；不用保留 computer_use 名字） | 用户拍板"computer_use这个tool就是openhands-mcp托管的工具中的一个 他可以是goal"+"就是goal命令的封装" | §功能范围 |

## 测试接缝（Seam）

- **主接缝** = `src/openhands-mcp/openhands-mcp.test.ts`：mock clientFactory 注入，测命令路由（18 命令逐个走注册表）/ 参数透传（run --workflow → client.run({workflowRef})）/ JSON 输出契约 / 错误码（未知命令 / 缺参数）
- `help --json` 契约冒烟：输出含 `version/cli/description/commands`，命令名齐全
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 模块命名/放置 | openhands-mcp / computer-use（参考源沿用）/ control-plane 聚合 | **openhands-mcp** | 用户拍板；openhands-client 已一般化（不只 computer-use）；control-plane 聚合是未来 serve/cu_*/e2e_* 的归属问题，本次不预建 |
| 2 | spawn 逻辑 | 完全裁剪 / 保留注入点（spawnTools 默认 false） | **完全裁剪** | 用户拍板；tool-service 依赖未移植外设，注入点是死代码，违反"无死代码" |
| 3 | 命令分发 | if/else 链（参考源照抄）/ 注册表 | **注册表** | 开闭原则（用户关切）；注册表 = 新增命令只加项，分发函数无命令名分支（可 grep 验证） |
| 4 | 参数输入 | 仅 --flag（参考源）/ --flag + --json | **--flag + --json** | cli-harness-spec 硬规则 2；参考源 --flag 形态保留兼容人肉调用，--json 供 Agent |
| 5 | 移植方式 | 照抄参考源 / 复制 + 适配 | **复制 + 适配** | 03 门面签名已变（无 allowPrefixes）；makeClient 需去 allowPrefixes，spawn/mcp-config/readWorkflowVersion 依赖裁剪 |
| 6 | 全局命令 | 不注册 / package.json bin + cmd 三件套 | **注册 bin** | 用户 2026-08-08 拍板"封装成 Windows cmd"；对齐 mytiny 模式（`npm run setup` = npm link） |
| 7 | help 契约 | 参考源形态（params 键带 `--`、无 base_dir）/ 本项目 scanner 契约（base_dir 必填 + params 键无 `--`） | **本项目 scanner 契约** | spec 审查发现：`src/cli-harness/types.ts` `CLIHelpResponse.base_dir` 必填，scanner 直接消费；参考源形态不兼容本项目 scanner |
| 8 | 位置参数 | 仅位置参数（参考源）/ 双支持 | **双支持** | 用户拍板；Agent 机器调用走 --json 无位置参数概念，位置参数保留兼容人肉 |
| 9 | 多会话 | 单会话（stateDir 定位）/ --session 切换 | **单会话** | 用户拍板；fork 会话切换后续按需，本次不加复杂度 |
| 10 | 状态目录 | 保留 .mypi/computer-use / 改 .mypi/openhands | **.mypi/openhands** | 用户拍板；模块已一般化 openhands-mcp，弃 computer-use 遗留命名 |

## 接口定义

```typescript
// src/openhands-mcp/types.ts（模块 types 单一事实源）
export interface CliOptions {
  stateDir: string;                    // 状态/Fact 落盘目录（call 级注入）
  projectRoot?: string;                // 项目根（OpenHandsTransport workspace.path）
  workflowRef?: string;                // 默认 workflow 引用
  clientFactory?: (opts: { dir: string; workflowRef: string | null }) => OpenHandsClient; // 测试注入
  log?: (msg: string) => void;         // 日志（stderr）
}
export interface CliResult { exitCode: number; out: string; }
export interface CliCommand {
  name: string;
  description: string;
  params: Record<string, unknown>;     // JSON Schema（help --json 输出）
  handler: (ctx: CliContext) => Promise<CliResult> | CliResult;
}

// 命令面（15）：help run resume pause interrupt status abort confirm finish fork navigate goal list result cleanup
// + judge（plan 20/21）+ followup（内部托管，plan 27——followup_start/followup_status）
// goal 子操作：start（--objective 必带）/ stop / resume
// 位置参数双支持：goal 的 action、navigate 的 event_id 既可用位置参数（goal start / navigate <id>）也可用 --json 键（{"action":"start"} / {"event_id":"..."}）
// 错误码：ERR_OPENHANDS_MCP_UNKNOWN_CMD / ERR_OPENHANDS_MCP_INVALID_PARAMS / ERR_MISSING_* / ERR_OPENHANDS_MCP（兜底）
```

```bash
# 调用形态
openhands-mcp help --json
openhands-mcp run --workflow wf.md --model deepseek-v4-flash
openhands-mcp run --json '{"workflow":"wf.md","model":"deepseek-v4-flash"}'
openhands-mcp goal start --objective "..." --max-iterations 5
openhands-mcp goal start --json '{"objective":"...","max-iterations":"5"}'
openhands-mcp navigate <event_id>
openhands-mcp cleanup

# service 形态（长驻，service manager 托管 8130）——HTTP JSON API 包 runCli
# POST /api/command  body: {"name":"goal","args":{"action":"start","objective":"..."}}
# resp: {"status":"ok","data":{...}} / {"status":"error","code":"ERR_...","message":"..."}
curl -s -X POST http://127.0.0.1:8130/api/command \
  -H "content-type: application/json" \
  -d '{"name":"goal","args":{"action":"start","objective":"..."}}'

# 内部托管 followup（同一端点）：{"name":"followup_start","args":{"task":"..."}} / {"name":"followup_status","args":{"task_id":"..."}}

# computer_use 工具（主 agent 工具面）= goal 命令封装：fetch {OPENHANDS_MCP_URL}/api/command {name:"goal", args:{action, objective}}

# help --json 契约（对齐本项目 cli-harness scanner/README，version=协议版本）
{"version":"1.0","cli":"openhands-mcp","description":"...","base_dir":"/path/to/project",
 "commands":[{"name":"run","description":"...","params":{"type":"object","properties":{"workflow":{"type":"string"},"model":{"type":"string"}},"required":[]}}]}

# 输出
{"status":"ok","data":{...}}
{"status":"error","code":"ERR_...","message":"..."}
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] `help --json` 契约含 `version:"1.0"`/`cli`/`description`/`base_dir`/`commands`，18 命令名齐全（测试断言）
- [ ] 注册表落地：`grep -n "if (cmd ===" src/openhands-mcp/` 仅命中 help 别名特判（help/--help/-h，runCli 特判），命令分发无命令名分支
- [ ] 无 spawn/mcp-config import：`grep -rn "tool-service\|mcp-config" src/openhands-mcp/` 无 import 命中（注释说明可命中）
- [ ] 门面无 openhands-mcp 反向 import（`src/openhands-client/index.ts` 无 openhands-mcp）
- [ ] mock clientFactory 测试全绿（命令路由 + 参数透传 + JSON 契约 + 错误码）

## 待办/开放问题

- 全局 bin 命令名：默认 `openhands-mcp`（package.json bin），Windows cmd 三件套脚本名随 plan 定
- serve/cu_\*/e2e_\* 消费方：后续按需 spec→design→plan，不预建 control-plane 目录

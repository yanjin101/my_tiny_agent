# devlog: openhands-mcp（模块过程记忆——决策/坑/演进/未决）

> 本文件是 openhands-mcp 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **goal_control 已实现未注册**：`src/tools/builtins/computer-use/goalControlTool` 未进 `src/index.ts` createTools（主 agent 12 工具无它）——「主 agent 只挂 e2e MCP」约束下不注册；goal 观测走 e2e_*。
- **fork 切换后续按需**：单会话（stateDir 定位当前会话，无 `--session`）——fork 切换能力留待后续按需。

## 决策记录

- **注册表分发（开闭原则，04 移植）**：新增命令只加注册表项（commands/*.ts + registry.ts 聚合），runCli/runCommand 分发零命令名 if 分支——`if (cmd ===` 仅 help 别名特判。
- **service 级双形态**（2026-08-10 用户拍板，plan 27）：CLI 形态 + 长驻 HTTP JSON API（service manager 托管 8130，`POST /api/command {name,args}`）；**runCommand 是 CLI/HTTP 共享纯函数**——两个入口零逻辑分叉（plan 27 验收 3）。
- **内部托管 followup mcp**（plan 27 用户拍板）：followup_start/followup_status 注册进 openhands-mcp 工具面（独立 steer-mcp server 8127 停用移除）；CLI 形态同样可用。
- **纯适配层消费**（不做业务判定）：confirm = 人工审批命令面，**无自动审批**——审批/判定上移消费方。
- **单会话 + call 级 client**：每次命令/HTTP 请求新建/恢复 OpenHandsClient（从 engine.state 文件），finally close() 用完即弃；WS keep-alive 否则进程挂起。
- **run 完全裁剪 spawn**：tool-service/mcp-config 不 import（spawn 依赖未移植的 screen-mcp 外设，后续随屏幕工具服务一起移植）。
- **门面依赖单向**：只 import `src/openhands-client/index.ts` 门面，门面不反向（ESM 环消除，03 决策继承）。

## 坑记录

- **坑 71：Windows process.exit(0) + keep-alive 连接 → libuv 断言崩溃**（plan 27 审查 🔴-1）：测试/服务收尾**不强制 process.exit**——server.close()（含 closeAllConnections）后事件循环自然退出；强制 exit 在异步连接拆除中触发 Windows libuv 断言崩溃。
- **坑 78：service 拉起未注入 OPENHANDS_BASE_URL → InMemoryTransport**（2026-08-11）：service-manager 的 openhands-mcp 服务定义缺 env，长驻进程全程 InMemory（goal 声称 running 但壳无会话）——修复：配置 agent-server 时注入 `OPENHANDS_BASE_URL: http://127.0.0.1:8000`；未配置 → InMemory 兜底。
- **坑：help --json 顶层契约破坏**（04 三审 🔴-1）：顶层 ok() 包裹会让消费方 JSON.parse 直接失败——help --json 必须顶层输出 CLIHelpResponse（cli-contract 🔒 强制）。
- **坑 74：spec 命令数过时**（文档腐化）：命令数以 registry 为准（当前 18：15 基础 + judge + followup_start/followup_status）——改命令同步 spec，防 spec 与实现漂移。

## 演进里程碑

- **2026-08-12（plan 33/34）**：e2e-mcp env 注入 OH_BRAIN_MCP_CONFIG（大脑挂 brain-link cu_* 工具面）+ OH_CEREBELLUM_MCP_CONFIG（小脑挂 screen-tools screen_* 白名单）——openhands-mcp service 是注入载体
- **2026-08-11（pit 78）**：service env 注入 OPENHANDS_BASE_URL 修复（goal 连真实壳）
- **2026-08-10（plan 27）**：service 级长驻 + followup 托管（原 steer，2026-08-13 改名）+ goal_control 封装（用户拍板）；坑 71 修复；审查 agent-8/9 处置 + postmortem 落盘
- **2026-08-08（plan 04）**：从参考源移植（openhand_service/cli.ts + cli-main.ts，15 命令）；对抗式审查 agent-6/7（2🔴+5🟡、0🔴+4🟡 已处置）+ postmortem 落盘

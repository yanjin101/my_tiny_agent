# devlog: cli-harness（模块过程记忆——决策/坑/演进/未决）

> 本文件是 cli-harness 的**过程记忆**（四种 md 定位之一：内部主体的时间维度记忆）。agent.md 管"现在是什么"，本文件管"怎么走到现在的"。开发本模块前先读（防重开已否决决策、防重复踩坑）。时间倒序，最新在上。

## 未决与 TODO

- **scanner 归档待取回**：scanner.ts（scan/scanAll）已归档（plan 36）——未来若需 CLI 自动发现（help --json 扫描 → Tool 包装进注册表），从 `project_develop_docs/archive/2026-08-12-dead-code/` 取回，勿从零重写。

## 决策记录

- **契约层可移植零依赖**：types.ts 只依赖 node:child_process / node:util——契约层可跨项目复用（CLI Harness 标准）。
- **help --json 顶层契约**：顶层必须是 CLIHelpResponse（无 ok/status 包裹；version/base_dir/commands 必填；params properties 键无 `--` 前缀）——实现方顶层 JSON.parse 直接消费，无剥壳；合规由 cli-contract check 🔒 强制。
- **面向协议而非面向模块**：实现方（built-in-cli/*、openhands-mcp）**不 import 本模块**——只对齐 help --json / CLIResponse 契约。
- **scanner 归档**（plan 36）：扫描逻辑零生产消费方（唯一消费者 harness/bridge.ts 同为死代码）——保持删除，防复活残留。

## 坑记录

- **坑：help --json 契约被实现方破坏**（openhands-mcp 曾踩坑 🔴 修正，04 三审）：顶层 ok() 包裹会让消费方顶层 JSON.parse 直接失败；params 键带 `--` 前缀会让参数校验错位。预防：cli-contract check 🔒 程序强制（openhands-mcp 修正后全绿）。

## 演进里程碑

- **2026-08-12（plan 36）**：scanner.ts 归档（零生产消费方）——模块收缩为纯契约类型层
- **2026-08-10**：agent.md 创建（agent-md rollout，plan 17/18 批次）
- **2026-08-08（plan 01）**：随 agent 核心从 mypi 移植（ToolCLI 接口 + scanner，types.ts + scanner.ts）

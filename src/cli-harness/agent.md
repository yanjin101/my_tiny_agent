# agent.md: cli-harness（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是 CLI Harness 契约层（可移植、零依赖）——定义 help --json/CLIResponse 契约 + scanner 自动发现注册 CLI，让任何遵循标准的 CLI 可被工具系统驱动。给开发本模块的 AI：先读本文件，再读 cli-harness-spec 标准。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: 无独立 spec——工具系统：`project_develop_docs/specs/modules/tool-system-v2.md`；CLI Harness 标准：`.agents/skills/develop-workflow/cli-harness-spec.md`
> 关联 README: `src/cli-harness/README.md`（外部认知——接口规范/错误码/发现流程）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| types.ts | 无状态（纯类型） | CLI 契约单一事实源（CLIHelpResponse/CLIResponse/ToolCLI）——不持有运行时状态 |
| scanner.ts（scan/scanAll） | 无状态（App 级纯函数） | 每次调用 execFile 新建子进程（timeout 10s），无跨调用缓存/单例 |

> 本模块无持久状态（纯类型 + 纯函数）；状态只存在于实现方 CLI 进程内（调用即起即灭）。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**契约类型** → `types.ts`（CLIHelpResponse/CLIResponse 联合/ParamSchema——scanner/消费方/实现方共同依赖）
- 新增**扫描逻辑** → `scanner.ts`（scan 单 CLI / scanAll 批量；ScannerConfig 传 executable/label/cwd）
- 新增**消费方** → import types + scan（现有消费方：`src/tools/harness/bridge.ts` 包 Tool 进注册表）
- **实现方**（built-in-cli/*、openhands-cli）**不 import 本模块**——只对齐 help --json 契约（顶层 CLIHelpResponse 无 status 包裹、params 键无 --、base_dir 必填），合规由 cli-contract check 🔒 强制

> 接口签名以 `types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 契约变更 = 破坏面变更：CLIHelpResponse/CLIResponse 形状改动必须同步所有实现方（openhands-cli 等）+ cli-contract check 全绿——scanner 顶层 JSON.parse 直接消费，无剥壳
2. help --json 顶层必须是 CLIHelpResponse（无 ok/status 包裹；version/base_dir/commands 必填；params properties 键无 -- 前缀）——cli-contract 🔒 强制（openhands-cli 曾踩坑 🔴 修正）
3. 调用输出必须 CLIResponse 联合：status "ok" → data / "error" → code+message（code 用 ERR_*）——types.ts
4. scanner 保持无状态纯函数（不缓存/不单例/不持全局）——fetchHelp 每次 execFile + timeout 10s 防挂起
5. 保持零外部依赖（仅 node:child_process / node:util）——契约层可移植性
6. 改完必须跑 `npm test`（主 tsconfig exclude 本模块 + tools/harness，typecheck 覆盖不到；src/test/run-all 聚合 types.test 是唯一验证面）

## 文档地图

- CLI Harness 标准: `.agents/skills/develop-workflow/cli-harness-spec.md`（ToolCLI 接口 + scanner 规范）
- 工具系统 spec: `project_develop_docs/specs/modules/tool-system-v2.md`（工具框架背景）
- README: `src/cli-harness/README.md`（外部认知：接口规范/错误码/发现流程）
- 契约强制: `built-in-cli/check/src/checkers/cli-contract.ts`（注册 CLI 的 help --json 校验，🔒）
- 消费方: `src/tools/harness/bridge.ts`（scan → Tool 包装进注册表）
- 测试: `src/cli-harness/types.test.ts`（契约形状单测，run-all 聚合）
- 审查专家: 无专属 reviewer——契约合规走 cli-contract check + 各实现方 reviewer

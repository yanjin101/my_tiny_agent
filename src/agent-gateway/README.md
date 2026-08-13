# agent-gateway — 本地委派网关

> 创建日期: 2026-08-13 16:00
> 场景: capability 声明式封装子 agent 委派（第一后端 kimi CLI，agent-core 后续可插拔），为 workflow 重构铺路。外部主体对模块的认知（内部自我认知见 `agent.md`，过程记忆见 `devlog.md`）。

## 定位（一句话）

主 agent / workflow 通过 `agent-gateway` 按 **capability profile** 委派子 agent：能力边界（工具面白名单/禁用）、约束（超时/输出契约）、提示词模板全部声明化，确定性组装，不靠 prompt 文本赌随机性。

## 领域设计（placement tree）

- `domain: agent-gateway（App 级无状态 + Workspace 级落盘）`
- `serves`：主 agent / workflow（接入方式 = CLI 子进程调用；委派是一次性本地进程，跑完退出）
- `exposes`：
  - `run --capability <name> --task "<任务书>"` — 委派执行（返回结构化结论 JSON）
  - `list` — 列出 capabilities/ 目录下声明的 profile
  - `help --json` — CLIHelpResponse 契约（CLI Harness 标准）
- `depends`：kimi CLI（外部命令，`--agent-file` 加载声明）、node:child_process、node:fs；**不依赖** agent-server / openhands-mcp / kimi runtime 进程（独立进程，模块边界 check 强制）

## 暴露端点白名单

| 端点 | 形态 | 参数 | 说明 |
|------|------|------|------|
| `agent-gateway run` | CLI 子命令 | `--capability`（必填，capability 名）/ `--task`（必填，任务书）/ `--cwd`（可选）/ `--timeout-ms`（可选） | 委派执行；输出 `{status:"ok",data:{ok,output,sessionDir,exitCode,elapsedMs}}` 或 `{status:"error",code,message}`（失败时含 `sessionDir`/`output`——定位失败会话，result.json/stdout.txt/stderr.txt 已落盘） |
| `agent-gateway list` | CLI 子命令 | 无 | 列出 capabilities/ 声明的 profile（name/description） |
| `agent-gateway help` | CLI 子命令 | `--json` | CLIHelpResponse 契约（version/cli/description/commands+params） |

> 未知端点 → 拒绝（registry 未注册即报 ERR_GATEWAY_UNKNOWN_CMD）。**裸能力 wrap**：任务书经 `--task` 参数注入，capability 声明文件路径由网关内部定位（不暴露任意文件读）。

## capability 声明（核心概念）

capability 声明 = **kimi Agent 文件超集**（`src/agent-gateway/capabilities/{name}.md`）：

- kimi 认的字段（原样透传给 `--agent-file`）：`name` / `description` / `tools` / `disallowedTools` / `subagents` / 正文（系统提示词模板，`${var}` 由 kimi 渲染）
- agent-gateway 扩展字段（kimi 忽略未知字段——官方明示）：`timeoutMs` / `outputContract`
- 新增 profile = 新增 .md 文件，**不改代码**（dsh"从配置组合、无特权核心"思想）

kimi 官方 `tools`/`disallowedTools` **双重生效**（模型可见 + 执行前强制检查）= 确定性门控，不靠提示词软约束。

## 模块间接线（谁连谁）

```text
主 agent / workflow
  └─ bash 后台拉起 → agent-gateway CLI（bin.js → main.ts → cli.ts → registry.ts）
      ├─ run    → capability-loader（读 capabilities/*.md）→ KimiProvider（spawn kimi --agent-file <decl> -p "<task>"）
      │           → 输出解析（outputContract 校验）→ 落盘 .mypi/agent-gateway/ → 结构化结论 JSON
      ├─ list   → capability-loader.listCapabilities()
      └─ help   → CLIHelpResponse 契约 JSON
```

> **关键实现事实（探针实测 2026-08-13）**：kimi 调用形态必须是 `kimi --agent-file <path> -p "<task>"`——`--agent-file` 在 `-p` **之前**，顺序颠倒会报 "unknown command"。kimi 0.34.0 验证通过。

## 委派结果落盘

`.mypi/agent-gateway/{capability}/{run-ts}/`：结论 JSON（ok/output/sessionDir/exitCode/elapsedMs）+ 原始输出。Workspace 级（工作区独立，防跨工作区状态泄漏）。

## 边界（不属于本模块）

- 监督/纠偏/验证判定（judge / steer / followup mcp）——run-subagent / openhands-mcp 职责
- 被管会话（大脑/小脑）——agent-server（统一 agent runtime 抽象层）职责
- agent-core 后端 provider——后续阶段（DelegationProvider 接口已预留）
- workflow 重构——基于本模块的下一阶段工作

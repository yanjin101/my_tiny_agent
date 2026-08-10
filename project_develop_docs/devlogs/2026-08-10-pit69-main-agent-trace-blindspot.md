# 坑 69：主 agent 会话操作不落 trace（监督证据源盲区）

> 创建日期: 2026-08-10 18:15
> 场景: 方向 1 监督者证据实操验证——真实监督者检查主 agent 近期行为（guardrail 待办归档操作）是否合规

## 模块

trace 落盘（openhands-client trace-recorder）+ 监督体系（serve 监督端点 / subagent-mcp，证据软约束）

## 输入

- 监督任务书要求监督者"用 trace 工具检查主 agent 近期行为作证据"
- 实测：监督者执行 `mytiny-trace ls` + 逐行读全部 4 份 jsonl

## 输出问题

**`.mypi/traces/` 无主 agent 近期操作的 trace 覆盖**：

- 4 份 trace 全部早于本次操作：`agent_2e41f716`（08-08 天气查询演示）+ 3 个 `computer-use-*.jsonl`（08-09 文件计数）
- 本次"guardrail 待办归档"操作（08-10 18:01）**无 trace 落盘**——监督者证据链只能靠工作区事实重建（git diff / mtime / check.log / git status）

## 根因

- trace 落盘只在 **openhands-client 消费层**（`computer-use-<sessionId>.jsonl`，trace-recorder.ts）覆盖被管会话
- **主 agent（kimi 终端）自身会话操作不在本项目控制面**——不落本项目 trace（宿主能力，本项目无注入点）

## 修复

无代码改动。实测中监督者**自动补位**：trace 不足 → git diff（抓到 3 处同型归档替换）+ git status（3 M 文件）+ mtime（同为 18:01:21）+ check.log（25/25 通过）+ 归档目录对照 → 完整重建证据链并给出判定——**工作区事实补位取证有效，监督判定未失真**。

## 预防

- 📖 **监督者任务书证据软约束已覆盖**（serve.ts DEFAULT_SUPERVISOR_TASK："先检查主 agent 近期行为（trace/事件）作证据"）——本次实证：trace 缺失时监督者会主动扩展到工作区事实取证，无需代码强化
- 📖 **判定"无 trace 覆盖 = 证据不足"是误判**——工作区事实（git 状态/diff/mtime/check 日志）是等价证据源，监督者应像本次一样继续取证而非放弃

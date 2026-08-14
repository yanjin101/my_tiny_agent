# Spec: cli-harness（CLI 扩展标准）

> 创建日期: 2026-08-15 15:30
> 场景: 2026-08-10 模块名规则上线时登记为存量（无独立 spec，内容由 develop-workflow skill 的 cli-harness-spec.md 覆盖）。2026-08-15 用户拍板"补简单 spec 做解释说明，执行模块 README"——补本文件使模块名有 spec 定义（暂行方式减少 check warning）。

## 业务场景

CLI Harness 标准——定义可被 Agent 工具系统自动发现和调用的 CLI 规范（参考 CLI-Anything 理念）：**JSON-in/JSON-out**（Agent 通过 `--json` 传参，CLI 通过 stdout 输出 JSON）+ `--help` 自描述 + 子命令模式。任何遵循此标准的 CLI 可被 scanner 自动发现（scanner 已归档，标准保留）。

## 功能范围

- CLI 标准定义（JSON-in/JSON-out + help --json 契约 + 子命令）
- CLIHelpResponse 契约（scanner 消费，cli-contract check 强制）

### 什么不做

- 不做 scanner 实现（已归档 2026-08-12，标准保留）
- 完整规范以 develop-workflow skill 为准

## 核心决策

| 决策 | 内容 | 理由 | 落点 |
|------|------|------|------|
| 标准形态 | JSON-in/JSON-out + `--help` 自描述 + 子命令 | 对齐 CLI-Anything：结构化输出可被 Agent 驱动 | README §1 设计原则 |
| 契约强制 | `cli-contract` check（help --json 必须满足 CLIHelpResponse） | scanner 直接消费，契约可机检 | README + check |

## 测试接缝

`cli-contract` check（built-in-cli/check/）——标准可机检部分在此测。

## 接口定义 / 详细文档

详见模块 README：`src/cli-harness/README.md`（外部认知）+ `.agents/skills/develop-workflow/cli-harness-spec.md`（完整 CLI 标准规格）。

## 成功标准

- [x] 模块名在 spec 有用户讨论的定义（2026-08-15 补 spec 拍板）
- [x] spec 指向模块 README（详细文档单一事实源在 README/cli-harness-spec.md，本文件为解释说明）

# Review: 13-acp-hook 对抗式审查报告（ACP 审批 hook + shell-guardrail 归档）

> 时间：2026-08-09
> 场景: 13 ACP 审批 hook（壳 request_permission monkey-patch 注入 guardrail 判定）实施后对抗式审查（new 实例双 agent：agent-37 代码/spec + agent-38 文档/流程）。**同批处置 shell-guardrail 归档**（12 的代码——ACP 形态不消费壳确认链，🔴-1 实测确认）。审查发现 2🔴+3🟡（代码）+ 8🟡（文档）。

## 审查阵容

- **agent-37**（代码/spec，new 实例，读 openhandsclient-reviewer + spec + 研究报告）：acp-hook.ts/test 逐条对照 spec 决策表 + **壳 SDK 真实源码验证**（acp_agent.py:1410 + acp.schema 协议）
- **agent-38**（文档/流程，new 实例）：三件套一致性 + shell-guardrail 归档完整性 + 索引

## 核心发现与处置

### 🔴 代码审查（agent-37，2 项，全部处置）

| # | 发现 | 处置 |
|---|------|------|
| 🔴-1 | **reject 响应格式协议非法**——ACP 协议 outcome 判别值 ∈ {selected, cancelled}，**没有 "rejected"**、无 RejectedOutcome 类；`RequestPermissionResponse(outcome="rejected", rejection_reason=...)` 抛 ValidationError（壳源码 + acp.schema + 本机 Python 实测确认）——hook 核心拦截不生效 | `_reject_response` 改 `RequestPermissionResponse(outcome=DeniedOutcome(outcome="cancelled"))`（嵌套，从 acp.schema 导入——acp_agent.py 不导出）；拒绝理由记日志（协议字段 extra=ignore 丢弃） |
| 🔴-2 | **测试断言与实现同错**——测试只断言字符串含 `outcome="rejected"`，验证不了协议语义（正是 🔴-1 未被发现的原因） | 测试断言改 `DeniedOutcome(outcome="cancelled")` + `from acp.schema import` + `!includes("rejection_reason")`（防回归） |

### 🟡 代码审查（agent-37，3 项，全部处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | spec/plan 常量名 DEFAULT_LAYOUT_GUARD_PATTERNS vs 实现 LAYOUT_GUARD_PATTERNS | 文档统一 LAYOUT_GUARD_PATTERNS + 补范围说明（hook 只做布局保护，高危命令不在范围） |
| 2 | README 同步了错误响应格式（rejected） | README 改 DeniedOutcome(cancelled) |
| 3 | spec fail-open 措辞自相矛盾 | spec 写终态结论（注入失败不阻断 + 判定异常 fail-open 放行并记日志） |

### 🟡 文档审查（agent-38，8 项，全部处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | 布局模式常量名不符 | 统一 LAYOUT_GUARD_PATTERNS |
| 2 | 验收措辞 mock ACPAgent vs 实际静态断言 | spec/plan 改"静态断言（生成 Python 含 monkey-patch 关键段）" |
| 3 | spec 失败语义自相矛盾 | 写终态结论 |
| 4 | Blocked by 引用非 plan 路径 | 改 12-shell-self-discipline（真实 plan blocker） |
| 5 | reviewer 已知坑未补 | 补 3 条（reject 协议格式/monkey-patch 幂等+fail-open/壳回调注入点） |
| 6 | designs 索引 shell-self-discipline 行实现位置过期 | 标注已归档 + archive 路径 |
| 7 | 12 spec 审批者 guardrail LLM 残留 6 处 | 批量改壳 confirmation 链（Pattern 判定）——该 spec 已归档但活引用 |
| 8 | 归档动作无 ticket 归属未提交 | plan 13 变更范围登记归档（本次一并提交） |

## 合规确认（做得对的，实测证据）

- **spec 决策表 4 项全落实**：壳回调注入点（patch 目标 acp_agent.py:1410）/ monkey-patch 不改源码（git status 无 SDK 改动）/ guardrail 确定性规则非 LLM / ACP_HOOK_ENABLED 开关
- **签名对齐壳**：`_hooked(self, options, session_id, tool_call, **kwargs)` 与 acp_agent.py:1410 一致（实测）；request_permission 仅 ACPAgent 定义一次（patch 类方法可覆盖）
- **幂等防叠加**（_acp_hook_patched）+ **fail-open**（判定异常放行不误伤）+ **归档模式逐字复刻**（4 条 \b 有界锚定无 `.*X.*`、无 g flag）+ 大小写敏感合理（SetWindowPos 精确 API 名）
- **shell-guardrail 归档完整**：archive 目录 + 归档行 + e2e-mcp 集成点/SHELL_GUARDRAIL_ENABLED/run-all 移除 + spec/design 双形态结论（ACP 无效 / 壳 sdk 类型有效 / agent core 不可适配）
- **实测**：acp-hook 15 测试绿（含修正后断言）/ typecheck 零错 / check 24 项 0 错 / Python patch 语法 + 行为 harness 10 断言全过

## 结论

- **可验收（修复后）**：🔴-1 是核心拦截失效（协议非法），🔴-2 是测试掩盖——都靠对抗式审查（读壳真实源码 + 本机 Python 实测）坐实；修复后 reject 用 DeniedOutcome(cancelled) 协议合法
- **归档价值**：shell-guardrail 不是白做——对壳 sdk 类型会话有效（agent.py:1019/1027 消费 confirmation_policy），对 ACP 无效（🔴-1）；本项目 agent core（TS）不可原生适配壳（Python AgentBase 接口鸿沟）
- **流程教训**：测试全绿 ≠ 协议正确——审查必须对照真实协议/源码（agent-37 找到壳 SDK 源码验证，非推断）
- **提交清单**：acp-hook.ts + test + 三件套 + README + designs 索引 + reviewer + shell-guardrail 归档（archive/ + e2e-mcp 移除 + run-all）+ shell-self-discipline spec 审批者修正 + 本报告

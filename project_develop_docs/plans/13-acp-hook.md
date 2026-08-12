# Plan: 13-acp-hook — ACP 审批 hook（壳 request_permission 注入 guardrail 判定）

> 创建日期: 2026-08-09 19:40
> 场景: 用户拍板"开始做acp适配的hook"（2026-08-09）——约束 kimi ACP 会话 built-in 工具。机制确认：kimi 权限门 manual → fallback-ask → ACP request_permission → 壳回调（决策端，auto-approve）。hook = monkey-patch 壳回调为 guardrail 判定（布局保护命中 → reject）。
> 状态：已完成（2026-08-09 实施 + 对抗式审查 agent-37/38 处置（2🔴+3🟡+8🟡，含 shell-guardrail 归档）；审查报告落盘 audits/2026-08-09-acp-hook-review.md）
> 关联 spec: `project_develop_docs/specs/modules/approval-gate.md`（模块 2026-08-12 由 acp-hook 改名 approval-gate）
> 关联 design: `project_develop_docs/designs/acp-hook.md`
> Blocked by: 12-shell-self-discipline（已完成）——其调研结论（ACP 形态不消费壳确认链 → hook 走壳回调）+ 布局保护模式复用自其归档；研究报告 2026-08-09-1923-kimi-permission-modes（已完成，补充背景）

## 变更范围

**新增 `src/openhands-client/acp-hook.ts`**：
- `guardrailDecision` — 纯函数（tool_call 布局保护命中 → reject 理由 / 正常 → null 放行）
- `acpHookPatchCode` — patch 代码/指令（给 agent-server 启动注入）
- `LAYOUT_GUARD_PATTERNS` — 布局保护模式（复用 shell-guardrail 归档）

**改动**：
- `src/openhands-client/acp-hook.test.ts` — 新增测试（guardrailDecision + patch 静态断言）
- `src/openhands-client/README.md` — acp-hook 节
- `src/test/run-all.ts` — 注册 acp-hook 测试
- `project_develop_docs/designs/README.md` — 索引补 acp-hook
- `AGENTS.md` — 结构树补 acp-hook.ts（如需）
- **归档 shell-guardrail（本次一并提交）**：shell-guardrail.ts/.test.ts → `project_develop_docs/archive/shell-guardrail-2026-08-09/`；e2e-mcp 集成点 + e2e-mcp.test.ts 相关用例 + run-all 注册移除（ACP 形态不消费壳确认链，🔴-1 实测确认）——spec/design 双形态结论已更新

**不改动**：openhands-sdk 源码文件（monkey-patch 运行时覆盖）；kimi 权限门（kimi 内部机制）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [x] acp-hook.test.ts 全绿：guardrailDecision（布局模式命中 → reject 理由 / 正常工具 → null 放行 / 边界）/ acpHookPatchCode 静态断言（生成 Python 含 monkey-patch 关键段 + 幂等标记 + DeniedOutcome(cancelled) reject + 开关 + 无盘符）
- [x] 决策者 = guardrail 规则（确定性，非主 agent、非 LLM）——代码证据
- [x] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/openhands-client/acp-hook.ts` 零命中
- [x] 不改 openhands-sdk 源码文件（monkey-patch 运行时覆盖）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表——壳回调注入点/monkey-patch/确定性规则 已登记）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（openhands-client/README acp-hook 节）
- [x] AGENTS.md 结构树同步（如需）
- [x] 坑记录分流（monkey-patch 幂等/guardrail 规则/壳回调注入点——进 reviewer 已知坑）

## 实施步骤（分步，每步可验证）

### 步骤 1：acp-hook.ts 核心
- [x] guardrailDecision（纯函数：布局保护命中 → reject 理由 / null 放行）
- [x] acpHookPatchCode（patch 指令：monkey-patch ACPAgent.request_permission）

### 步骤 2：测试
- [x] acp-hook.test.ts（guardrailDecision 全分支 + patch mock + 幂等 + 开关）
- [x] run-all 注册

### 步骤 3：集成验证
- [x] typecheck + check + verify 全绿
- [x] README/AGENTS/designs 索引同步

## 回滚方案

- acp-hook.ts 独立文件，回退 = 删文件 + run-all 撤销（不影响既有）；monkey-patch 未注入 agent-server 前是纯定义（无运行时影响）

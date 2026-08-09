# Plan: 12-shell-self-discipline — 壳侧约束（confirmation_policy + security_analyzer REST 配置）

> 创建日期: 2026-08-09 23:59
> 场景: 用户拍板"直接进开发流程 我相信 openhand sdk 的可用性"（2026-08-09）——约束大脑 built-in 工具（工具面白名单管不到），走壳 permission 层（REST 配置，不 fork SDK）。延续 self-discipline（11）：guardrail LLM 审批，主 agent 只观测。
> 状态：已完成（2026-08-09 实施 + 对抗式审查 agent-32/33 处置（2🔴+7🟡，含端到端实测裁决：🔴-1 ACP 会话不消费确认链——配置可写零效果，文档诚实标注；🔴-2 high_patterns 保留壳默认防护）；审查报告落盘 audits/2026-08-09-shell-self-discipline-review.md）
> 关联 spec: `project_develop_docs/specs/modules/shell-self-discipline.md`
> 关联 design: `project_develop_docs/designs/shell-self-discipline.md`
> Blocked by: 11-self-discipline（已完成）——复用 guardrail.ts 逻辑；依赖 agent-server（外部 SDK，REST 端点已查证）

## 变更范围

**新增 `src/openhands-client/shell-guardrail.ts`**（壳侧约束配置器）：
- `buildShellGuardrailConfig` — 构造壳侧配置（ConfirmRisky + security_analyzer 格式，对齐壳 models.py）
- `configureShellGuardrail` — 经 REST 设置 confirmation_policy + security_analyzer（POST /api/conversations/{id}/...）

**改动**：
- `src/openhands-tools/e2e-mcp.ts` — e2e_spawn 建大脑会话后自动调 configureShellGuardrail（SHELL_GUARDRAIL_ENABLED 开关）
- `src/openhands-client/shell-guardrail.test.ts` — 新增测试（mock fetch）
- `src/openhands-tools/e2e-mcp.test.ts` — 扩展（spawn 后配置）
- `src/openhands-client/README.md` — shell-guardrail 节
- `src/test/run-all.ts` — 注册 shell-guardrail 测试
- `project_develop_docs/designs/README.md` — 索引补 shell-self-discipline
- `AGENTS.md` — 结构树补 shell-guardrail.ts（如需）

**不改动**：openhands-sdk（REST 足够不 fork）；主 agent 审批（不接入）；guardrail.ts（复用不重复实现）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [x] shell-guardrail.test.ts 全绿：buildShellGuardrailConfig（ConfirmRisky 配置 + threshold/confirm_unknown）/ configureShellGuardrail mock fetch（POST 请求体正确：conversation id + policy + security_analyzer + 规则注入）/ enabled=false 跳过 / 配置失败报错
- [x] e2e-mcp.test.ts 扩展全绿：e2e_spawn 后调用 configureShellGuardrail（mock client 验证）
- [x] 审批者 = guardrail LLM（非主 agent）——代码证据
- [x] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/openhands-client/shell-guardrail.ts` 零命中
- [x] REST 端点对齐：POST /confirmation_policy + /security_analyzer（壳 conversation_router.py:426/443）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表——壳 permission 层/REST 配置/e2e_spawn 自动/guardrail 审批 已登记）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（openhands-client/README shell-guardrail 节）
- [x] AGENTS.md 结构树同步（如需）
- [x] 坑记录分流（壳 REST 端点格式/ConfirmRisky 阈值/guardrail 适配——进 reviewer 已知坑）

## 实施步骤（分步，每步可验证）

### 步骤 1：shell-guardrail.ts 核心
- [x] buildShellGuardrailConfig（ConfirmRisky + security_analyzer 格式，对齐壳 models.py——先读壳 SetConfirmationPolicyRequest/SetSecurityAnalyzerRequest 确认字段）
- [x] configureShellGuardrail（POST /confirmation_policy + /security_analyzer，mock fetch 可测）

### 步骤 2：e2e-mcp 集成
- [x] e2e_spawn 建大脑会话后自动调 configureShellGuardrail（SHELL_GUARDRAIL_ENABLED 开关）
- [x] shell-guardrail.test.ts + e2e-mcp.test.ts 扩展

### 步骤 3：集成验证
- [x] run-all 注册 + typecheck + check + verify 全绿
- [x] README/AGENTS/designs 索引同步

## 回滚方案

- shell-guardrail.ts 独立文件，回退 = 删文件 + e2e-mcp.ts 撤销集成（不影响既有闭环）

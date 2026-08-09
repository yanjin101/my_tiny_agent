# Plan: 11-self-discipline — guardrail LLM 布局保护审批（主 agent 只观测）

> 创建日期: 2026-08-09 23:59
> 场景: 用户拍板 ToolShield 模式（2026-08-09，"就这个方向了 开始"）——guardrail LLM 审大脑动作（独立裁判，非主 agent），越界动作 escalate 审批。基于 openhands-sdk ToolShieldLLMSecurityAnalyzer 模式（actor/judge 分离 + RISK 解析 + 防注入），接入本项目已有 ApprovalPolicy。
> 状态：已完成（2026-08-09 实施完成：guardrail 19 测试 + approval 8 测试全绿，typecheck/verify 全过；对抗式审查 agent-29 处置后落盘 audits/2026-08-09-self-discipline-review.md）
> 关联 spec: `project_develop_docs/specs/modules/self-discipline.md`
> 关联 design: `project_develop_docs/designs/self-discipline.md`
> Blocked by: 无——独立审批适配层（不依赖其他模块；approval.ts 已存在）

## 变更范围

**新增 `src/openhands-client/guardrail.ts`**（guardrail 审批器）：
- `GuardrailAnalyzer` — 独立 LLM 审动作（结构化渲染 + 历史窗口）→ RISK
- `parseRisk` — 纯函数防注入解析（剥离 untrusted 标签内 RISK / 多标签歧义 → UNKNOWN）
- `safetyExperiences` 注入（布局保护规则）

**改动**：
- `src/openhands-client/approval.ts` — ApprovalPolicy.decide 接入 guardrail（LOW→approve_always / MEDIUM/HIGH/UNKNOWN→escalate）+ decide async 化 + riskProvider 注入
- `src/openhands-client/approval.test.ts` — 扩展 decide 接入测试
- `src/openhands-client/guardrail.test.ts` — 新增纯函数 + mock LLM 测试
- `src/openhands-client/openhands-client.test.ts` — decide 同步调用加 await（async 化破坏面）
- `src/test/run-all.ts` — 注册 guardrail 测试
- `src/openhands-client/README.md` — guardrail 模块认知
- `AGENTS.md` — 结构树补 guardrail.ts（如需）
- `project_develop_docs/designs/README.md` — 索引补 self-discipline

**不改动**：openhands-sdk（不 fork）；主 agent 审批（不接入）；screen 工具（正常动作放行）

## 验收标准（必填，可验证）

- [x] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [x] guardrail.test.ts 全绿：parseRisk（防注入剥离 / 多标签歧义→UNKNOWN / 单标签→风险）/ GuardrailAnalyzer mock LLM 注入（RISK 判定 + 历史窗口 + resetHistory）
- [x] approval.test.ts 扩展全绿：ApprovalPolicy.decide 接入 guardrail（LOW→approve_always / HIGH→escalate / UNKNOWN→escalate）
- [x] 审批者 = guardrail LLM（非主 agent、非 actor 自评）——代码证据（guardrail.ts 用独立 llm 调用器，无主 agent 审批路径）
- [x] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/openhands-client/guardrail.ts` 零命中
- [x] 主 agent 审批未接入（无主 agent 审批代码路径）

## 完成 checklist（收尾必做，check 强制）

- [x] 决策变更已同步 spec（决策表——guardrail 审批者/LOW 放行/safety_experiences 注入/不 fork SDK 已登记）
- [x] 文档三件套一致（design 终态无过程残留 / plan 验收措辞与实际实现一致）
- [x] 模块 README 同步（openhands-client/README guardrail 节）
- [x] AGENTS.md 结构树同步（如需）
- [x] 坑记录分流（ToolShield 防注入/actor-judge 分离/UNKNOWN 保守——进 reviewer 已知坑）

## 实施步骤（分步，每步可验证）

### 步骤 1：guardrail.ts 核心
- [x] GuardrailAnalyzer（llm 注入 + safetyExperiences + 历史窗口 + analyze）
- [x] parseRisk（纯函数防注入：剥离 untrusted 标签内 RISK / 多标签歧义 → UNKNOWN / 单标签 → 风险）

### 步骤 2：接入 ApprovalPolicy
- [x] approval.ts decide 增加 guardrail 判定（LOW→approve_always / MEDIUM/HIGH/UNKNOWN→escalate）
- [x] guardrail.test.ts + approval.test.ts 扩展

### 步骤 3：集成验证
- [x] run-all 注册 + typecheck + check + verify 全绿
- [x] README/AGENTS/designs 索引同步

## 回滚方案

- guardrail.ts 独立文件，回退 = 删文件 + approval.ts 撤销接入（不影响既有审批逻辑）

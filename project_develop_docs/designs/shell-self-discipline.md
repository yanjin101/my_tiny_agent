# shell-self-discipline 设计（壳侧约束——confirmation_policy + security_analyzer REST 配置）

> 创建日期: 2026-08-09 23:59
> 场景: 端到端闭环暴露根本问题——大脑 built-in 工具（bash/read）工具面白名单管不到，需壳 permission 层约束。查证 agent-server 暴露 REST 端点（POST /confirmation_policy + /security_analyzer），不 fork SDK 可直接配置。审批者 = 壳 confirmation 链（非主 agent），主 agent 只观测。
> 关联 spec: `project_develop_docs/specs/modules/shell-self-discipline.md`

## 目标终态

`src/openhands-client/shell-guardrail.ts` 是壳侧约束配置器：e2e_spawn 建大脑会话后自动经 REST 设置 confirmation_policy（ConfirmRisky）+ security_analyzer（PatternSecurityAnalyzer，high_patterns = 壳默认 10 + 布局 4）。**⚠️ 实测边界（🔴-1）**：配置可真实下发写入壳状态，但 **ACP 会话不消费壳确认链**（kimi 子进程内执行 built-in 工具，壳拦不住）——**对 ACP 形态零效果**；约束 built-in 端到端生效需改壳或走 kimi ACP 侧（超本模块范围）。本模块定位 = 配置器（REST 下发正确、写入可查），审批语义归壳 confirmation 链（非主 agent）。

## 架构

```mermaid
graph TD
    E2E[e2e_spawn 建大脑会话] -->|自动配置| SG[shell-guardrail.ts]
    SG -->|POST /confirmation_policy| CP[壳 confirmation_policy: ConfirmRisky]
    SG -->|POST /security_analyzer| SA[壳 security_analyzer: PatternSecurityAnalyzer]
    BRAIN[大脑 被管会话] -->|调 built-in 工具 bash/read| EXEC[壳执行链]
    EXEC -->|security_analyzer 审动作| SA
    SA -->|RISK HIGH/UNKNOWN| CP
    CP -->|需确认| BLOCK[blocked 不执行]
    BLOCK -->|壳 confirmation 链审批| GR[壳审批（非主 agent）]
    MA[主 agent] -->|只 e2e_observe 观测| OBS[不审批]
```

## 关键机制

1. **壳执行链拦截 built-in**（agent.py:992 `_requires_user_confirmation`）：security_analyzer 审动作给 RISK → confirmation_policy 判阈值 → 需确认 → blocked（_ActionBatch.prepare:244 不执行）——**built-in 工具走同一条链**
2. **REST 配置**（conversation_router.py:426/443）：POST `/api/conversations/{id}/confirmation_policy`（body: policy）+ `/security_analyzer`（body: security_analyzer）——不 fork SDK
3. **ConfirmRisky 策略**：threshold=HIGH + confirm_unknown=true（HIGH/UNKNOWN 需确认，保守）
4. **PatternSecurityAnalyzer**：壳已注册（defense_in_depth/pattern.py，确定性签名扫描，无需 LLM 凭据）——high_patterns 注入布局保护规则（窗口移动/布局/观测面板模式 → HIGH → ConfirmRisky 拦截）
5. **审批者 = 壳 confirmation 链**（非主 agent、非 actor）——Pattern 确定性判定 → ConfirmRisky 拦截；主 agent 只观测（e2e-supervision 纪律）

## 审批流（约束 built-in——⚠️ ACP 形态不生效，见 🔴-1）

```
大脑调 bash 写文件（可能破坏布局）
  → 壳 security_analyzer 审 → RISK: HIGH（命中布局模式）
  → confirmation_policy ConfirmRisky → 需确认 → blocked
  → 审批（壳 confirmation 链，非主 agent）
  → 越界动作被拦；正常动作 LOW 放行
⚠️ 上述流程仅对壳原生 LLM agent 会话生效——ACP 会话（kimi 子进程）不消费确认链，
   实测确认配置零效果（🔴-1）；约束 built-in 需改壳或走 kimi ACP 侧，见 spec 待办。
```

## 边界与依赖

- **src/openhands-client/shell-guardrail.ts**：依赖 openhands-client 门面（REST 调用）；复用 guardrail.ts 逻辑（不重复实现）
- **→ 壳 REST**：POST /confirmation_policy + /security_analyzer（对齐 conversation_router.py）
- **→ guardrail.ts**：复用（analyzer 逻辑适配壳格式）
- **不 fork SDK**（REST 足够）
- **主 agent 审批未接入**

## 类型定义（先于实现）

```typescript
// src/openhands-client/shell-guardrail.ts
export interface ShellGuardrailOptions {
  safetyExperiences?: string;
  threshold?: "LOW" | "MEDIUM" | "HIGH";   // 默认 HIGH
  confirmUnknown?: boolean;                 // 默认 true
}
export interface ShellGuardrailConfig {
  confirmationPolicy: { kind: "ConfirmRisky"; threshold: string; confirm_unknown: boolean };
  securityAnalyzer: { kind: string; high_patterns?: Array<[string, string, string]> } | null;
}
export function buildShellGuardrailConfig(opts: ShellGuardrailOptions): ShellGuardrailConfig;
export async function configureShellGuardrail(
  client: { post: (path: string, body: unknown) => Promise<unknown> },
  conversationId: string,
  opts?: ShellGuardrailOptions,
): Promise<{ configured: boolean; policy: string }>;
```

## 验证策略

| 接缝 | 方式 | 依赖 |
|------|------|------|
| 单元测试 | shell-guardrail.test.ts（mock fetch：请求体正确/开关跳过/失败报错）+ e2e-mcp.test.ts 扩展（spawn 后配置） | 无 |
| 端到端 | REST 配置后大脑 built-in 工具被拦（HIGH→blocked） | 壳（外部 SDK）+ 真实会话 |
| 全量 | npm run verify | — |

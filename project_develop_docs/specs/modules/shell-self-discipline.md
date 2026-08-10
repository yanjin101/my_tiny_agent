# Spec: shell-self-discipline（壳侧约束——confirmation_policy + security_analyzer REST 配置）

> 创建日期: 2026-08-09 23:59
> 场景: 用户拍板"直接进开发流程 我相信 openhand sdk 的可用性"（2026-08-09）——端到端闭环暴露根本问题：大脑的 built-in 工具（bash/read/write）工具面白名单约束不到（只有自定义 MCP 能白名单），需走壳的 permission 层约束。**查证：agent-server 暴露 REST 端点（POST /api/conversations/{id}/confirmation_policy + /security_analyzer），不 fork SDK 可直接配置**。**⚠️ 实测边界（09 审查 🔴-1 + 后续调研确认）**：壳有两套 agent 形态——`ACPAgent`（走 ACP 子进程如 kimi）与原生 `Agent`（sdk 类型，OpenHands 自带 Python agent runtime）：
> - **ACP 形态**（当前大脑 = kimi acp 子进程）：built-in 工具在 kimi 子进程内执行，壳确认链不消费（acp_agent.py grep confirmation_policy 零命中 + request_permission auto-approve）——**shell-guardrail 对 ACP 无效**
> - **sdk 形态**（壳原生 Agent，agent.py:354）：完整消费 confirmation_policy（:1027 should_confirm）+ security_analyzer（:1019 analyze_pending_actions）——**shell-guardrail 对 sdk 类型会话有效**
> - **本项目 agent core（TS）不可原生适配壳**：壳 AgentBase 要求 Python LLM（openhands.sdk.llm）+ step 抽象方法，本项目是 TS React Loop——语言/接口鸿沟，不存在"本项目 agent core 进壳"路径
> **结论**：shell-guardrail 约束"壳 sdk 类型会话"（未来场景），对当前 kimi ACP 形态需走 **ACP hook**（改壳 request_permission 回调，auto-approve → 我们的 guardrail 判定）——**本模块（shell-guardrail）因当前 ACP 形态无消费方而归档**（保留文档结论，代码移 archive）。

## 业务场景

端到端 goal 闭环中，大脑（壳内被管会话）执行时调用 built-in 工具（bash/read/write——kimi runtime 自带，非 MCP 面）可能破坏主 agent 布局。**工具面白名单管不到 built-in**——唯一约束路径 = 壳的 permission 层：

```
大脑调 bash（built-in）
  → 壳 _requires_user_confirmation：security_analyzer 审动作给 RISK → confirmation_policy 判阈值
  → HIGH/UNKNOWN → blocked（不执行）→ 审批
  → 审批者 = 壳 confirmation 链（Pattern 判定，非主 agent）→ 主 agent 只观测
```

**查证结论**：agent-server（openhands-sdk）暴露 REST 端点设置这两个约束（conversation_router.py:426/443）——`POST /api/conversations/{id}/confirmation_policy`（body: policy）+ `POST /api/conversations/{id}/security_analyzer`（body: security_analyzer）。**不需要 fork SDK**。

## 功能范围

### 什么要做

- **`src/openhands-client/shell-guardrail.ts`**（新增）——壳侧 self-discipline 配置器：
  - `configureShellGuardrail(client, conversationId, opts)` — 经 REST 设置 confirmation_policy（ConfirmRisky）+ security_analyzer（**壳已注册 PatternSecurityAnalyzer**，high_patterns 注入布局保护规则）
  - `ConfirmationPolicyRequest` / `SecurityAnalyzerRequest` 构造（对齐壳 models.py 格式：policy 传 `{kind:"ConfirmRisky", threshold, confirm_unknown}`；security_analyzer 传 `{kind:"PatternSecurityAnalyzer", high_patterns}`）
  - **规则注入**：布局保护 safety_experiences（"不移动主 agent 布局窗口/不点击观测面板区域"）
- **e2e-mcp 集成**：e2e_spawn 建大脑会话后自动调 configureShellGuardrail（大脑 built-in 工具被壳约束）——**非主 agent 审批，壳 confirmation 链审**
- **测试**：configureShellGuardrail mock fetch（请求体正确：policy kind/security_analyzer 配置/会话 id）+ e2e_spawn 集成（spawn 后调用配置）
- **配置可开关**：env `SHELL_GUARDRAIL_ENABLED`（默认 true；false 时跳过配置，built-in 不受限）

### 什么不做（Out of Scope）

- **不 fork openhands-sdk**（REST API 已足够，不改外部代码）
- **不实现壳侧 security_analyzer 本体**（本模块是"配置器"（REST 调用），用**壳已注册 PatternSecurityAnalyzer**（defense_in_depth/pattern.py，确定性签名扫描，无需 LLM 凭据）——布局保护规则注入 high_patterns；自研 GuardrailAnalyzer（guardrail.ts）壳未注册，不 fork SDK 前不可下发）
- **主 agent 审批**（用户明确不要——审批者 = 壳 confirmation 链（Pattern 判定，非主 agent））
- **改 confirmation_policy 本体**（壳内置 ConfirmRisky/NeverConfirm/AlwaysConfirm，本模块只选配）
- **三分屏布局本身**（布局脚本已有）

## 约束

- **依赖方向**：src/openhands-client/shell-guardrail.ts 依赖 openhands-client 门面（client 调 REST）——同一模块内
- **REST 端点**：`POST /api/conversations/{id}/confirmation_policy` + `POST /api/conversations/{id}/security_analyzer`（对齐壳 conversation_router.py）
- **请求体格式**：policy 对齐 `ConfirmationPolicyBase`（ConfirmRisky: threshold/confirm_unknown）；security_analyzer 对齐 `SecurityAnalyzerBase`（可 null 清除）
- **审批者**：壳 confirmation 链（Pattern 判定 → ConfirmRisky，非主 agent、非 actor）——主 agent 只观测
- **错误码**：`ERR_SHELL_GUARDRAIL_*`（配置失败 → 报错不静默；enabled=false 时跳过）
- **no-user-path**：无盘符硬编码（env 注入）

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 约束层 | **壳 permission 层（confirmation_policy + security_analyzer）** | 用户"大脑使用的 kimi agent runtime 的 built in 工具无法约束 是不是应该在 permission 上面做更多的约束"——查证：这是唯一能约束 built-in 的层（工具面白名单管不到）。**⚠️ 实测边界：对 ACP 形态无效（kimi 子进程不消费），对壳 sdk 类型会话有效（agent.py:1019/1027）——ACP 形态走壳 request_permission hook** | §业务场景 |
| 配置方式 | **REST API（不 fork SDK）** | 查证 agent-server 暴露 POST /confirmation_policy + /security_analyzer 端点 | §功能范围 |
| 审批者 | **壳 confirmation 链**（Pattern 判定 → ConfirmRisky，非主 agent） | ACP 形态不消费壳确认链（🔴-1）；主 agent 只观测（e2e-supervision） | §功能范围 |
| 集成点 | e2e_spawn 建大脑会话后自动配置 | 大脑会话创建即被约束（built-in 工具受限），无需人工干预 | §功能范围 |
| 可开关 | env SHELL_GUARDRAIL_ENABLED | 默认 true；需绕过约束时显式关闭（调试/兼容） | §功能范围 |

## 测试接缝（Seam）

- **主接缝 1** = `src/openhands-client/shell-guardrail.test.ts`：configureShellGuardrail mock fetch（POST 请求体正确：policy kind=ConfirmRisky/threshold/confirm_unknown + security_analyzer 配置 + conversation id + 规则注入）/ enabled=false 跳过 / 配置失败报错
- **主接缝 2** = e2e-mcp.test.ts 扩展：e2e_spawn 集成（spawn 后调用 configureShellGuardrail——mock client 验证）
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 约束层 | 工具面白名单 / **壳 permission** | **壳 permission** | built-in 工具不在 MCP 面，白名单管不到；查证壳 confirmation_policy + security_analyzer 覆盖所有工具 |
| 2 | 配置方式 | fork SDK / **REST API** | **REST API** | 查证 agent-server 暴露 POST 端点（不 fork）；消费层直接调 |
| 3 | 集成点 | 单独 CLI / **e2e_spawn 自动** | **e2e_spawn 自动** | 大脑会话创建即约束，无人工步骤；对用户透明 |
| 4 | 审批者 | 主 agent / 壳 confirmation 链 | 壳 confirmation 链 | 用户明确|主 agent / 壳 confirmation 链 | 壳 confirmation 链 | 用户明确|主 agent / 壳 confirmation 链 | 壳 confirmation 链 | 用户明确"我不希望主 agent 审批 你只负责观察"；延续 11 决策 |
| 5 | analyzer 本体 | 壳内置 ToolShield / **壳已注册 PatternSecurityAnalyzer** / 自研 guardrail 适配 | **壳已注册 PatternSecurityAnalyzer** | 布局保护是确定性规则（窗口操作类签名），Pattern 无需 LLM 凭据立即生效；自研 GuardrailAnalyzer 壳未注册，不 fork SDK 前不可下发 |

## 接口定义

```typescript
// src/openhands-client/shell-guardrail.ts
export interface ShellGuardrailOptions {
  /** 布局保护规则（safety_experiences 注入） */
  safetyExperiences?: string;
  /** 确认阈值（默认 HIGH） */
  threshold?: "LOW" | "MEDIUM" | "HIGH";
  /** UNKNOWN 是否需确认（默认 true——保守） */
  confirmUnknown?: boolean;
}

export interface ShellGuardrailConfig {
  confirmationPolicy: { kind: "ConfirmRisky"; threshold: string; confirm_unknown: boolean };
  securityAnalyzer: { kind: string; high_patterns?: Array<[string, string, string]> } | null;
}

/** 构造壳侧配置（对齐壳 models.py：ConfirmationPolicyBase + SecurityAnalyzerBase 格式） */
export function buildShellGuardrailConfig(opts: ShellGuardrailOptions): ShellGuardrailConfig;

/** 经 REST 配置会话约束（POST /api/conversations/{id}/confirmation_policy + /security_analyzer） */
export async function configureShellGuardrail(
  client: { post: (path: string, body: unknown) => Promise<unknown> },
  conversationId: string,
  opts?: ShellGuardrailOptions,
): Promise<{ configured: boolean; policy: string }>;
```

```bash
# 环境变量
SHELL_GUARDRAIL_ENABLED   # 默认 true；false 跳过配置（built-in 不受限）
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] shell-guardrail.test.ts 全绿：configureShellGuardrail mock fetch（POST 请求体正确：ConfirmRisky 配置 + conversation id + 规则注入）/ enabled=false 跳过 / 配置失败报错
- [ ] e2e-mcp.test.ts 扩展全绿：e2e_spawn 集成（spawn 后调用 configureShellGuardrail）
- [ ] 审批者 = 壳 confirmation 链（Pattern 判定，非主 agent）——代码证据
- [ ] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/openhands-client/shell-guardrail.ts` 零命中
- [ ] REST 端点对齐：POST /confirmation_policy + /security_analyzer（对齐壳 conversation_router.py:426/443）

## 待办/开放问题

- ~~壳 security_analyzer 请求体格式~~ ✅ 已确认（PatternSecurityAnalyzer，kind 判别 + high_patterns tuple，实测下发成功）
- **ACP hook（当前形态的约束通道）**：改壳 `request_permission` 回调（acp_agent.py:1410 auto-approve → 我们的 guardrail 判定/转发主 agent）——fork openhands-sdk 单方法，约束 kimi ACP 会话 built-in 工具。见 plans/13-acp-hook
- ~~shell-guardrail 约束 ACP built-in~~ ✅ 归档：ACP 形态不消费（🔴-1），代码移 archive，文档保留双形态结论（对壳 sdk 类型会话有效）
- ~~guardrail LLM 真实接入（env GUARDRAIL_MODEL）~~ ✅ 归档（2026-08-10，用户拍板待办冻结；shell-guardrail 保持确定性配置注入，spec 保留 guardrail 设计结论）

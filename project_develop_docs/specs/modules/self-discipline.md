# Spec: self-discipline 布局保护审批（guardrail LLM 审大脑动作，主 agent 只观测）

> **⚠️ 已归档（2026-08-12，plan 36）**：本文档描述机制的实现（guardrail.ts / approval.ts）已移 `project_develop_docs/archive/2026-08-12-dead-code/`（零生产消费方死代码）。本文档保留作**设计参考**（接线目标 = acp-hook 注入落地，见 openhands-client/agent.md 底座状态）——非运行事实。

> 创建日期: 2026-08-09 23:59
> 场景: 用户拍板"就这个方向了 开始"（2026-08-09）——三分屏布局会被执行者（大脑/小脑）的屏幕操作破坏，需要"self-discipline"约束：permission 拦大脑行为 + **外部 guardrail LLM 审批**（非主 agent——主 agent 只观测，e2e-supervision skill 纪律）。基于 openhands-sdk 的 ToolShieldLLMSecurityAnalyzer 模式（actor 与 judge 分离，独立 LLM 审动作序列）。

## 业务场景

端到端 goal 闭环中，主 agent 摆好三分屏布局（终端 + 观测网页 + VS Code），大脑执行时调用 screen 窗口操作工具（screen_window_move / screen_layout_windows / 点击）可能破坏布局。**约束目标**：大脑"开车不疲劳驾驶"级别的 self-discipline——**提醒 + 轻度拦截**（越界动作需审批），决策权在 guardrail LLM（非主 agent）。

**机制来源**：openhands-sdk `ToolShieldLLMSecurityAnalyzer`（security/toolshield_llm_analyzer.py）——独立 guardrail LLM 审执行者每个动作（含动作历史上下文），输出 `RISK: LOW/MEDIUM/HIGH`；`ConfirmRisky` 策略按阈值决定是否需确认。**actor 与 judge 分离**（actor LLM 不标注自己风险，独立 LLM 审序列防多步攻击）。

## 功能范围

### 什么要做

- **`src/openhands-client/guardrail.ts`** — guardrail 审批器（移植 ToolShield 模式，适配本项目）：
  - `GuardrailAnalyzer`（类）— 独立 LLM 审动作（结构化渲染 `<tool>`/`<summary>`/`<arguments>` + 历史窗口）→ `RISK: LOW/MEDIUM/HIGH`
  - `parseRisk`（纯函数）— 解析 guardrail 输出（防注入：剥离 untrusted 标签内 RISK 标签，多标签歧义 → UNKNOWN）
  - `safety_experiences`（可注入规则字符串）— **自定义布局保护规则**（"不移动主 agent 布局窗口/不点击观测面板区域"等）
- **接入 `src/openhands-client/approval.ts`** — ApprovalPolicy.decide 增加 guardrail 判定：
  - guardrail RISK=LOW → approve_always（放行）
  - RISK=MEDIUM/HIGH → escalate（升级审批——guardrail LLM 决策）
  - RISK=UNKNOWN → escalate（保守）
- **审批者 = guardrail LLM（独立）**，**非主 agent**——主 agent 只观测（e2e_observe），不审批
- **测试**：parseRisk 纯函数单测（防注入/多标签歧义/UNKNOWN）+ GuardrailAnalyzer mock LLM 注入 + ApprovalPolicy 接入测试
- **CLI/配置**：guardrail 规则可配置（env 或 check.config 声明布局保护规则）

### 什么不做（Out of Scope）

- **改 openhands-sdk**（ToolShield 是参考模式，本项目自研 guardrail 适配层，不 fork 外部 SDK）
- **主 agent 审批**（用户明确不要——主 agent 只观测）
- **judge_goal**（goal 完成度裁判，与行为审批无关——已有官方机制）
- **拦截全部屏幕操作**（只拦"破坏布局"类——LOW 放行，不干扰正常执行）
- **三分屏布局本身**（布局脚本 win32-place.py 已存在，不属本模块）

## 约束

- **依赖方向**：src/openhands-client/guardrail.ts 不 import 业务模块（纯审批逻辑 + LLM 调用）
- **guardrail LLM**：独立小模型（比 actor 便宜——"只有分类动作风险的能力即可"，ToolShield 注释），env 注入（`GUARDRAIL_MODEL`）
- **审批决策权**：guardrail LLM（非主 agent、非 actor 自身）——actor 无 incentive 标自己风险
- **防注入**：动作内容不可信（工具名/参数来自 MCP server/actor），parseRisk 剥离 untagged 内容，不采信动作内 "RISK:" 文本
- **错误码**：`ERR_GUARDRAIL_*`（UNKNOWN 保守 escalate，不静默放行）
- **no-user-path**：guardrail 规则/env 无盘符硬编码

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 审批者 | **guardrail LLM（独立）**，非主 agent | 用户明确"我不希望主 agent 审批 你只负责观察"；ToolShield 模式 actor 与 judge 分离 | §功能范围 |
| 机制来源 | 移植 ToolShieldLLMSecurityAnalyzer 模式（自研适配层） | 用户"原项目我记得 openhand-sdk 有 judge 模块 文本审批执行者操作行为"——实际是 ToolShield（security/），非 judge_goal | §业务场景 |
| 拦截策略 | LOW 放行 / MEDIUM+HIGH escalate / UNKNOWN escalate（保守） | ConfirmRisky 模式（threshold=HIGH，confirm_unknown=True）；"决策权在大脑"但越界需审批。**裁决顺序：白名单 → escalateReasons（显式理由优先）→ riskProvider（guardrail 判定）→ reject**；riskProvider 抛错 → decide 透传由消费方兜底（不静默放行） | §功能范围 |
| 自定义规则 | safety_experiences 注入布局保护规则 | ToolShield 的 experiences 字段"accepts any string，callers can plug in their own source" | §功能范围 |
| 改外部 SDK | **不改**（自研 guardrail 适配层） | 用户此前纠结"acp 不支持 hook"；ToolShield 是参考模式，本项目自研不 fork | §Out of Scope |

## 测试接缝（Seam）

- **主接缝 1** = `src/openhands-client/guardrail.test.ts`（纯函数）：parseRisk（剥离注入/多标签歧义→UNKNOWN/单标签→风险）/ GuardrailAnalyzer mock LLM 注入（RISK 判定）
- **主接缝 2** = `approval.test.ts` 扩展：ApprovalPolicy.decide 接入 guardrail（LOW→approve_always / HIGH→escalate / UNKNOWN→escalate）
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 审批者 | 主 agent / **guardrail LLM** / actor 自评 | **guardrail LLM** | 用户明确不主 agent；ToolShield 分离 actor/judge（actor 无 incentive 标自己） |
| 2 | 机制 | fork openhands-sdk ToolShield / **自研适配层** | **自研适配层** | 不 fork 外部 SDK；ToolShield 模式（独立 LLM + RISK 解析 + 防注入）可自研 |
| 3 | 拦截阈值 | 全拦 / **LOW 放行 + MEDIUM/HIGH escalate** | **LOW 放行** | "决策权在大脑"——正常动作不干扰，只拦越界 |
| 4 | 规则来源 | 硬编码 / **safety_experiences 可注入** | **可注入** | ToolShield experiences 字段模式；布局规则可配置演进 |
| 5 | 接入点 | agent.py（外部）/ **ApprovalPolicy.decide** | **ApprovalPolicy.decide** | 本项目已有审批决策器（白名单/escalate/reject），guardrail 作为 escalate 判断来源 |

## 接口定义

```typescript
// src/openhands-client/guardrail.ts
export type GuardrailRisk = "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";

export interface GuardrailOptions {
  /** guardrail LLM 调用器（测试注入 mock；未配置 = 无 guardrail → UNKNOWN 保守 escalate。
   *  真实接入由消费方用 env `GUARDRAIL_MODEL` 构造后注入，本文件不读 env 不 import LLM 客户端） */
  llm?: (prompt: string) => Promise<string>;
  /** 布局保护规则（safety_experiences 注入，如"不移动主 agent 布局窗口/不点击观测面板区域"） */
  safetyExperiences?: string;
  /** 动作历史窗口（默认 20——guardrail 审动作序列防多步攻击） */
  historyWindow?: number;
}

export class GuardrailAnalyzer {
  constructor(opts: GuardrailOptions);
  /** 审一个动作（含历史窗口上下文）→ RISK 判定 */
  async analyze(action: { tool: string; summary?: string; arguments?: string }): Promise<GuardrailRisk>;
  resetHistory(): void;  // 会话边界清历史
}

/** 解析 guardrail 输出（纯函数，可单测）——剥离 untrusted 标签内 RISK，多标签歧义 → UNKNOWN */
export function parseRisk(text: string): GuardrailRisk;

// src/openhands-client/approval.ts 扩展
// ApprovalPolicy.decide 增加 guardrail 判定：
//   guardrail RISK=LOW → approve_always；MEDIUM/HIGH/UNKNOWN → escalate（guardrail LLM 决策）
```

```bash
# 环境变量
GUARDRAIL_MODEL     # guardrail LLM 模型（独立小模型，默认 deepseek-v4-flash 级）
GUARDRAIL_RULES     # 布局保护规则文本（可选，safety_experiences 注入）
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] guardrail.test.ts 全绿：parseRisk（防注入剥离/多标签歧义→UNKNOWN/单标签）/ GuardrailAnalyzer mock LLM 注入（RISK 判定 + 历史窗口）
- [ ] approval.test.ts 扩展全绿：ApprovalPolicy.decide 接入 guardrail（LOW→approve_always / HIGH→escalate / UNKNOWN→escalate）
- [ ] 审批者 = guardrail LLM（非主 agent、非 actor 自评）——代码证据
- [ ] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/openhands-client/guardrail.ts` 零命中
- [ ] 主 agent 审批未接入（无主 agent 审批代码路径）

## 待办/开放问题

- ~~guardrail LLM 实际接入（env GUARDRAIL_MODEL + 真实 LLM 调用）~~ ✅ 归档（2026-08-10，用户拍板待办冻结；保持 mock 注入可测，spec 保留 guardrail 设计结论）
- guardrail 规则（布局保护 safety_experiences）初始内容——端到端场景设计时定
- ACP request_permission 是否被 kimi acp server 触发（大脑工具调用 → 审批请求）——端到端实测验证

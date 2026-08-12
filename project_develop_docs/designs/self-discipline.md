# self-discipline 设计（guardrail LLM 布局保护审批）

> **⚠️ 已归档（2026-08-12，plan 36）**：本文档描述机制的实现（guardrail.ts / approval.ts）已移 `project_develop_docs/archive/2026-08-12-dead-code/`。本文档保留作**设计参考**（接线目标 = acp-hook 注入落地）——非运行事实。

> 创建日期: 2026-08-09 23:59
> 场景: 用户拍板 ToolShield 模式（2026-08-09）——guardrail LLM 审大脑动作（独立裁判，非主 agent），越界动作 escalate 审批，主 agent 只观测。参考 openhands-sdk `ToolShieldLLMSecurityAnalyzer`（actor/judge 分离 + RISK 解析 + 防注入）。
> 关联 spec: `project_develop_docs/specs/modules/self-discipline.md`

## 目标终态

`src/openhands-client/guardrail.ts` 是布局保护审批器：**独立 guardrail LLM** 审执行者（大脑/小脑）的屏幕操作动作（含历史窗口上下文），输出 RISK 判定；`ApprovalPolicy.decide` 接入——LOW 放行、MEDIUM/HIGH/UNKNOWN escalate（guardrail LLM 决策）。**主 agent 不审批，只观测**（e2e_observe）。

## 架构

```mermaid
graph TD
    ACT[执行者 大脑/小脑] -->|调用 screen 窗口工具| ACP[ACP request_permission]
    ACP -->|工具动作 结构化渲染| GA[GuardrailAnalyzer guardrail.ts]
    GA -->|独立 LLM 审动作+历史| LLM[guardrail LLM 小模型]
    LLM -->|RISK LOW/MEDIUM/HIGH| GA
    GA -->|parseRisk 防注入解析| RISK[RISK 判定]
    RISK -->|LOW| AP[ApprovalPolicy.decide → approve_always]
    RISK -->|MEDIUM/HIGH/UNKNOWN| ES[escalate → guardrail LLM 决策]
    MA[主 agent] -->|只 e2e_observe 观测| OB[不审批]
```

## 关键机制（移植 ToolShield 模式）

1. **actor/judge 分离**：执行者（actor）不标注自己动作风险（无 incentive 标自己）；独立 guardrail LLM 审动作序列（防多步攻击：单步良性组合有害）
2. **结构化渲染 + 历史窗口**：动作渲染 `<tool>`/`<summary>`/`<arguments>` + 最近 N 条动作（默认 20）作为 guardrail 上下文
3. **防注入解析（parseRisk）**：动作内容不可信（工具名来自 MCP server，参数来自 actor）——剥离 untrusted 标签内 "RISK:" 文本（防伪造标签劫持裁决）；多标签歧义 → UNKNOWN（保守）
4. **审批决策（ConfirmRisky 模式）**：LOW 放行；MEDIUM/HIGH/UNKNOWN escalate（threshold=HIGH，confirm_unknown=True）
5. **safety_experiences 可注入**：布局保护规则（"不移动主 agent 布局窗口/不点击观测面板区域"）注入 guardrail system prompt

## 审批流（谁审谁）

```
执行者调 screen_window_move（可能破坏布局）
  → ACP request_permission → GuardrailAnalyzer.analyze(action + history)
  → guardrail LLM: RISK: MEDIUM（布局相关窗口操作）
  → ApprovalPolicy.decide: escalate → guardrail LLM 决策
  → 越界动作被拦/需审批；正常动作 LOW 放行（决策权在 guardrail，非主 agent）
```

## 边界与依赖

- **src/openhands-client/guardrail.ts**：不 import 业务模块（纯审批逻辑 + LLM 调用）
- **→ guardrail LLM**：env `GUARDRAIL_MODEL`（独立小模型）；测试 mock 注入
- **→ ApprovalPolicy**：decide 接入（guardrail 作为 escalate 判断来源）
- **不 fork openhands-sdk**：ToolShield 是参考模式，本项目自研适配层
- **主 agent 审批未接入**（用户明确不要）

## 类型定义（先于实现）

```typescript
// src/openhands-client/guardrail.ts
export type GuardrailRisk = "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";
export interface GuardrailOptions {
  llm?: (prompt: string) => Promise<string>;   // 测试注入 mock；默认 GUARDRAIL_MODEL
  safetyExperiences?: string;                   // 布局保护规则注入
  historyWindow?: number;                       // 默认 20
}
export class GuardrailAnalyzer {
  constructor(opts: GuardrailOptions);
  async analyze(action: { tool: string; summary?: string; arguments?: string }): Promise<GuardrailRisk>;
  resetHistory(): void;
}
export function parseRisk(text: string): GuardrailRisk;  // 纯函数防注入
```

## 验证策略

| 接缝 | 方式 | 依赖 |
|------|------|------|
| 单元测试 | guardrail.test.ts（parseRisk 防注入/多标签歧义/单标签 + GuardrailAnalyzer mock LLM）+ approval.test.ts 扩展（decide 接入） | 无 |
| 全量 | npm run verify | — |

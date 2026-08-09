# acp-hook 设计（ACP 审批 hook——壳 request_permission 注入 guardrail 判定）

> 创建日期: 2026-08-09 19:40
> 场景: 用户拍板"开始做acp适配的hook"（2026-08-09）——约束 kimi ACP 会话 built-in 工具。机制确认：kimi 权限门 ask → ACP request_permission → 壳回调（决策端，auto-approve）——hook 注入点 = 壳回调，monkey-patch 替换为 guardrail 判定（布局保护命中 → reject）。
> 关联 spec: `project_develop_docs/specs/modules/acp-hook.md`

## 目标终态

`src/openhands-client/acp-hook.ts` 定义 guardrail 判定 + patch 逻辑：agent-server 启动时 monkey-patch `ACPAgent.request_permission`（auto-approve → 布局保护规则判定），**kimi ACP 会话 built-in 工具执行前**被程序化约束（布局操作 → reject，正常 → 放行）。不改 openhands-sdk 源码文件。

## 架构

```mermaid
graph TD
    B[大脑 kimi acp 子进程] -->|调 built-in bash| K[kimi 权限门 manual]
    K -->|fallback-ask| ACP[ACP request_permission]
    ACP -->|审批请求 含 tool_call| HOOK[壳 ACPAgent.request_permission 回调<br/>monkey-patch 注入]
    HOOK -->|guardrail 判定| GD[guardrailDecision 布局保护规则]
    GD -->|命中布局模式| REJ[reject 拒绝执行]
    GD -->|正常工具| AP[approve 放行]
    HOOK -->|patch 注入点| START[agent-server 启动 __main__/api.py]
```

## 关键机制

1. **hook 注入点 = 壳回调**：kimi ask → ACP request_permission → 壳 ACPAgent.request_permission（acp_agent.py:1410，当前 auto-approve）——每次工具执行前的决策端
2. **monkey-patch**：Python 运行时替换 `ACPAgent.request_permission`（不改源码文件）——启动时 patch（`__main__.py` 或 api.py create_app 前），幂等
3. **guardrail 判定（确定性规则）**：tool_call 含布局保护模式（screen_window_move / SetWindowPos / 观测面板）→ reject；否则放行——程序化强制，非 LLM/主 agent
4. **可开关**：env `ACP_HOOK_ENABLED`（默认 true；false 恢复 auto-approve）
5. **kimi 侧机制不动**：manual 触发 fallback-ask 已验证（研究报告 2026-08-09-1923）

## hook 流（约束 built-in）

```
大脑调 bash（布局操作，如 screen_window_move）
  → kimi 权限门 manual → fallback-ask → ACP request_permission
  → 壳回调（hook）→ guardrailDecision(tool_call)
  → 命中布局保护 → reject → bash 不执行
  → 正常工具 → approve → 放行
```

## 边界与依赖

- **src/openhands-client/acp-hook.ts**：零业务依赖（纯判定 + patch 代码描述）
- **→ 壳 ACPAgent**：monkey-patch 运行时覆盖（不改源码）
- **→ guardrail 规则**：布局保护模式（复用归档 DEFAULT_LAYOUT_GUARD_PATTERNS）
- **不 fork openhands-sdk 源码**（monkey-patch 运行时覆盖）
- **主 agent 不参与**（hook = 程序化规则判定）

## 类型定义（先于实现）

```typescript
// src/openhands-client/acp-hook.ts
export interface AcpHookOptions {
  layoutPatterns?: Array<[string, string, string]>;
  enabled?: boolean;
}
export function guardrailDecision(
  toolCall: { tool: string; args?: string },
  layoutPatterns: Array<[string, string, string]>,
): string | null;
export function acpHookPatchCode(opts?: AcpHookOptions): string;
```

## 验证策略

| 接缝 | 方式 | 依赖 |
|------|------|------|
| 单元测试 | acp-hook.test.ts（guardrailDecision 纯函数 + patch 逻辑 mock） | 无 |
| 端到端 | ACP 会话 manual → 大脑调 bash（布局命中）→ reject | 壳 + kimi（外部） |
| 全量 | npm run verify | — |

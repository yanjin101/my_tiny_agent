# Spec: approval-gate（壳侧审批门控——openhands-client 消费层定义审批决策）

> 创建日期: 2026-08-09 19:40
> 改名记录: 曾用名 `acp-hook`，2026-08-12 改名 approval-gate（术语表登记）
> 场景: 用户拍板"开始做acp适配的hook"（2026-08-09）——约束 kimi ACP 会话的 built-in 工具（bash/read）。机制调研确认：kimi 权限门（manual → fallback-ask）触发 ask → ACP request_permission → **壳 `_OpenHandsACPBridge.request_permission` 回调（决策端，当前 auto-approve）**。**门控注入点 = 壳回调**——把 auto-approve 换成我们的判定（布局保护命中 → reject；Bash → reject；白名单 → approve；否则放行）。
> 归属（2026-08-12 明确）：**openhands-client（src/openhands-client/approval-gate.ts）= 消费层的"审批决策"业务**（术语表：openhands-client 消费壳接口 + 状态翻译 + **审批决策**）。**ACP 协议 wire 细节由 agent-server 壳内处理（request_permission 回调在 `_OpenHandsACPBridge`，acp_agent.py:1410），不暴露到消费层**——消费层不直接调 ACP，只生成 monkey-patch 指令字符串，由编排层（service-manager 的 agent-server def 包装）注入 agent-server 进程。

## 业务场景

端到端闭环约束大脑 built-in 工具。shell-guardrail（12）已归档（ACP 形态不消费壳确认链）。正确的门控注入点 = **壳 `_OpenHandsACPBridge.request_permission` 回调**（ACP client SDK `acp/client/router.py` 把 `session/request_permission` 消息自动路由到该方法——2026-08-12 源码取证）：

```
大脑（kimi acp 子进程）调 bash
  → kimi 权限门（manual → fallback-ask）→ ask ✅（policy 链：Bash 不在 default-tool-approve → fallback-ask 无条件 ask）
  → kimi interaction-bridge 发 ACP session/request_permission
  → 壳 _OpenHandsACPBridge.request_permission 回调（acp_agent.py:1410，ACP client SDK 自动路由）
  → 当前 auto-approve（选第一个 option 放行）→ bash 执行
  → **approval-gate 改造：三态门控判定**（布局保护命中 → reject；Bash → reject；白名单 → approve；否则放行）
```

**门控语义**：每次工具执行前，壳回调 → 我们的逻辑判定 → approve/reject——程序化强制，非 LLM 自觉。**门控裁决在 agent-server 进程内**（monkey-patch 运行时替换回调，不经协议传递、无第三个服务参与），对 kimi 透明不可绕过。

## 功能范围

### 什么要做

- **fork openhands-sdk 的 request_permission hook**（monkey-patch，不改源码文件）：
  - `approval-gate` 模块（本项目 `src/openhands-client/approval-gate.ts`）——定义 patch 逻辑：替换 `_OpenHandsACPBridge.request_permission` 为我们的判定
  - **guardrail 判定**：tool_call 含布局保护规则命中（screen_window_move / SetWindowPos / 观测面板等）→ `reject`（拒绝）；否则 → `approve`（放行）
  - **注入方式**：monkey-patch（Python 运行时替换方法）——在 agent-server 启动时 patch（`__main__.py` 或 api.py create_app 前），**不改 openhands-sdk 源码文件**
- **patch 注入点**：agent-server 启动入口（`openhands/agent_server/__main__.py` 或 api.py:708 前）——patch `_OpenHandsACPBridge.request_permission`
- **guardrail 规则**：布局保护（复用 shell-guardrail 归档的 LAYOUT_GUARD_PATTERNS 4 条模式——窗口移动/布局/观测面板）。**范围说明**：hook 只做布局保护；高危命令拦截不在本 hook 范围（见待办）
- **可开关**：env `APPROVAL_GATE_ENABLED`（默认 true；false 恢复 auto-approve）
- **测试**：guardrailDecision 纯函数单测（布局模式命中 → reject / 正常 → null）+ approvalGatePatchCode 静态断言（生成 Python 含 monkey-patch 关键段）

### 什么不做（Out of Scope）

- **不改 openhands-sdk 源码文件**（monkey-patch 运行时覆盖，非 fork 源码编辑——fork 源码=维护外部依赖）
- **不约束壳 sdk 类型会话**（那是 shell-guardrail 的职责，已归档但文档保留——本模块只管 ACP 形态）
- **不改 kimi 权限门**（kimi 内部机制完备，manual 触发 ask 已验证）
- **主 agent 审批**（hook 判定 = guardrail 规则确定性判定，非主 agent 交互——用户要的是程序化 hook，非弹窗）

## 约束

- **依赖方向**：src/openhands-client/approval-gate.ts 不 import 业务模块（纯门控逻辑 + guardrail 规则）
- **monkey-patch**：Python 运行时替换 `ACPAgent.request_permission`——patch 幂等（重复 patch 不叠加）；**注入失败不阻断启动（记日志）；判定异常 fail-open 放行并记日志（hook bug 不误伤正常工具）**
- **guardrail 规则**：布局保护模式（复用归档的 LAYOUT_GUARD_PATTERNS 4 条——窗口移动/布局/观测面板）。**范围说明**：hook 只做布局保护；高危命令拦截（rm -rf 等壳默认模式）不在本 hook 范围（见待办）
- **错误码**：`ERR_APPROVAL_GATE_*`（patch 失败）
- **no-user-path**：无盘符硬编码

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 门控注入点 | **壳 _OpenHandsACPBridge.request_permission 回调** | 用户"审批决策权在壳"——壳回调是 ACP 审批的决策端（kimi ask → 壳决策） | §业务场景 |
| 注入方式 | **monkey-patch（运行时覆盖，不改源码）** | 不改 openhands-sdk 源码文件（避免 fork 维护）；Python 动态特性运行时替换方法 | §功能范围 |
| guardrail 判定 | 布局保护规则命中 → reject；否则 approve | 复用归档的布局保护模式（窗口移动/布局/观测面板）；hook = 程序化规则判定，非 LLM | §功能范围 |
| 决策者 | **guardrail 规则（确定性）**，非主 agent | 用户要程序化 hook（非弹窗审批）——布局保护是确定性规则，无需 LLM/主 agent | §功能范围 |

## 测试接缝（Seam）

- **主接缝 1** = `src/openhands-client/approval-gate.test.ts`：guardrailDecision 纯函数（布局模式命中 → reject / 正常工具 → null / 边界）+ approvalGatePatchCode 静态断言（生成的 Python 含 monkey-patch 关键段——ACPAgent 导入/幂等标记/DeniedOutcome(cancelled) reject/APPROVAL_GATE_ENABLED 开关/无盘符）
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 注入点 | 壳 confirmation_policy（已归档无效）/ **壳 request_permission 回调** | **壳回调** | kimi ask → ACP request_permission → 壳回调是唯一决策端（实测确认） |
| 2 | 注入方式 | fork 源码改 / **monkey-patch** | **monkey-patch** | 不改 openhands-sdk 文件（避免 fork 维护）；Python 运行时替换 |
| 3 | 判定逻辑 | guardrail LLM / **确定性规则** | **确定性规则** | 布局保护是确定性模式（窗口操作签名），无需 LLM；门控语义 = 程序化强制 |
| 4 | 决策者 | 主 agent / **guardrail 规则** | **guardrail 规则** | 用户要程序化 hook 非弹窗；布局规则可确定性判定 |

## 接口定义

```typescript
// src/openhands-client/approval-gate.ts
export interface ApprovalGateOptions {
  /** 布局保护规则（复用归档 LAYOUT_GUARD_PATTERNS 模式） */
  layoutPatterns?: Array<[string, string, string]>;
  /** 开关（默认 true；false 恢复 auto-approve） */
  enabled?: boolean;
}

/** guardrail 判定（纯函数）：tool_call 是否命中布局保护规则 → reject 理由 / null 放行 */
export function guardrailDecision(
  toolCall: { tool: string; args?: string },
  layoutPatterns: Array<[string, string, string]>,
): string | null;

/** patch 描述（给 agent-server 启动注入用——返回 patch 代码/指令） */
export function approvalGatePatchCode(opts?: ApprovalGateOptions): string;
```

```python
# agent-server 启动注入（monkey-patch，不改源码）
# 在 __main__.py 或 api.py create_app 前：
#   from openhands.sdk.agent.acp_agent import _OpenHandsACPBridge
#   _orig = _OpenHandsACPBridge.request_permission
#   async def _hooked(self, options, session_id, tool_call, **kw):
#       decision = guardrail_decision(tool_call)   # 布局保护命中 → reject
#       if decision: return reject_response(decision)
#       return await _orig(self, options, session_id, tool_call, **kw)
#   _OpenHandsACPBridge.request_permission = _hooked
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] approval-gate.test.ts 全绿：guardrailDecision（布局模式命中 → reject 理由 / 正常工具 → null 放行 / 边界）/ patch 逻辑（mock ACPAgent 验证方法替换 + 幂等）
- [ ] 决策者 = guardrail 规则（确定性，非主 agent、非 LLM）——代码证据
- [ ] 无硬编码路径：`grep -rn "[A-Za-z]:[\\/]" src/openhands-client/approval-gate.ts` 零命中
- [ ] 不改 openhands-sdk 源码文件（monkey-patch 运行时覆盖）

## 待办/开放问题

- monkey-patch 实际注入（agent-server 启动入口 patch）——端到端验证：ACP 会话 manual → 大脑调 bash（布局命中）→ 被 reject
- 布局保护规则初始内容（复用归档模式）——端到端场景设计时定
- ~~guardrail LLM 真实接入（env GUARDRAIL_MODEL）~~ ✅ 归档（2026-08-10，用户拍板待办冻结；hook 保持确定性规则，spec 保留 guardrail 设计结论）

## 落地登记（2026-08-13 plan 38：沙箱门控——Bash 从无条件 reject → workspace 内文件读写放行）

> 背景：大脑自治闭环需要读写自己的文件（复盘迭代：workflow/坑记录/审计）。当前 Bash 无条件 reject（plan 35）——大脑无法脚本操作文件。用户拍板：**只运行对自身 workspace 内文件读写的 bash，其他 bash 全 reject**（沙箱门控——底座功能）。

**沙箱判定规则（用户拍板 + 讨论定稿）**：

```
decideBashSandbox(command, workspaceRoot):
  ① 拆分：&& / ; / | 分隔子命令，逐段检查（组合命令全检）
  ② 每段判定：
     a. 命令名 ∈ 文件操作白名单（echo/printf/cat/tee/touch/mkdir/mv/cp/rm/ls/head/tail/wc/grep/sed/find/chmod 等文件类）
     b. 提取路径 token（重定向 > >> < 后 + 命令参数中的路径）
     c. resolve → 必须在 workspace 前缀内（项目根 + .mypi + goal_memory）
  ③ 全部满足 → approve（沙箱内文件读写）
     任一不满足 / 无法解析 → reject（fail-closed 安全优先——沙箱是安全底座，漏判代价 > 误拦）
```

**判定边界**：
- 通配符（`*.md`）：基座目录在 workspace 内 → 允许；否则 reject
- 变量路径（`$HOME`/`$VAR`）：无法 resolve → fail-closed reject（大脑改绝对路径）
- 非文件操作（python -c / npm install / 网络）：不在白名单 → reject
- **kimi bash 前提**（源码取证）：命令执行 = `cd <cwd> && <command>`（cwd = 会话 working_dir = workspace）——相对路径默认在沙箱内

**落点**：approval-gate.ts（TS `decideApprovalGate` Bash 分支 + Python patch `_decide` 双端同步）；`workspaceRoot` = env 注入（`OH_PROJECT_ROOT` / wrapper 配置）；`decideBashSandbox` 纯函数 + 测试。

**设计原则**：确定性工程（文件操作白名单 + 路径检查 = 程序化强制，不靠 LLM 自觉）；fail-closed（无法解析 reject——安全底座）。

---

## ⚠️ 方向重定向（2026-08-13，沙箱机制废弃）

> **用户拍板："不搞这种沙箱机制了 太重了 通过限制工具面来实现功能 封装读写文件的工具面cli给大脑 只能通过这个cli读写所在workspace的文件"**

**废弃原因（集成验证实测）**：ACP 审批时点 `request_permission` 收到的 tool_call 只有 `title='Bash'`、`raw_input` 为空（kimi 先问权限后提交命令）——**沙箱路径判定需要命令内容（`echo ... > path`），审批时点拿不到** → `_bash_command` 提取到空 → 全 reject。沙箱判定在 ACP 审批时点机制上不可行。

**替代方案（plan 40，已实现）**：Bash 保持无条件 reject（plan 35 原状）；大脑文件读写改由 **cu_save_\* 复盘三命令**（独立 stdio MCP `brain-save-mcp.ts`：cu_save_workflow/cu_save_pitfall/cu_save_audit，命令内写死路径零逃逸）承接——工具面限制替代沙箱判定。原计划名的通用 cu_file_\* 系列（读/写/列/追加）**未实现**，2026-08-13 拍板改为"命令内写死路径"的 cu_save_\*。

**保留的修复（集成验证发现的门控代码真 bug，与沙箱无关）**：
1. `_tool_name_from_title` running: 前缀 → bash（kimi Bash title 首词是命令本身非 bash）
2. `_approve_response` SelectedOutcome → AllowedOutcome(option_id)（acp.schema 无 SelectedOutcome，缺 option_id ValidationError）
3. `_tool_name_from_title` mcp__ 前缀 → 取末节 tool 名（白名单前缀匹配 tool 节）

**代码现状**：`decideBashSandbox` 纯函数保留（含测试）但不被 `_decide` 调用（Bash 分支改回无条件 reject）——留作参考实现。


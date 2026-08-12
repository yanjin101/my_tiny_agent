// =============================================================================
// approval-gate.ts — 壳侧审批门控（openhands-client 消费层：审批决策业务定义）
// 归属：openhands-client（`src/openhands-client/`）= agent 消费层（术语表：消费壳
//   接口 + 状态翻译 + **审批决策**）——本模块定义"审批决策"（Bash/白名单/布局保护
//   三态门控判定 + 生成给 agent-server 的 monkey-patch 指令字符串）。**ACP 协议
//   wire 细节由 agent-server 壳内处理（request_permission 回调在 _OpenHandsACPBridge），
//   不暴露到消费层**——消费层不直接调 ACP，只生成 patch 指令交给编排层注入。
// 机制：每次工具执行前**程序化判定**（非主 agent/LLM 自觉）——大脑/小脑（kimi
//   acp 子进程）调工具 → kimi 权限门（manual → fallback-ask）→ ACP
//   request_permission → **壳 _OpenHandsACPBridge.request_permission 回调（决策端，
//   当前 auto-approve）**。本模块定义门控判定（约束 3 Bash 门控，plan 35）：
//     - 布局保护命中（LAYOUT_GUARD_PATTERNS）→ reject（拒绝执行）
//     - Bash 工具 → reject（物理禁 bash——走捷径行为根除，三分屏操作面走 screen_* 点图标）
//     - 白名单工具（screen_* MCP 等）→ approve（程序化秒批，不卡审批）
//     - 其他 → 调原方法放行
// 本模块是**纯定义**（判定函数 + monkey-patch 指令字符串），不改 openhands-sdk
//   源码、不注入运行时——注入由 service-manager 的 agent-server def 包装落地
//   （生成 wrapper + patch 文件，plan 35）。参考源 = MYPI_REF
//   （壳 _OpenHandsACPBridge.request_permission，acp_agent.py）。
// 曾用名：acp-hook（2026-08-12 改名，术语表登记）。
// 依赖方向：零业务模块依赖（纯函数 + 字符串生成）；无盘符硬编码。
// =============================================================================

/** 审批门控选项（对齐 spec 接口定义） */
export interface ApprovalGateOptions {
  /** 布局保护规则（[regex, desc, id]——复用归档 LAYOUT_GUARD_PATTERNS 模式） */
  layoutPatterns?: Array<[string, string, string]>;
  /** Bash 工具名（默认 ["bash"]——kimi 内置 Bash 工具；tool 名恒小写） */
  bashToolNames?: string[];
  /** 白名单工具名前缀（默认 ["screen_"]——小脑 screen_* MCP 工具，程序化秒批不卡审批） */
  allowPrefixes?: string[];
  /** 开关（默认 true；false = 生成的 patch 为 no-op，恢复壳原生 auto-approve） */
  enabled?: boolean;
}

/** Bash 工具名（kimi 内置 Bash 工具；门控目标——Bash → reject，无脚本捷径） */
export const BASH_TOOL_NAMES = ["bash"] as const;

/** 白名单工具名前缀（默认 screen_*——小脑正常屏幕操作工具，程序化秒批；
 *  注意：screen_window_move/screen_layout_windows 等布局破坏工具**优先被布局保护
 *  reject**（三分屏是主 agent 摆好的，不许动）——布局保护 > 白名单。 */
export const APPROVAL_GATE_ALLOW_PREFIXES = ["screen_"] as const;

/** 门控决策（三态）：reject（拒绝，kimi 不执行）/ approve（白名单秒批）/
 *  pass（未命中任何规则——调原方法放行，壳原生 auto-approve） */
export type ApprovalGateDecision =
  | { action: "reject"; reason: string }
  | { action: "approve" }
  | { action: "pass" };

/** decideApprovalGate 选项（默认 = 全局常量；测试注入自定义） */
export interface DecideApprovalGateOptions {
  layoutPatterns?: Array<[string, string, string]>;
  bashToolNames?: string[];
  allowPrefixes?: string[];
}

/** 布局保护模式（复用归档 LAYOUT_GUARD_PATTERNS——窗口移动/布局/观测面板）。
 *  匹配语义：tool 名 + 参数文本上的有界正则（\b 锚定），避免 `.*X.*` 过度宽松误拦。 */
export const LAYOUT_GUARD_PATTERNS: Array<[string, string, string]> = [
  [String.raw`\bscreen_window_move\b`, "移动窗口（布局破坏）", "layout-move"],
  [String.raw`\bscreen_layout_windows\b`, "重新布局窗口（布局破坏）", "layout-arrange"],
  [String.raw`\b(?:SetWindowPos|MoveWindow)\b`, "窗口移动 API（布局破坏）", "layout-win32"],
  [String.raw`\bbrain-dashboard\b`, "观测面板操作（干扰观测）", "layout-observe"],
];

/**
 * guardrail 判定（纯函数）：tool_call 是否命中布局保护规则。
 * - tool 名 + args 拼接后逐一匹配 layoutPatterns 正则（new RegExp(re)），
 *   命中返回 `${desc}（${id}）`（reject 理由）；未命中返回 null（放行）。
 * - 正则编译失败跳过（不抛——坏规则不阻断其他规则判定，也不误拦正常工具）。
 * - 大小写敏感（对齐归档模式：SetWindowPos/MoveWindow 是精确 API 名，tool 名恒小写）。
 */
export function guardrailDecision(
  toolCall: { tool: string; args?: string },
  layoutPatterns: Array<[string, string, string]> = LAYOUT_GUARD_PATTERNS,
): string | null {
  const text = toolCall.args ? `${toolCall.tool} ${toolCall.args}` : toolCall.tool;
  for (const [re, desc, id] of layoutPatterns) {
    let regex: RegExp;
    try {
      regex = new RegExp(re);
    } catch {
      continue; // 正则编译失败跳过（不抛）
    }
    if (regex.test(text)) {
      return `${desc}（${id}）`;
    }
  }
  return null;
}

/**
 * 门控决策（三态，约束 3 Bash 门控——plan 35）。判定顺序（优先级从高到低）：
 *   1. 布局保护命中（guardrailDecision）→ reject（最严格——三分屏是主 agent 摆好的，不许动）
 *   2. Bash 工具名匹配 → reject（物理禁 bash——无脚本捷径，三分屏操作面走 screen_* 点图标）
 *   3. 白名单前缀匹配 → approve（程序化秒批，不卡正常 screen_* 操作审批）
 *   4. 其他 → pass（调原方法放行，壳原生 auto-approve）
 * - tool 名大小写不敏感（kimi tool 名恒小写，防御性 toLowerCase——对齐 guardrailDecision
 *   的精确匹配语义：布局模式本身大小写敏感，tool 名层不敏感）。
 * - 布局保护 > 白名单：screen_window_move 虽属 screen_*，仍被布局保护 reject。
 */
export function decideApprovalGate(
  toolCall: { tool: string; args?: string },
  opts: DecideApprovalGateOptions = {},
): ApprovalGateDecision {
  // 1 布局保护（默认 LAYOUT_GUARD_PATTERNS）
  const reason = guardrailDecision(toolCall, opts.layoutPatterns);
  if (reason !== null) return { action: "reject", reason };
  // 2 Bash → reject
  const name = (toolCall.tool ?? "").trim().toLowerCase();
  const bashNames = opts.bashToolNames ?? [...BASH_TOOL_NAMES];
  if (bashNames.includes(name)) {
    return {
      action: "reject",
      reason: `bash 工具被门控拒绝（Bash 门控——无脚本捷径，三分屏操作面走 screen_* 点图标）（bash-gate）`,
    };
  }
  // 3 白名单前缀 → approve
  const allowPrefixes = opts.allowPrefixes ?? [...APPROVAL_GATE_ALLOW_PREFIXES];
  if (allowPrefixes.some((p) => name.startsWith(p.toLowerCase()))) {
    return { action: "approve" };
  }
  // 4 其他 → pass
  return { action: "pass" };
}

// ---------------------------------------------------------------------------
// approvalGatePatchCode —— monkey-patch 指令（Python 代码字符串）
// ---------------------------------------------------------------------------

/** JS 字符串 → Python 双引号字符串字面量（转义反斜杠/引号/换行） */
function pyStr(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

/** 生成 Python 模式列表源码（[regex, desc, id] tuple 数组） */
function pyPatterns(patterns: Array<[string, string, string]>): string {
  return patterns
    .map(([re, desc, id]) => `    ("${pyStr(re)}", "${pyStr(desc)}", "${pyStr(id)}"),`)
    .join("\n");
}

/** 生成 Python 字符串列表源码（Bash 工具名 / 白名单前缀） */
function pyStrList(items: string[]): string {
  return items.map((s) => `    "${pyStr(s)}",`).join("\n");
}

/** 无盘符/无 `${` 注入风险的 Python 代码段（三态门控判定 + monkey-patch 主体） */
const _PATCH_BODY_TEMPLATE = (
  patterns: Array<[string, string, string]>,
  bashNames: string[],
  allowPrefixes: string[],
) => `import logging
import os
import re as _re

_LOG = logging.getLogger("approval_gate")

# 布局保护模式（[regex, desc, id]——与 TS 侧 guardrailDecision 同源，生成时内嵌）
_LAYOUT_GUARD_PATTERNS = [
${pyPatterns(patterns)}
]

# Bash 工具名（与 TS 侧 BASH_TOOL_NAMES 同源——Bash → reject，物理禁脚本捷径）
_BASH_TOOL_NAMES = [
${pyStrList(bashNames)}
]

# 白名单工具名前缀（与 TS 侧 APPROVAL_GATE_ALLOW_PREFIXES 同源——screen_* 程序化秒批；
# 注意布局保护 > 白名单：screen_window_move 等布局破坏工具仍被 reject）
_ALLOW_PREFIXES = [
${pyStrList(allowPrefixes)}
]

_PATCH_MARKER = "_approval_gate_patched"


def _tool_name(tool_call):
    """提取 tool 名（dict / 对象双形态；小写归一）。
    ACP ToolCallUpdate 无 name/tool 字段——工具名在 title（如 "Running: bash -c ..." 前缀——真实 Bash 调用 title 首词是 bash，勿用 "Running: echo ..." 示例误导）
    或 raw_input（command）；壳回调收到的是 ACP SDK ToolCallUpdate 对象。"""
    if tool_call is None:
        return ""
    if isinstance(tool_call, dict):
        name = str(tool_call.get("name") or tool_call.get("tool") or "").lower()
        if name:
            return name
        title = str(tool_call.get("title") or "").lower()
        if title:
            return _tool_name_from_title(title)
        raw = str(tool_call.get("raw_input") or tool_call.get("rawInput") or "").lower()
        if raw:
            return _tool_name_from_command(raw)
        return ""
    name = str(getattr(tool_call, "name", None) or getattr(tool_call, "tool", None) or "").lower()
    if name:
        return name
    title = str(getattr(tool_call, "title", None) or "").lower()
    if title:
        return _tool_name_from_title(title)
    raw = str(getattr(tool_call, "raw_input", None) or getattr(tool_call, "rawInput", None) or "").lower()
    if raw:
        return _tool_name_from_command(raw)
    return ""


def _tool_name_from_title(title):
    """title 形态 "Running: bash -c ..." ——取前缀后首词（真实 Bash 调用 title 首词 = bash）。"""
    for prefix in ("running:", "bash:", "tool:"):
        if title.startswith(prefix):
            rest = title[len(prefix):].strip()
            return rest.split()[0] if rest else ""
    # 无前缀：整个 title 首词
    return title.split()[0] if title else ""


def _tool_name_from_command(command):
    """raw_input 形态 "echo foo" / "bash -c ..." ——命令首词。"""
    return command.strip().split()[0] if command.strip() else ""


def _layout_reject(tool_call):
    """布局保护命中 → reject 理由；否则 None（镜像 TS guardrailDecision）。
    组合判定文本 = tool 名（title 提取）+ 原始输入（raw_input/arguments/args）——ACP
    ToolCallUpdate 用 title/raw_input，dict 形态兼容 name/arguments。"""
    if tool_call is None:
        return None
    name = _tool_name(tool_call)
    if isinstance(tool_call, dict):
        raw = str(tool_call.get("raw_input") or tool_call.get("rawInput") or tool_call.get("arguments") or tool_call.get("args") or "")
        title = str(tool_call.get("title") or "")
    else:
        raw = str(getattr(tool_call, "raw_input", None) or getattr(tool_call, "rawInput", None) or getattr(tool_call, "arguments", None) or getattr(tool_call, "args", None) or "")
        title = str(getattr(tool_call, "title", None) or "")
    text = f"{title} {name} {raw}" if (title or raw) else f"{name}"
    for pattern, desc, pid in _LAYOUT_GUARD_PATTERNS:
        try:
            if _re.search(pattern, text):
                return f"{desc}（{pid}）"
        except _re.error:
            # 正则编译失败跳过（不抛，对齐 TS guardrailDecision）
            continue
    return None


def _decide(tool_call):
    """三态门控判定（镜像 TS decideApprovalGate，判定顺序：布局 → Bash → 白名单 → pass）。
    返回 (action, reason)：("reject", 理由) / ("approve", None) / ("pass", None)。"""
    # 1 布局保护（最严格——三分屏是主 agent 摆好的，不许动）
    reason = _layout_reject(tool_call)
    if reason is not None:
        return ("reject", reason)
    name = _tool_name(tool_call)
    # 2 Bash → reject（物理禁 bash——无脚本捷径）
    if name in _BASH_TOOL_NAMES:
        return ("reject", "bash 工具被门控拒绝（Bash 门控——无脚本捷径，三分屏操作面走 screen_* 点图标）（bash-gate）")
    # 3 白名单前缀 → approve（程序化秒批）
    for prefix in _ALLOW_PREFIXES:
        if name.startswith(prefix.lower()):
            return ("approve", None)
    # 4 其他 → pass（调原方法，壳原生 auto-approve）
    return ("pass", None)


def _reject_response(reason):
    """构造 reject 响应（RequestPermissionResponse + outcome=DeniedOutcome(cancelled)）。
    ACP 协议 outcome 判别值 ∈ [selected, cancelled]——没有 rejected（09 审查 🔴-1
    实测确认：扁平 outcome=rejected 抛 ValidationError）。拒绝理由无法入协议字段，记日志。
    壳类型导入失败 → 协议等价 dict 兜底（嵌套 outcome）。"""
    try:
        from acp.schema import DeniedOutcome, RequestPermissionResponse
        return RequestPermissionResponse(outcome=DeniedOutcome(outcome="cancelled"))
    except Exception:
        return {"outcome": {"outcome": "cancelled"}}


def _approve_response():
    """构造 approve 响应（RequestPermissionResponse + outcome=SelectedOutcome(selected)）——
    白名单工具程序化秒批。dict 兜底同 _reject_response。"""
    try:
        from acp.schema import RequestPermissionResponse, SelectedOutcome
        return RequestPermissionResponse(outcome=SelectedOutcome(outcome="selected"))
    except Exception:
        return {"outcome": {"outcome": "selected"}}


def _apply_approval_gate():
    """monkey-patch _OpenHandsACPBridge.request_permission（幂等；失败记日志不阻断启动）。
    注意：request_permission 在 _OpenHandsACPBridge（acp_agent.py:1041），**不在 ACPAgent**（:1500）
    ——2026-08-12 plan 35 集成验证实证（patch ACPAgent 抛 AttributeError → fail-open 门控失效）。"""
    try:
        from openhands.sdk.agent.acp_agent import _OpenHandsACPBridge
    except Exception as exc:
        _LOG.warning("approval_gate: _OpenHandsACPBridge 导入失败，hook 未注入（不影响启动）: %s", exc)
        return False
    if getattr(_OpenHandsACPBridge, _PATCH_MARKER, False):
        return True  # 幂等：已注入不重复叠加（防嵌套包装）
    _orig = _OpenHandsACPBridge.request_permission

    async def _hooked(self, options, session_id, tool_call, **kwargs):
        # 可开关：env APPROVAL_GATE_ENABLED（默认 true；false = 恢复壳原生 auto-approve）
        if os.environ.get("APPROVAL_GATE_ENABLED", "true").strip().lower() != "false":
            try:
                action, reason = _decide(tool_call)
                if action == "reject":
                    _LOG.warning("approval_gate reject: %s", reason)
                    return _reject_response(reason)
                if action == "approve":
                    _LOG.info("approval_gate approve（白名单）: %s", _tool_name(tool_call))
                    return _approve_response()
            except Exception as exc:
                # hook 内部异常 → 放行（fail-open：hook bug 不误伤正常工具，记日志）
                _LOG.warning("approval_gate 判定异常，放行（fail-open）: %s", exc)
        return await _orig(self, options, session_id, tool_call, **kwargs)

    _hooked.__name__ = "request_permission"  # 保持壳可观测性（自省时名字一致）
    setattr(_OpenHandsACPBridge, _PATCH_MARKER, True)
    _OpenHandsACPBridge.request_permission = _hooked
    _LOG.info("approval_gate: _OpenHandsACPBridge.request_permission 已注入门控（%d 条布局保护 + Bash 门控 + %d 条白名单前缀）", len(_LAYOUT_GUARD_PATTERNS), len(_ALLOW_PREFIXES))
    return True


_apply_approval_gate()
`;

/** 生成 no-op 脚本（enabled=false——不注入，保持壳原生 auto-approve） */
const _DISABLED_BODY = `import logging

_LOG = logging.getLogger("approval_gate")
_LOG.info("approval_gate: disabled（enabled=false），未注入 guardrail——保持壳原生 auto-approve")
`;

/**
 * monkey-patch 指令（给 agent-server 启动注入——Python 代码字符串）。
 * 注入点 = agent-server 启动 wrapper（service-manager 生成，plan 35）：wrapper
 *   exec 本字符串后 runpy 起 openhands.agent_server。对齐壳 ACPAgent.request_permission
 *   （acp_agent.py）签名（self/options/session_id/tool_call/**kwargs）与响应
 *   （RequestPermissionResponse + outcome：reject → DeniedOutcome(cancelled)；
 *   approve → SelectedOutcome(selected)；否则调原方法放行）。
 * - opts.enabled === false → no-op（不注入，恢复 auto-approve）
 * - opts.layoutPatterns 注入自定义布局模式（默认 LAYOUT_GUARD_PATTERNS）
 * - opts.bashToolNames 注入 Bash 工具名（默认 ["bash"]）；opts.allowPrefixes 注入
 *   白名单前缀（默认 ["screen_"]）
 * - 幂等（_approval_gate_patched 标记防重复叠加）；patch 失败记日志不阻断启动
 */
export function approvalGatePatchCode(opts: ApprovalGateOptions = {}): string {
  const enabled = opts.enabled ?? true;
  const patterns = opts.layoutPatterns ?? LAYOUT_GUARD_PATTERNS;
  const bashNames = opts.bashToolNames ?? [...BASH_TOOL_NAMES];
  const allowPrefixes = opts.allowPrefixes ?? [...APPROVAL_GATE_ALLOW_PREFIXES];
  const header = [
    "# =============================================================================",
    "# approval-gate monkey-patch（由 my_tiny_agent src/openhands-client/approval-gate.ts 生成）",
    "# 门控语义：每次工具执行前程序化判定（非主 agent/LLM）——kimi 权限门 ask →",
    "#   ACP request_permission → 壳 ACPAgent.request_permission 回调（决策端）。",
    "#   本 patch 把壳 auto-approve 替换为三态门控：布局保护命中 → reject；",
    "#   Bash → reject（物理禁脚本捷径）；白名单（screen_*）→ approve 秒批；",
    "#   否则调原方法放行。不改 openhands-sdk 源码（monkey-patch 运行时覆盖）。",
    "# 可开关：env APPROVAL_GATE_ENABLED（默认 true；false = 恢复壳原生 auto-approve）。",
    "# 幂等：已注入不重复叠加；失败记日志不阻断启动。参考源 = MYPI_REF。",
    "# =============================================================================",
  ].join("\n");
  const body = enabled ? _PATCH_BODY_TEMPLATE(patterns, bashNames, allowPrefixes) : _DISABLED_BODY;
  return `${header}\n${body}`;
}

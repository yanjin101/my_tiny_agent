// =============================================================================
// acp-hook.ts — ACP 审批 hook（壳 request_permission 注入 guardrail 判定）
// hook 语义：每次工具执行前**程序化判定**（非主 agent/LLM 自觉）——大脑（kimi acp
//   子进程）调 built-in 工具 → kimi 权限门（manual → fallback-ask）→ ACP
//   request_permission → **壳 ACPAgent.request_permission 回调（决策端，当前
//   auto-approve）**。本模块定义 hook = 把壳回调替换为 guardrail 判定：布局保护
//   命中 → reject（拒绝执行），正常 → 调原方法放行。
// 本模块是**纯定义**（判定函数 + monkey-patch 指令字符串），不改 openhands-sdk
//   源码、不注入运行时——注入是后续端到端步骤（agent-server 启动处 exec 生成的
//   Python 代码）。参考源 = MYPI_REF（壳 ACPAgent.request_permission，acp_agent.py）。
// 依赖方向：零业务模块依赖（纯函数 + 字符串生成）；无盘符硬编码。
// =============================================================================

/** ACP hook 选项（对齐 spec 接口定义） */
export interface AcpHookOptions {
  /** 布局保护规则（[regex, desc, id]——复用归档 LAYOUT_GUARD_PATTERNS 模式） */
  layoutPatterns?: Array<[string, string, string]>;
  /** 开关（默认 true；false = 生成的 patch 为 no-op，恢复壳原生 auto-approve） */
  enabled?: boolean;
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

// ---------------------------------------------------------------------------
// acpHookPatchCode —— monkey-patch 指令（Python 代码字符串）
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

/** 无盘符/无 `${` 注入风险的 Python 代码段（布局保护判定 + monkey-patch 主体） */
const _PATCH_BODY_TEMPLATE = (patterns: Array<[string, string, string]>) => `import logging
import os
import re as _re

_LOG = logging.getLogger("acp_hook")

# 布局保护模式（[regex, desc, id]——与 TS 侧 guardrailDecision 同源，生成时内嵌）
_LAYOUT_GUARD_PATTERNS = [
${pyPatterns(patterns)}
]

_PATCH_MARKER = "_acp_hook_patched"


def _guardrail_decision(tool_call):
    """布局保护命中 → reject 理由；否则 None 放行（镜像 TS guardrailDecision）。"""
    if tool_call is None:
        return None
    if isinstance(tool_call, dict):
        name = tool_call.get("name") or tool_call.get("tool") or ""
        raw = tool_call.get("arguments") or tool_call.get("args") or ""
    else:
        name = getattr(tool_call, "name", None) or getattr(tool_call, "tool", None) or ""
        raw = getattr(tool_call, "arguments", None) or getattr(tool_call, "args", None) or ""
    text = f"{name} {raw}" if raw else f"{name}"
    for pattern, desc, pid in _LAYOUT_GUARD_PATTERNS:
        try:
            if _re.search(pattern, text):
                return f"{desc}（{pid}）"
        except _re.error:
            # 正则编译失败跳过（不抛，对齐 TS guardrailDecision）
            continue
    return None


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


def _apply_acp_hook():
    """monkey-patch ACPAgent.request_permission（幂等；失败记日志不阻断启动）。"""
    try:
        from openhands.sdk.agent.acp_agent import ACPAgent
    except Exception as exc:
        _LOG.warning("acp_hook: ACPAgent 导入失败，hook 未注入（不影响启动）: %s", exc)
        return False
    if getattr(ACPAgent, _PATCH_MARKER, False):
        return True  # 幂等：已注入不重复叠加（防嵌套包装）
    _orig = ACPAgent.request_permission

    async def _hooked(self, options, session_id, tool_call, **kwargs):
        # 可开关：env ACP_HOOK_ENABLED（默认 true；false = 恢复壳原生 auto-approve）
        if os.environ.get("ACP_HOOK_ENABLED", "true").strip().lower() != "false":
            try:
                reason = _guardrail_decision(tool_call)
                if reason:
                    _LOG.warning("acp_hook reject: %s", reason)
                    return _reject_response(reason)
            except Exception as exc:
                # hook 内部异常 → 放行（fail-open：hook bug 不误伤正常工具，记日志）
                _LOG.warning("acp_hook 判定异常，放行（fail-open）: %s", exc)
        return await _orig(self, options, session_id, tool_call, **kwargs)

    _hooked.__name__ = "request_permission"  # 保持壳可观测性（自省时名字一致）
    setattr(ACPAgent, _PATCH_MARKER, True)
    ACPAgent.request_permission = _hooked
    _LOG.info("acp_hook: ACPAgent.request_permission 已注入 guardrail（%d 条布局保护模式）", len(_LAYOUT_GUARD_PATTERNS))
    return True


_apply_acp_hook()
`;

/** 生成 no-op 脚本（enabled=false——不注入，保持壳原生 auto-approve） */
const _DISABLED_BODY = `import logging

_LOG = logging.getLogger("acp_hook")
_LOG.info("acp_hook: disabled（enabled=false），未注入 guardrail——保持壳原生 auto-approve")
`;

/**
 * monkey-patch 指令（给 agent-server 启动注入——Python 代码字符串）。
 * 注入点 = agent-server 启动（__main__.py 或 api.py create_app 前）：exec 本字符串
 *   或写入文件后 import。对齐壳 ACPAgent.request_permission（acp_agent.py）签名
 *   （self/options/session_id/tool_call/**kwargs）与响应（RequestPermissionResponse
 *   + outcome：命中 → DeniedOutcome(cancelled) 拒绝；否则调原方法放行）。
 * - opts.enabled === false → no-op（不注入，恢复 auto-approve）
 * - opts.layoutPatterns 注入自定义模式（默认 LAYOUT_GUARD_PATTERNS）
 * - 幂等（_acp_hook_patched 标记防重复叠加）；patch 失败记日志不阻断启动
 */
export function acpHookPatchCode(opts: AcpHookOptions = {}): string {
  const enabled = opts.enabled ?? true;
  const patterns = opts.layoutPatterns ?? LAYOUT_GUARD_PATTERNS;
  const header = [
    "# =============================================================================",
    "# acp-hook monkey-patch（由 my_tiny_agent src/openhands-client/acp-hook.ts 生成）",
    "# hook 语义：每次工具执行前程序化判定（非主 agent/LLM）——kimi 权限门 ask →",
    "#   ACP request_permission → 壳 ACPAgent.request_permission 回调（决策端）。",
    "#   本 patch 把壳 auto-approve 替换为 guardrail 判定：布局保护命中 → reject，",
    "#   否则调原方法放行。不改 openhands-sdk 源码（monkey-patch 运行时覆盖）。",
    "# 可开关：env ACP_HOOK_ENABLED（默认 true；false = 恢复壳原生 auto-approve）。",
    "# 幂等：已注入不重复叠加；失败记日志不阻断启动。参考源 = MYPI_REF。",
    "# =============================================================================",
  ].join("\n");
  const body = enabled ? _PATCH_BODY_TEMPLATE(patterns) : _DISABLED_BODY;
  return `${header}\n${body}`;
}

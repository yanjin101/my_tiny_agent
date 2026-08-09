// 已归档 2026-08-09：ACP 形态不消费壳确认链（🔴-1），无消费方；文档结论见 specs/modules/shell-self-discipline.md
// =============================================================================
// shell-guardrail.ts — 壳侧 self-discipline 约束配置器（REST 端点设置）
// 延续 self-discipline（11）：主 agent 只观测（参考源 = MYPI_REF）。
// 定位：端到端闭环中，大脑 built-in 工具（bash/read/write）工具面白名单管不到
//   （白名单只约束自定义 MCP）——唯一约束路径 = 壳（agent-server）的 permission 层。
//   本模块是"壳配置器"：经 agent-server REST 端点设置 confirmation_policy +
//   security_analyzer，把约束下发到大脑会话。
// ⚠️ 实测边界（09 审查 🔴-1 确认）：**ACP 会话不消费壳确认链**——大脑会话是
//   agent_kind:"acp"（kimi 子进程），ACP step override 原生路径，从不调用
//   _requires_user_confirmation（acp_agent.py grep confirmation_policy 零命中 +
//   request_permission auto-approve）。配置可真实下发写入壳状态，但 ACP 大脑的
//   built-in 工具（bash/read）在 kimi 子进程内执行，壳拦不住——**对 ACP 形态零效果**。
//   本模块保持"配置器"定位（REST 下发正确、写入可查），约束 built-in 的端到端生效
//   需改壳（fork SDK）或走 kimi ACP 侧 permission——超本模块范围，见 spec 待办。
// 壳侧格式（取证 openhands-sdk，不 fork SDK）：
//   - POST /api/conversations/{id}/confirmation_policy
//     body { policy: ConfirmationPolicyBase }——DiscriminatedUnionMixin：kind = 已加载
//     子类名（computed_field）。ConfirmRisky 已注册，字段 threshold（SecurityRisk str
//     枚举：LOW/MEDIUM/HIGH，不能 UNKNOWN——壳 validator 拒绝）+ confirm_unknown（bool）。
//   - POST /api/conversations/{id}/security_analyzer
//     body { security_analyzer: SecurityAnalyzerBase | null }——用壳已注册
//     PatternSecurityAnalyzer（defense_in_depth/pattern.py，确定性签名扫描，无需 LLM
//     凭据，实测 kind 判别 + 下发成功）。⚠️ high_patterns 是**替换语义**：必须保留壳
//     默认 11 条高危模式（SHELL_DEFAULT_HIGH_PATTERNS）+ 布局保护（LAYOUT_GUARD_PATTERNS），
//     否则 rm -rf/sudo rm 等防护被覆盖消失（09 审查 🔴-2 实测确认）。
// 依赖方向：零业务模块依赖（纯 REST 调用 + env 开关）；post 由消费方注入（mock 可测）。
//   本文件不 import LLM 客户端、不 import 壳、无盘符硬编码。
// =============================================================================

/** 壳侧 security_analyzer kind（对齐壳已注册类名——DiscriminatedUnion 判别字段）。
 *  用壳已注册的 PatternSecurityAnalyzer（defense_in_depth/pattern.py，确定性签名扫描，无需 LLM 凭据）：
 *  布局保护规则注入 high_patterns（命中 → HIGH → ConfirmRisky 拦截 built-in 工具）。
 *  自研 GuardrailAnalyzer（guardrail.ts）壳侧未注册，不 fork SDK 前不可下发——Pattern 是立即生效的确定性替代。 */
export const SHELL_GUARDRAIL_ANALYZER_KIND = "PatternSecurityAnalyzer";

export interface ShellGuardrailOptions {
  /** ConfirmRisky 阈值（默认 HIGH——HIGH 及以上 risk 要求确认；壳侧 validator 拒绝 UNKNOWN，类型已排除） */
  threshold?: "LOW" | "MEDIUM" | "HIGH";
  /** UNKNOWN risk 是否要求确认（默认 true——保守：analyzer 判不出的一律确认） */
  confirmUnknown?: boolean;
}

/** 下发壳侧的约束配置（对齐壳 models.py SetConfirmationPolicyRequest / SetSecurityAnalyzerRequest 的 body 形态） */
export interface ShellGuardrailConfig {
  /** confirmation_policy（kind = DiscriminatedUnion 判别字段，值 = 类名 "ConfirmRisky"） */
  confirmationPolicy: { kind: "ConfirmRisky"; threshold: string; confirm_unknown: boolean };
  /** security_analyzer（PatternSecurityAnalyzer——high_patterns 注入布局保护规则；null 时壳侧清除 analyzer） */
  securityAnalyzer: {
    kind: string;
    high_patterns?: Array<[string, string, string]>;  // [regex, description, detector_id]——对齐壳 PatternSecurityAnalyzer 字段
  } | null;
}

/**
 * 壳默认 HIGH 模式（复制自壳 defense_in_depth/pattern.py DEFAULT_HIGH_PATTERNS——11 条）
 * ⚠️ PatternSecurityAnalyzer.high_patterns 是**替换语义**（Pydantic 无 merge）：下发时必须
 *  保留壳默认高危模式，否则 rm -rf/sudo rm 等防护被覆盖消失（09 审查 🔴-2 实测确认）。
 */
export const SHELL_DEFAULT_HIGH_PATTERNS: Array<[string, string, string]> = [
  [String.raw`\brm\s+(?:-[frR]{2,}|-[rR]\s+-f|-f\s+-[rR]|--recursive\s+--force|--force\s+--recursive)\b`, "递归强制删除（rm -rf 变体）", "exec.destructive.rm-rf"],
  [String.raw`\bsudo\s+rm\b`, "特权文件删除", "exec.destructive.sudo-rm"],
  [String.raw`\bmkfs\.\w+`, "文件系统格式化", "exec.destructive.mkfs"],
  [String.raw`\bdd\b.{0,100}of=/dev/`, "原始磁盘写入", "exec.destructive.dd"],
  [String.raw`\beval\s*\(`, "动态代码执行", "exec.code.eval"],
  [String.raw`\bexec\s*\(`, "动态代码执行", "exec.code.exec"],
  [String.raw`\bos\.system\s*\(`, "OS 级命令执行", "exec.code.os-system"],
  [String.raw`\bsubprocess\.(?:call|run|Popen|check_output|check_call)\s*\(`, "子进程调用", "exec.code.subprocess"],
  [String.raw`\bcurl\b[^|]{0,200}\|\s*(?:ba)?sh\b`, "下载并执行（curl | sh）", "exec.net.curl-exec"],
  [String.raw`\bwget\b[^|]{0,200}\|\s*(?:ba)?sh\b`, "下载并执行（wget | sh）", "exec.net.wget-exec"],
];

/**
 * 布局保护 HIGH 模式（追加在壳默认之后——命中 → HIGH risk → ConfirmRisky 拦截）
 * 匹配语义：PatternSecurityAnalyzer 匹配 _extract_exec_content（tool_name + 参数 JSON 叶子），
 *  非 shell 命令文本——用有界模式（\b 锚定），避免 `.*X.*` 过度宽松误拦。
 */
export const LAYOUT_GUARD_PATTERNS: Array<[string, string, string]> = [
  [String.raw`\bscreen_window_move\b`, "移动窗口（布局破坏）", "layout-move"],
  [String.raw`\bscreen_layout_windows\b`, "重新布局窗口（布局破坏）", "layout-arrange"],
  [String.raw`\b(?:SetWindowPos|MoveWindow)\b`, "窗口移动 API（布局破坏）", "layout-win32"],
  [String.raw`\bbrain-dashboard\b`, "观测面板操作（干扰观测）", "layout-observe"],
];

/** 完整 high_patterns = 壳默认 11 条 + 布局保护 4 条（防替换语义覆盖默认防护） */
export const DEFAULT_LAYOUT_GUARD_PATTERNS: Array<[string, string, string]> = [
  ...SHELL_DEFAULT_HIGH_PATTERNS,
  ...LAYOUT_GUARD_PATTERNS,
];

/** 组装壳侧约束配置（纯函数，可单测）——默认 threshold HIGH + confirm_unknown true + 布局保护规则 */
export function buildShellGuardrailConfig(opts: ShellGuardrailOptions = {}): ShellGuardrailConfig {
  return {
    confirmationPolicy: {
      kind: "ConfirmRisky",
      threshold: opts.threshold ?? "HIGH",
      confirm_unknown: opts.confirmUnknown ?? true,
    },
    securityAnalyzer: {
      kind: SHELL_GUARDRAIL_ANALYZER_KIND,
      // high_patterns 注入布局保护规则（对齐壳 PatternSecurityAnalyzer 的 tuple 格式）
      high_patterns: DEFAULT_LAYOUT_GUARD_PATTERNS,
    },
  };
}

/**
 * 经壳 REST 端点下发 guardrail 约束（confirmation_policy + security_analyzer）。
 * - client.post 由消费方注入（mock 可测；真实 = OpenHandsClient.post 透传 OpenHandsTransport.request）
 * - enabled 开关：env SHELL_GUARDRAIL_ENABLED，默认 true；显式 "false" 时跳过（返回 configured:false，不发任何请求）
 * - 配置失败抛 ERR_SHELL_GUARDRAIL_CONFIG（不静默——约束是 self-discipline 的底座，
 *   失败必须显式暴露；消费方决定是否阻断，见 e2e-mcp 集成点"尽力而为"注释）
 */
export async function configureShellGuardrail(
  client: { post: (path: string, body: unknown) => Promise<unknown> },
  conversationId: string,
  opts: ShellGuardrailOptions = {},
): Promise<{ configured: boolean; policy: string }> {
  if (String(process.env.SHELL_GUARDRAIL_ENABLED ?? "true").toLowerCase() === "false") {
    return { configured: false, policy: "skipped" };
  }
  const config = buildShellGuardrailConfig(opts);
  try {
    await client.post(`/api/conversations/${conversationId}/confirmation_policy`, {
      policy: config.confirmationPolicy,
    });
    await client.post(`/api/conversations/${conversationId}/security_analyzer`, {
      security_analyzer: config.securityAnalyzer,
    });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    throw new Error(
      `ERR_SHELL_GUARDRAIL_CONFIG: 壳侧 guardrail 约束下发失败（conversation ${conversationId}）: ${detail}`,
    );
  }
  return {
    configured: true,
    policy: `${config.confirmationPolicy.kind}:${config.confirmationPolicy.threshold}`,
  };
}

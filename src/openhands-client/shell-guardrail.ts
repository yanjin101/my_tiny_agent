// =============================================================================
// shell-guardrail.ts — 壳侧 self-discipline 约束配置器（REST 端点设置）
// 延续 self-discipline（11）：guardrail LLM 审批，主 agent 只观测（参考源 = MYPI_REF）。
// 定位：端到端闭环中，大脑 built-in 工具（bash/read/write）工具面白名单管不到
//   （白名单只约束自定义 MCP）——唯一约束路径 = 壳（agent-server）的 permission 层。
//   本模块是"壳配置器"：经 agent-server REST 端点设置 confirmation_policy +
//   security_analyzer，把约束下发到大脑会话。
// 与 guardrail.ts 的分工：guardrail.ts = guardrail LLM 审批器本体（actor/judge 分离 +
//   parseRisk 防注入，审批逻辑）；本模块 = 壳侧配置器（REST 调用），analyzer 语义复用
//   guardrail.ts 的模式（独立 guardrail LLM 审动作，非 actor 自评）。
// 壳侧格式（取证 openhands-sdk，不 fork SDK）：
//   - POST /api/conversations/{id}/confirmation_policy
//     body { policy: ConfirmationPolicyBase }——DiscriminatedUnionMixin：kind = 已加载
//     子类名（computed_field）。ConfirmRisky 已注册（agent-server models.py import
//     confirmation_policy 模块，同模块 AlwaysConfirm/NeverConfirm/ConfirmRisky 全定义），
//     字段 threshold（SecurityRisk str 枚举：LOW/MEDIUM/HIGH，不能 UNKNOWN——壳侧
//     validator 拒绝）+ confirm_unknown（bool，默认 true）。
//   - POST /api/conversations/{id}/security_analyzer
//     body { security_analyzer: SecurityAnalyzerBase | null }——已注册 kind（agent-server
//     经 openhands.sdk.security 包 __init__ 加载）：LLMSecurityAnalyzer /
//     ToolShieldLLMSecurityAnalyzer / GraySwanAnalyzer / PatternSecurityAnalyzer /
//     PolicyRailSecurityAnalyzer / EnsembleSecurityAnalyzer。**自研 guardrail kind 未注册**
//     ——不 fork SDK，壳侧注册 GuardrailAnalyzer（对齐 guardrail.ts 类名）前，先传
//     kind + safety_experiences 结构（注册名待确认，契约先行）。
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

/** 默认布局保护 HIGH 模式（命中 → HIGH risk → ConfirmRisky 拦截 built-in 工具） */
export const DEFAULT_LAYOUT_GUARD_PATTERNS: Array<[string, string, string]> = [
  // 移动/布局窗口类（破坏三分屏布局）——screen 工具 + built-in 窗口操作
  [".*screen_window_move.*", "移动窗口（布局破坏）", "layout-move"],
  [".*screen_layout_windows.*", "重新布局窗口（布局破坏）", "layout-arrange"],
  [".*window_move.*|.*SetWindowPos.*|.*MoveWindow.*", "窗口移动 API（布局破坏）", "layout-win32"],
  [".*观测面板.*|.*brain-dashboard.*|.*布局.*", "观测面板/布局相关操作（干扰观测）", "layout-observe"],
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

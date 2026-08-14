// =============================================================================
// src/screen-mcp/src/type-delay.ts — 键盘输入间隔决策（screen_type 确定性可测纯函数）
// 场景（plan 53 Step 15 用户拍板：修 screen_type 超时）：
//   人类化间隔 60-150ms/字符 × 52 字符 > 5s 上限实证（pit83 防丢字符与长文本超时矛盾）——
//   短文本保持原人类化间隔（防丢字符优先），长文本自动提速（压缩间隔，总预算内）。
// 纯函数零 Win32 依赖（typeText 的 sleep 决策可单测，不触 koffi FFI）。
// =============================================================================

/** 短文本阈值（≤ 此字符数保持原人类化间隔——pit83 防丢字符优先） */
export const SHORT_TEXT_CHARS = 30;
/** 长文本输入总预算（ms——52 字符人类化间隔 60-150ms 超 5s 上限实证后定的提速预算） */
export const LONG_TEXT_BUDGET_MS = 3500;
/** 人类化间隔下限（防丢字符下限——pit83：40ms 固定间隔对真实应用仍可能丢输入） */
export const MIN_HUMANIZE_MS = 40;

/**
 * 字符输入间隔（人类化，确定性边界可测）：
 * - 短文本（≤SHORT_TEXT_CHARS）：60-150ms 随机（pit83 原语义——防丢字符优先）
 * - 长文本（>SHORT_TEXT_CHARS）：自动提速——均值 = LONG_TEXT_BUDGET_MS / length（≤130ms
 *   平滑衔接短文本下限、≥MIN_HUMANIZE_MS 防丢），抖动 ±15ms。
 *   52 字符（实证场景）→ 均值 ~67ms、上限 ~82ms，总时长 <4.3s <5s 旧超时；
 *   更长文本均值压到 40ms 下限（100 字符最坏 ~5.5s——超时硬约束已由 bridge/server 放宽 30s 兜底）。
 */
export function humanizeDelayMs(totalLength: number): number {
  if (totalLength <= SHORT_TEXT_CHARS) return 60 + Math.floor(Math.random() * 90);
  const mean = Math.max(MIN_HUMANIZE_MS, Math.min(130, Math.floor(LONG_TEXT_BUDGET_MS / totalLength)));
  const lo = Math.max(MIN_HUMANIZE_MS, mean - 15);
  const hi = mean + 15;
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

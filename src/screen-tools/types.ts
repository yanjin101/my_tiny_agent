// =============================================================================
// src/screen-tools/types.ts — screen 工具服务类型（先类型后实现）
// 移植自参考源 openhand_service/tools/types.ts（参考源 = MYPI_REF），
//   保留逻辑 + 头注释精简（适配说明见 AGENTS.md 参考源约定）。
// 工具定义来源：引擎 MCP_TOOLS（12 个 screen_* 工具，逐字提取，冻结参考，
//   剔除废弃的 screen_scroll——鼠标滚轮不可靠，坑 23/28，滚动用键盘翻页）。
// 形态：screen 工具服务 = 小脑唯一 MCP 面，screen-mcp 是内部实现
//   （ScreenMcpBridge 封装，不外露 desktop_*）。
// =============================================================================

/** MCP 工具 schema（MCP over stdio 的 tools/list 返回项） */
export interface ScreenToolSchema {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, { type: string; description?: string }>;
    required?: string[];
  };
}

// ---------------------------------------------------------------------------
// 暴露面白名单：引擎 SCREEN_TOOLS 14 个——含 1 个内部原语
//   （screen_window_move，消费层编排经 desktop_* 调用，不直接给小脑）。
//   小脑可见工具面 = 白名单 13 个（plan 36：+screen_windows_list hwnd 事实源 +
//   screen_screen_size 归一化基准——搭屏 workflow 能力）。
//   **schema 单一事实源在引擎**（ScreenMcpBridge.listTools 运行时拉），本表只定
//   暴露面（业务边界）。
// ---------------------------------------------------------------------------
export const EXPOSED_TOOL_NAMES: readonly string[] = [
  "screen_perceive",
  "screen_act",
  "screen_back",
  "screen_perceive_region",
  "screen_window_title",
  "screen_layout_windows",
  "screen_clear_obstacles",
  "screen_click",
  "screen_scroll_page",
  "screen_hotkey",
  "screen_type",
  "screen_windows_list", // plan 36 新增：hwnd 事实源（小脑枚举窗口 → 按标题匹配三窗口）
  "screen_screen_size", // plan 36 新增：归一化→绝对计算基准（搭屏 workflow 用）
];


// ---------------------------------------------------------------------------
// 返回类型（对齐 engine 返回结构）
// ---------------------------------------------------------------------------

/** 工具调用函数签名（ScreenMcpBridge.call 兼容）——screen-mcp 细节封装层唯一入口 */
export type ToolCall = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

/** nuphus desktop_windows_list 原始返回 → 窗口数组（兼容数组 / {windows} / {data} 三种形状） */
export function toWindows(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  const o = raw as Record<string, unknown> | null;
  const arr = o?.windows ?? o?.data;
  return Array.isArray(arr) ? (arr as Array<Record<string, unknown>>) : [];
}

/** 感知消化摘要（screen_perceive / screen_perceive_region 返回） */
export interface PerceiveResult {
  ok: boolean;
  window_focus: string; // "fullscreen" / "window:<hwnd>" / "region:x,y,WxH"
  no_progress: boolean; // 连续 3 次感知指纹相同 = 放弃信号
  consecutive_same: number;
  content_changed: boolean; // 相对上次感知内容是否变化（动作生效确认信号）
  elements_count: number;
  ocr_count: number;
  /** 感知区域空白/无内容（元素极少且无 OCR 文本）——渲染失败空白检测的确定性信号（如 mermaid 图未渲染出图形时区域空白） */
  blank_region: boolean;
  /** Windows OCR 叠加的行数（双通道感知；0 = 未叠加/失败） */
  win_ocr_lines?: number;
  errHits: string[]; // 报错命中（前 5）
  texts: string[]; // 关键文本（前 15）
  targets: Array<{ text: string; x: number; y: number; w: number; h: number }>; // 前 15 元素带坐标（点击定位）
  /** 低置信文本块（S10：conf < 0.6，上限 10）——给大脑"哪里不可信"地图，供聚焦放大/复盘 */
  low_conf?: Array<{ text: string; x: number; y: number; w: number; h: number; conf: number }>;
  /** 错误信息（ok:false 时附带，best-effort 感知不抛异常） */
  error?: string;
}

/** 工具通用返回（cmd/ok 字段，引擎风格） */
export interface CmdResult {
  cmd: string;
  ok: boolean;
  [key: string]: unknown;
}

/** screen_window_title 返回 */
export interface WindowTitleResult extends CmdResult {
  hwnd: number;
  title: string | null;
  rect: { x: number; y: number; width: number; height: number } | null;
}

/** screen_scroll_page 返回 */
export interface ScrollPageResult extends CmdResult {
  x: number;
  y: number;
  hwnd: number;
  direction: "up" | "down";
  confirm_with: string; // "screen_perceive"
}

// ---------------------------------------------------------------------------
// 内部（ScreenMcpBridge 层）
// ---------------------------------------------------------------------------

/** nuphus desktop_perceive 原始返回（结构按 engine 消费字段，宽松） */
export interface NuphusPerceiveRaw {
  elements?: unknown[];
  texts?: unknown[];
  ocr?: unknown[];
  // 其他字段透传
  [key: string]: unknown;
}

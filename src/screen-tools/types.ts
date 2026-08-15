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
// 暴露面白名单：引擎 SCREEN_TOOLS 19 个——含 1 个内部原语
//   （screen_window_move，消费层编排经 desktop_* 调用，不直接给小脑）。
//   小脑可见工具面 = 白名单 15 个（plan 36：+screen_windows_list hwnd 事实源 +
//   screen_screen_size 归一化基准——搭屏 workflow 能力；plan 56：+screen_input_method 输入法检测；
//   plan 59：+screen_icons YOLO 图标检测）。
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
  "screen_input_method", // plan 56 新增：输入法检测（毫秒级零 OCR——大脑只读观察，cu_observe 白名单含）
  "screen_icons", // plan 59 新增：YOLO 图标检测（像素框+置信度——OCR 文本互补的视觉通道）
];

// ---------------------------------------------------------------------------
// plan 56：大脑只读观察白名单（cu_observe 只读通道——感知类（读），操作类不在内：
//   大脑只决策不下手，操作类（click/type/hotkey/act/scroll/layout）只走 cu_act 小脑执行）
// plan 59：+screen_icons（YOLO 视觉通道——只读推理零副作用，进观察白名单）
// ---------------------------------------------------------------------------
export const OBSERVE_TOOL_NAMES: readonly string[] = [
  "screen_perceive",
  "screen_perceive_region",
  "screen_window_title",
  "screen_windows_list",
  "screen_screen_size",
  "screen_input_method", // plan 56：输入法检测（毫秒级零 OCR——大脑自己看，根治盲切输入法）
  "screen_icons", // plan 59：YOLO 图标检测（大脑查图形元素——OCR 文本互补）
];

// ---------------------------------------------------------------------------
// 按名取 schema（cu_act 结构化 {tool, args} 参数校验用——用户拍板 Step 9）
//  schema 单一事实源在引擎（ScreenMcpBridge.listTools 运行时拉），本表只镜像
//  **必填字段名 + 类型**（校验"缺必填参数"用），不做第二份完整 schema——
//  引擎 SCREEN_TOOLS 的 required 变更须同步此处（对照 screen-mcp/src/types.ts）。
// ---------------------------------------------------------------------------

/** screen_* 必填参数镜像（引擎契约投影——仅必填字段；可选字段不入表） */
const SCREEN_TOOL_REQUIRED_ARGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  screen_perceive: {}, // 可选: target_hwnd / roi
  screen_act: { hwnd: "number" },
  screen_back: { hwnd: "number" },
  screen_perceive_region: { x: "number", y: "number", width: "number", height: "number" },
  screen_window_title: { hwnd: "number" },
  screen_layout_windows: { left_hwnd: "number", right_hwnd: "number" }, // 可选: mid_hwnd / norm_left / norm_mid
  screen_clear_obstacles: { target_hwnd: "number", target_keyword: "string" },
  screen_click: { x: "number", y: "number" }, // 可选: double（双击——引擎 schema 透传，不入 required）
  screen_scroll_page: { x: "number", y: "number", hwnd: "number" }, // 可选: direction
  screen_hotkey: { hwnd: "number", keys: "string" },
  screen_type: { hwnd: "number", text: "string" }, // 可选: enter / humanize
  screen_windows_list: {},
  screen_screen_size: {},
  screen_input_method: {}, // plan 56：无参（前台窗口输入法状态查询）
  screen_icons: {}, // plan 59：全可选参数（x/y/width/height——默认全屏）
};

// ---------------------------------------------------------------------------
// plan 55：完整 schema 投影（getScreenToolSchema 数据源升级）
//  数据源 = 运行时拉取的引擎 schema（ScreenMcpBridge.listTools 消费引擎 tools/list 后经
//  cacheScreenToolSchemas 填充——单一事实源仍在引擎 SCREEN_TOOLS，本模块不静态镜像）；
//  未缓存 → 回退必填字段镜像（校验不依赖拉取成功——拉取失败时校验仍可用）。
// ---------------------------------------------------------------------------

/** 完整 schema 缓存（模块级——ScreenMcpBridge.listTools 时填充；null = 未拉取/清空） */
let cachedToolSchemas: ReadonlyMap<string, ScreenToolSchema> | null = null;

/** 填充完整 schema 缓存（ScreenMcpBridge.listTools 消费引擎 tools/list 后调用——校验 + 描述同源；
 *  无 name → 忽略；输入为宽松形状（MCPToolInfo 兼容），只投影 ScreenToolSchema 所需字段） */
export function cacheScreenToolSchemas(
  tools: ReadonlyArray<{ name?: unknown; description?: unknown; inputSchema?: unknown }>,
): void {
  const map = new Map<string, ScreenToolSchema>();
  for (const t of tools) {
    if (typeof t.name !== "string" || t.name.length === 0) continue;
    const inputSchema = t.inputSchema as { properties?: unknown; required?: unknown } | undefined;
    const properties = (inputSchema?.properties as Record<string, { type?: unknown; description?: unknown }> | undefined) ?? {};
    const required = Array.isArray(inputSchema?.required) ? inputSchema!.required as string[] : undefined;
    const projected: ScreenToolSchema = {
      name: t.name,
      description: typeof t.description === "string" ? t.description : "",
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(
          Object.entries(properties).map(([k, v]) => [
            k,
            { type: typeof v?.type === "string" ? v.type : "unknown", ...(typeof v?.description === "string" ? { description: v.description } : {}) },
          ]),
        ),
        ...(required !== undefined ? { required } : {}),
      },
    };
    map.set(t.name, projected);
  }
  cachedToolSchemas = map;
}

/** 测试辅助：清空完整 schema 缓存（防跨用例缓存污染——参照 digest.resetProgress / throttle.resetThrottle 惯例） */
export function resetScreenToolSchemaCache(): void {
  cachedToolSchemas = null;
}

/** 按工具名取 schema（cu_act tool 参数校验用——单一事实源）；非白名单工具 → null */
export function getScreenToolSchema(name: string): ScreenToolSchema | null {
  if (!EXPOSED_TOOL_NAMES.includes(name)) return null;
  // plan 55：完整 schema 投影优先（运行时拉取的引擎 schema——校验 + 描述同源）
  const cached = cachedToolSchemas?.get(name);
  if (cached !== undefined) return cached;
  // 未缓存 → 回退必填字段镜像（保证校验不依赖拉取成功）
  const requiredFields = SCREEN_TOOL_REQUIRED_ARGS[name] ?? {};
  const properties: Record<string, { type: string }> = {};
  for (const [field, type] of Object.entries(requiredFields)) {
    properties[field] = { type };
  }
  return {
    name,
    description: `screen 工具（${name}）——必填字段镜像（cu_act 参数校验）`,
    inputSchema: {
      type: "object",
      properties,
      required: Object.keys(requiredFields),
    },
  };
}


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

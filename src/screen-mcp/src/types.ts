// =============================================================================
// src/screen-mcp/src/types.ts — screen-mcp 类型（先类型后实现）
// 移植自参考源 mcp_service/mcp_tools/screen-mcp/src/types.ts（参考源 = MYPI_REF）
// 工具契约对齐 openhand_service/tools/types.ts（16 个 screen_* 契约冻结参考：15 暴露 + 1 内部原语——plan 36 白名单扩展 + plan 56 screen_input_method + plan 59 screen_icons），
//   内部实现替换 nuphus（Paddle 批量推理 + Win32 FFI），返回结构不变——消费层零改动。
// =============================================================================

// ---------------------------------------------------------------------------
// MCP 工具 schema
// ---------------------------------------------------------------------------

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

/**
 * 16 个 screen_* 工具定义（契约对齐 openhand_service/tools/types.ts SCREEN_TOOLS，
 *   逐字提取冻结参考：15 暴露 + 1 内部原语——plan 36 白名单扩展 + plan 56 +screen_input_method
 *   + plan 59 screen_icons）。
 * 新增工具须两边同步。
 */
export const SCREEN_TOOLS: readonly ScreenToolSchema[] = [
  {
    name: "screen_perceive",
    description:
      "感知当前前台窗口，返回消化后的摘要（元素数/关键文本/报错命中 Parse error|Expecting|error on line/**blank_region 区域空白信号**）。**传 target_hwnd 时做窗口级感知**（只 OCR 目标窗口，不混入其他窗口文本，推荐）；不传则全屏感知。上下文友好：不返回全量元素表。**注意字段**：`content_changed`（相对上次感知内容是否变化——确认动作生效的信号）、`no_progress:true`（连续 3 次感知内容相同 = 引擎放弃信号，必须立即停止当前尝试（归还前台 + 汇报 blocked），不得继续重试）、**`blank_region:true`（元素<3 且无 OCR 文本 = 区域空白/无内容——渲染失败（如 mermaid 未渲染出图形）时区域空白且 errHits 必然空，判定「渲染正常」必须排除空白区域）**。**OCR 概率性（务必遵守）**：识别文本可能有数字替字母变体（1↔i、0↔O、8↔B 等）——报错关键词**以语义为准**：看到 `Expect1ng`/`Parse error`/`error on line` 的近似变体即视为命中报错，**不要求与 errHits 字段字面完全匹配**（errHits 命中与否都不是报错有无的充要条件，读完整感知文本判断）。 **OCR 文本**：读文档正文/报错关键词/tooltip/按钮文字——读内容用；**不用于判布局/几何**（OCR 概率性）",
    inputSchema: {
      type: "object",
      properties: {
        target_hwnd: { type: "number", description: "可选：目标窗口 hwnd，传则只感知该窗口" },
        roi: { type: "string", description: "可选：ROI 策略（design 2.6）——auto（默认：有内容区记忆则只 OCR 内容区，否则全窗口）/ window（整窗口）/ content（只 OCR 内容区，无记忆则回退 window）" },
      },
    },
  },
  {
    name: "screen_act",
    description: "激活目标窗口（hwnd），激活后校验前台，未切换重试 ≤2。 **确定性**：激活窗口到前台（配合 win API 确认）",
    inputSchema: { type: "object", properties: { hwnd: { type: "number", description: "目标窗口 hwnd" } }, required: ["hwnd"] },
  },
  {
    name: "screen_back",
    description: "归还前台到指定窗口（hwnd），激活+校验+重试 ≤2。确认阶段第一步。",
    inputSchema: { type: "object", properties: { hwnd: { type: "number" } }, required: ["hwnd"] },
  },
  {
    name: "screen_perceive_region",
    description:
      "区域聚焦感知（像人凑近看局部）：截取屏幕指定区域 {x,y,width,height} 并对该区域 OCR。**用于整窗口感知看不清小字/编辑器正文时**——聚焦到目标区域（如编辑器内容区、mermaid 块），提高识别率。返回消化摘要（同 screen_perceive，含 **blank_region 区域空白信号**——元素<3 且无文本 = 空白/未渲染，判定「渲染正常」必须排除空白区域）。**OCR 概率性（务必遵守）**：同 screen_perceive——识别文本可能有数字替字母变体（1↔i、0↔O 等），报错关键词以语义为准（`Expect1ng`=Expecting 等近似变体即视为命中），不要求与 errHits 字段字面完全匹配。 **OCR 文本**：区域聚焦读内容（小字/编辑器正文）；**不用于判布局/几何**",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number", description: "区域左上角 x（屏幕绝对坐标）" },
        y: { type: "number", description: "区域左上角 y" },
        width: { type: "number", description: "区域宽" },
        height: { type: "number", description: "区域高" },
      },
      required: ["x", "y", "width", "height"],
    },
  },
  {
    name: "screen_window_title",
    description:
      "确定性获取窗口标题（Win32 只读，毫秒级，不受 OCR 影响）：返回指定 hwnd 的 title + rect。**用于确认当前打开的文档**——VS Code 窗口 title 含当前 tab 文件名（如 'xxx.md - mypi - Visual Studio Code'），点文件后用它确认打开的是不是目标文件，不依赖 OCR。 **确定性（win API）**：确认窗口标题/当前打开的文档——点击后确认打开的是不是目标文件，零 OCR 误差",
    inputSchema: {
      type: "object",
      properties: { hwnd: { type: "number", description: "窗口 hwnd" } },
      required: ["hwnd"],
    },
  },
  {
    name: "screen_layout_windows",
    description:
      "确定性布局（SetWindowPos）：二列（终端左半 + 目标右半）或三列（终端 | 观测页 | 目标，传 mid_hwnd）。**三列宽度 = 归一化参数 norm_left/norm_mid（0-1 占比）× 屏幕宽，三列连续排布铺满**（right 宽度 = 剩余，绝对像素工具内部算）；不传 norm 用 env OH_THREE_SCREEN_NORM（格式 \"0.25,0.25,0.5\"）或默认 1/4 1/4 1/2。高度用工作区（排除任务栏，坑 62-3）。执行前必须先调。 **确定性（win API）**：布局排布——三列用 mid_hwnd + norm_left/norm_mid（精确占比），用前 cu_schema 查详情",
    inputSchema: {
      type: "object",
      properties: {
        left_hwnd: { type: "number", description: "左列窗口 hwnd（用户终端）" },
        right_hwnd: { type: "number", description: "右列窗口 hwnd（目标窗口）" },
        mid_hwnd: { type: "number", description: "中列窗口 hwnd（观测页/浏览器，三列布局时传）" },
        norm_left: { type: "number", description: "可选：左列宽度归一化占比（0-1，仅三列时生效），不传用 env OH_THREE_SCREEN_NORM 或默认 0.25" },
        norm_mid: { type: "number", description: "可选：中列宽度归一化占比（0-1，仅三列时生效），不传用 env OH_THREE_SCREEN_NORM 或默认 0.25" },
      },
      required: ["left_hwnd", "right_hwnd"],
    },
  },
  {
    name: "screen_clear_obstacles",
    description:
      "清除遮挡目标窗口的障碍（确定性逻辑，无需判断）：列出所有可见窗口，把覆盖目标窗口中心且标题不含 target_keyword 的窗口移到屏幕外（x:-32000）。返回处理结果。",
    inputSchema: {
      type: "object",
      properties: {
        target_hwnd: { type: "number", description: "目标窗口 hwnd（保留不动）" },
        target_keyword: { type: "string", description: "目标窗口标题关键字（含此关键字的窗口不会被移走，如 'mypi'）" },
      },
      required: ["target_hwnd", "target_keyword"],
    },
  },
  {
    name: "screen_click",
    description: "在屏幕坐标 (x, y) 处单击左键（用于点击 tab/文件树条目）；double:true 双击（启动应用/打开文件夹——文件关联）。坐标来自 screen_perceive 返回的 targets（取元素中心 x+w/2, y+h/2）。",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number" },
        y: { type: "number" },
        double: { type: "boolean", description: "可选：true = 双击左键（启动应用/文件关联），缺省 = 单击" },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "screen_scroll_page",
    description:
      "键盘翻页滚动（可靠）：先点击 (x,y) 聚焦目标区域，再按 PageDown（direction=down 默认）或 PageUp（direction=up）翻页。**用于预览/mermaid 块滚动**——比 desktop_mouse scroll 可靠（鼠标 scroll 需 hover 在可滚动区，位置不可靠易失效）。**滚动是双向的：滚过头了就 direction:up 往回翻**（反射弧 常见缺陷：只会单向往下滚，滚过头意识不到目标在上方）。**跳帧警告（坑 48）**：本工具一次 PageDown 跳一整个窗口——**扫描/查找目标时，目标块可能落在两次感知的缝隙里被跳过（不是看到了没认出，是根本没看见）**。防跳帧：扫描类滚动**每次只滚约半窗口**（与上一屏保持重叠，任何目标至少出现在两帧），并滚动后感知确认**本屏开头 ≈ 上一屏末尾**（有重叠 = 连续；不一致 = 跳帧，回退半屏重扫）。**滚动后必须跟一次 screen_perceive 确认生效**（本工具只滚动不感知，因为 OCR 耗时超预算；perceive 的 content_changed 字段会告诉你滚动是否真的改变了内容——**content_changed:false 说明滚动无效，立即换动作**（重聚焦/换方向/向上回溯），不得机械继续滚动）。",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number", description: "点击聚焦坐标 x（目标区域中心）" },
        y: { type: "number", description: "点击聚焦坐标 y" },
        hwnd: { type: "number", description: "窗口 hwnd（发 PageDown/PageUp 用）" },
        direction: { type: "string", description: "翻页方向：down（PageDown，默认）/ up（PageUp）" },
      },
      required: ["x", "y", "hwnd"],
    },
  },
  {
    name: "screen_hotkey",
    description: "向窗口发送快捷键，keys 逗号分隔（如 ctrl,shift,v）。**支持纯修饰键（plan 57）**：keys 可只含修饰键（如 ctrl,shift——切换输入法，主键可选），修饰键按下+抬起。",
    inputSchema: { type: "object", properties: { hwnd: { type: "number" }, keys: { type: "string", description: "逗号分隔的键名" } }, required: ["hwnd", "keys"] },
  },
  {
    name: "screen_type",
    description: "向窗口逐字符输入文本并按回车（人类化间隔 60-150ms 防丢字符，pit83；**长文本自动提速——plan 53 Step 15：>30 字符压缩间隔（总预算 3.5s，52 字符不超 5s 上限），humanize 间隔决策见 type-delay.ts**；hwnd 先激活窗口 + 聚焦就绪再输入）。参数 hwnd（目标窗口）、text、enter（默认 true）、humanize（默认 true，false 用 40ms 固定间隔）。**输入法纪律（输入前必做，中文输入法下 ASCII 斜杠/冒号/下划线会变顿号/撇号导致路径错乱）**：输入**英文/路径**前先确认输入法为英文——用 cu_input_method（毫秒级零 OCR，无参数）查状态；若返回 zh，先 screen_hotkey {keys:\"shift\"} 切英文再输入；输入后感知确认上屏正确再回车。仅当目标文本**本身就是中文**时保持中文输入法（不切）。",
    inputSchema: {
      type: "object",
      properties: {
        hwnd: { type: "number", description: "目标窗口 hwnd（先激活 + 聚焦就绪再输入）" },
        text: { type: "string" },
        enter: { type: "boolean", description: "是否回车（默认 true）" },
        humanize: { type: "boolean", description: "人类化间隔（默认 true：60-150ms 随机，长文本自动提速；false：40ms 固定）" },
      },
      required: ["hwnd", "text"],
    },
  },
  {
    name: "screen_windows_list",
    description:
      "确定性窗口列表（Win32 只读，零 OCR）：返回所有可见窗口 {hwnd, title, x, y, width, height, visible}。**用于布局验证/清遮挡/点击 fallback 前找窗口坐标**（对齐 nuphus desktop_windows_list 语义）。 **确定性（win API）**：窗口身份/布局判定第一选择——枚举全部窗口（hwnd/title/x/y/width/height），布局/几何判断用它，不用 OCR 猜",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "screen_screen_size",
    description: "确定性屏幕尺寸（Win32 只读，零 OCR）：返回 {width, height}（对齐 nuphus desktop_screen_size 语义）。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "screen_input_method",
    description:
      "确定性输入法检测（plan 56 布局 + plan 57 win OCR label，毫秒级）：返回当前前台窗口**实际输入模式** {ok, input_method: en|zh|null, hwnd, window_title}——① GetKeyboardLayout 布局判定（英文键盘布局 → en）；② 中文布局（微软拼音等 TSF 输入法，Imm32 不可用）→ **win OCR 读任务栏右下角输入法指示器 label**：显示「中/拼」→ zh、显示「英/E」→ en（shift 中英切换后准确反映）；③ OCR 不可用 → 回退布局结论。input_method=null 表示无前台窗口/LCID 无法判定。**用于输入前确认输入法**（大脑/小脑输入前查状态，根治盲切输入法）。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "screen_icons",
    description:
      "YOLO 图标检测（plan 59——本地 onnx 推理 icon_detect.onnx，返回像素框+置信度，OCR 文本互补）：截取屏幕区域 {x,y,width,height}（可选，默认全屏）→ letterbox 640 → 推理 → cxcywh→xyxy 回映射 + conf 过滤（0.25）+ NMS（iou 0.5）→ 返回检测到的图标/按钮像素框列表。**坐标相对所选区域左上角**（默认全屏 = 屏幕绝对坐标）。返回 {ok, icons: [{x1,y1,x2,y2,conf}], count}；模型缺失/推理异常 → {ok:false, error}（不阻断其他感知）。**用途**：识别图形元素（图标/按钮——OCR 读不了的），与 OCR 文本互补构成大脑眼睛完整感知。 **YOLO 视觉**：图标/图形元素定位——找图标位置（如任务栏 VS Code 图标），配合 hover+OCR 确认身份；不用于判布局（OCR 概率性同源）",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number", description: "可选：区域左上角 x（屏幕绝对坐标，默认 0）" },
        y: { type: "number", description: "可选：区域左上角 y（默认 0）" },
        width: { type: "number", description: "可选：区域宽（默认 = 屏幕宽 - x）" },
        height: { type: "number", description: "可选：区域高（默认 = 屏幕高 - y）" },
      },
    },
  },
  {
    name: "screen_window_move",
    description:
      "确定性移动窗口（Win32，零 OCR）：把窗口移到屏幕坐标 (x,y)（宽高保持原尺寸）。x/y 传 -32000 可移出屏幕（清遮挡用，对齐 nuphus desktop_window_move 语义）。",
    inputSchema: { type: "object", properties: { hwnd: { type: "number" }, x: { type: "number" }, y: { type: "number" } }, required: ["hwnd", "x", "y"] },
  },
];

// ---------------------------------------------------------------------------
// 感知结果（对齐现有 PerceiveResult，字段完全一致）
// ---------------------------------------------------------------------------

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

/** 工具通用返回（cmd/ok 字段） */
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

// ---------------------------------------------------------------------------
// 内部类型（vision / win32）
// ---------------------------------------------------------------------------

/** OCR 文本块（带坐标）——Paddle det+rec 输出，对齐 nuphus OcrBlock */
export interface OcrBlock {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** rec 置信度（S10：CTC 解码 top-1 softmax 概率均值，∈[0,1]；老实现无此字段） */
  conf?: number;
}

/** Windows OCR 行结果（带坐标） */
export interface WinOcrLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WinOcrResult {
  ok: boolean;
  lines: WinOcrLine[];
  lang?: string;
  ms?: number;
  error?: string;
}

/** 合并后的 UI 元素（双通道） */
export interface UiElement {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: string; // "text"（OCR 文本）；预留 "icon"（YOLO，本版本不启用）
  source: "win" | "paddle";
  /** 置信度（S10）：paddle 侧 = rec CTC top-1 均值；win 侧无信号 = 1（不参与置信比较） */
  conf?: number;
}

/** 窗口描述（Win32 枚举结果） */
export interface WindowInfo {
  hwnd: number;
  title: string | null;
  rect: { x: number; y: number; width: number; height: number } | null;
  visible: boolean;
}

/** 感知指纹状态（content_changed / no_progress 判定） */
export interface ProgressSignal {
  no_progress: boolean;
  consecutive_same: number;
  content_changed: boolean;
}

// =============================================================================
// src/openhands-tools/computer-use-user-interact.ts — computer_use 类 goal 用户交互封装
// 场景: computer_use 类 goal（屏幕操作型）的完整用户交互链路——搭屏（goal 前置）→ 执行
//   → stop（一体停止）。承载 goal 注入模板（搭屏前置 + computer_use 执行纪律 + 闭环协议
//   引用），与通用"大脑控制小脑"闭环协议解耦（引用而非内联复制 GOAL_INSTRUCTION_TEMPLATE）。
// 关联 spec: project_develop_docs/specs/computer-use/computer-use-user-interact.md
// 关联 design: project_develop_docs/designs/computer-use/computer-use-user-interact.md
// 职责: ① COMPUTER_USE_USER_INTERACT_TEMPLATE（注入模板常量——单一事实源在模块内）；
//   ② buildComputerUseGoalInstruction（goal/acceptance 占位符替换 + 搭屏 workflow 嵌入）；
//   ③ buildThreeScreenWorkflow（搭屏 workflow 生成——枚举/匹配 hwnd/归一化三列平铺/确认）；
//   ④ THREE_SCREEN_NORM_DEFAULT + env OH_THREE_SCREEN_NORM 覆盖解析（归一化坐标，0-1）。
// 依赖方向: e2e-mcp.ts → 本文件（e2e_spawn 注入 computer_use 类 goal 时引用）；本文件零 import。
// =============================================================================

/** 三分屏归一化默认（原项目 640/640/1280 = 2560 屏宽 → 1/4 1/4 1/2；env OH_THREE_SCREEN_NORM 覆盖） */
export const THREE_SCREEN_NORM_DEFAULT = { left: 0.25, mid: 0.25, right: 0.5 };

/** 解析 env OH_THREE_SCREEN_NORM（格式 "0.25,0.25,0.5"——0-1 归一化宽度占比）；
 *  非法/缺失 → 默认 1/4 1/4 1/2（确定性回退，不临场判断） */
export function resolveThreeScreenNorm(
  raw: string | undefined,
): { left: number; mid: number; right: number } {
  if (raw === undefined) return THREE_SCREEN_NORM_DEFAULT;
  const parts = raw.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 1)) {
    return THREE_SCREEN_NORM_DEFAULT;
  }
  return { left: parts[0], mid: parts[1], right: parts[2] };
}

/** 归一化解析链路：显式 norm 参数优先 → env OH_THREE_SCREEN_NORM → 默认 */
function resolveNorm(norm?: { left: number; mid: number; right: number }) {
  return norm ?? resolveThreeScreenNorm(process.env.OH_THREE_SCREEN_NORM);
}

/** 归一化坐标显示（layout_windows 参数 norm_left/norm_mid，右列 = 剩余宽度） */
function formatNorm(n: { left: number; mid: number; right: number }): string {
  return `norm_left=${n.left} norm_mid=${n.mid}（右列 = 剩余 ${n.right}）`;
}

/** 搭屏 workflow 内容生成（大脑 cu_run 注入小脑：枚举 → 匹配 hwnd → 归一化三列平铺 → 确认）。
 *  版本块 + 变更历史（doc-completeness：创建日期格式 YYYY-MM-DD HH:MM） */
export function buildThreeScreenWorkflow(
  norm?: { left: number; mid: number; right: number },
): string {
  const n = resolveNorm(norm);
  return [
    `搭屏 workflow（三分屏平铺——归一化坐标 ${formatNorm(n)}；绝对像素 = 归一化 × screen_screen_size，由小脑工具计算，小脑不决策）：`,
    `1. screen_windows_list 枚举当前窗口 → 按标题匹配三窗口 hwnd：USER（kimi 终端）/ DASH（brain-dashboard 观测页浏览器）/ VSCODE（VS Code 操作面）`,
    `2. 缺失窗口 → screen_click 启动（点图标，如左下角 VS Code 图标）；观测页缺失 → 打开浏览器输入 URL（输入先验 pit84：感知任务栏输入法 → 中文则左 Shift 切英文 → screen_type 输入 http://127.0.0.1:8124 → 感知地址栏确认 URL 完整上屏 → 回车导航 → 感知页面确认观测页加载）`,
    `3. screen_layout_windows（left_hwnd / mid_hwnd / right_hwnd，同开头归一化坐标）→ 三列连续平铺`,
    `4. screen_perceive 全屏 → 确认三块窗口可见（终端 / 观测页 / VS Code）`,
    `5. 回报大脑「三分屏就位」→ 大脑进入任务闭环`,
    `布局失效恢复：搭屏后感知发现布局被破坏 → 重调 screen_layout_windows（同归一化坐标）恢复，不临场判断`,
    ``,
    `（版本：v0）`,
    `变更历史：`,
    `- v0：创建——computer_use 类 goal 搭屏前置 workflow（枚举/匹配/平铺/确认）`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 注入模板（computer_use 类 goal 专用——搭屏前置 + computer_use 执行纪律 + 闭环协议引用；
//   不内联 GOAL_INSTRUCTION_TEMPLATE 全文——闭环协议按既有协议执行，解耦通用机制）
// ---------------------------------------------------------------------------
export const COMPUTER_USE_USER_INTERACT_TEMPLATE = `你是被管大脑，执行 **computer_use 类 goal**（屏幕操作型：操作真实桌面/应用，用户能看到执行过程）。目标：<goal>；验收标准：<acceptance>。

【第一义务：搭屏前置（三分屏就位后才进入任务闭环）】
- 目标环境 = 三分屏（单显示器三窗口平铺，**同时可见**——用户看到执行过程的前提）：
  屏 1 kimi 终端（USER 用户控制面）/ 屏 2 brain-dashboard 观测页（DASH，:8124）/
  屏 3 VS Code 操作面（VSCODE，小脑实际操作面——任务期屏 3 不动，防干扰 OCR 感知）
- 执行方式：**cu_run 小脑执行「搭屏 workflow」**（归一化坐标硬编码——绝对像素 =
  归一化 × screen_screen_size，由工具计算；小脑只执行不决策，用户零操作）：
<搭屏 workflow>
- 布局失效恢复：搭屏后感知发现布局被破坏 → 重调 screen_layout_windows（同归一化坐标）恢复，
  **不临场判断**（布局由确定性工具完成）
- 回报「三分屏就位」后才进入任务闭环；**无 bash 捷径**（bash 被 agent-server 层物理门控 reject）

【computer_use 执行纪律（违反即失败）】
- 屏幕操作路径：小脑 screen_* 工具（screen_perceive 感知 / screen_click 点击 / screen_type
  输入 / screen_scroll_page 滚动 / screen_hotkey 快捷键 / screen_layout_windows 布局）
- 禁 bash 捷径：不试图用 bash 代替屏幕操作（Bash 门控 reject）——屏幕操作型任务无 bash 路径
- 决策分层：布局决策归 workflow（归一化坐标硬编码），小脑只执行不决策；任务期不移动窗口
  靠 workflow 纪律（软约束）
- 屏 3 不动：VS Code 操作面任务期不操作不移动（防干扰 OCR 感知）
- **输入先验（中文环境必备，pit84）**：screen_type 输入前，先感知**右下角任务栏输入法状态**
  （中文/英文图标）——若为中文输入法，**先按左 Shift 切换英文再输入**（否则中文输入法拦截
  逐字符 SendInput → 吞字符/不上屏——实测 URL 输入乱串根因）；输入后感知地址栏/输入框
  确认内容完整上屏（"看输入"——不靠间接推断）

【闭环协议（引用——按既有闭环协议执行，不重复展开）】
- 本 goal 闭环流程 = 通用大脑闭环协议：start（收集任务前置知识 + 读坑记录/审计 + 读 workflow
  版本块确认版本）→ observe（cu_get_events 长轮询）→ conclude（以壳事件为准）→ review
  （cu_save_* 复盘三写点：cu_save_pitfall 坑记录 / cu_save_audit 复盘审计 / cu_save_workflow
  修订，goalKey = 本 goal 主题）→ iterate（修订 workflow 版本递增）→ 达成验收或确证无法达成才停
- 纪律对齐：禁 sleep 阻塞轮询（用 cu_get_events）、介入用 cu_abort + cu_run（带修订指令）、
  判状态以壳为准、防假阴性靠感知质量（小脑侧）
- 收尾：目标达成 → cu_save_* 复盘 + 结论 JSON（errHits 非空）；被叫停（e2e_intervene
  stop_goal 注入「停止收尾」指令）→ **先停小脑**（cu_abort/cu_cleanup 停小脑，running 可中断，
  确认小脑 paused）→ 复盘 → finish
`;

/** 生成 computer_use 类 goal 完整指令（占位符替换：goal/验收标准/搭屏 workflow——归一化坐标经 workflow 嵌入） */
export function buildComputerUseGoalInstruction(
  goal: string,
  acceptance: string,
  norm?: { left: number; mid: number; right: number },
): string {
  const n = resolveNorm(norm);
  const workflow = buildThreeScreenWorkflow(n);
  return COMPUTER_USE_USER_INTERACT_TEMPLATE
    .replace(/<goal>/g, goal)
    .replace(/<验收标准>/g, acceptance)
    .replace(/<搭屏 workflow>/g, workflow);
}

// =============================================================================
// src/openhands-tools/computer-use-user-interact.ts — computer_use 类 goal 用户交互封装
// 场景: computer_use 类 goal（屏幕操作型）的完整用户交互链路——搭屏（goal 前置）→ 执行
//   → stop（一体停止）。承载 goal 注入模板（搭屏前置 + computer_use 执行纪律 + 闭环协议
//   引用），与通用"大脑控制小脑"闭环协议解耦（引用而非内联复制 GOAL_INSTRUCTION_TEMPLATE）。
// 关联 spec: project_develop_docs/specs/computer-use/computer-use-user-interact.md
// 关联 design: project_develop_docs/designs/computer-use/computer-use-user-interact.md
// 职责: ① COMPUTER_USE_USER_INTERACT_TEMPLATE（注入模板常量——单一事实源在模块内）；
//   ② buildComputerUseGoalInstruction（goal/acceptance 占位符替换 + 搭屏步骤嵌入）；
//   ③ buildThreeScreenWorkflow（搭屏步骤模板生成——原子 cu_act/cu_observe {command, ...扁平参数} 序列，
//     大脑逐条下发，plan 66 command 分发器）；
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

/** 搭屏步骤模板生成（plan 53 Step 12：大脑逐条 cu_act 下发原子 screen_* 步骤——每步一个
 *  原子工具调用，判断/选参由大脑做，小脑只执行；弃 cu_run 注入 workflow 全文——抽象路径堵死）。
 *  plan 66：cu_act {tool, args} → cu_act/cu_observe {command, ...扁平参数}（command 分发器——简短动作名）。
 *  版本块 + 变更历史（doc-completeness：创建日期格式 YYYY-MM-DD HH:MM） */
export function buildThreeScreenWorkflow(
  norm?: { left: number; mid: number; right: number },
): string {
  const n = resolveNorm(norm);
  return [
    `搭屏步骤模板（三分屏平铺——归一化坐标 ${formatNorm(n)}；绝对像素 = 归一化 × cu_observe size，由工具计算；**大脑逐条 cu_act/cu_observe 下发，每步一个原子动作，判断/选参由大脑做，小脑只执行，不得下发 workflow 全文或抽象描述**）：`,
    `1. cu_observe {command:"list"}——枚举当前窗口 → 按标题匹配三窗口 hwnd：USER（kimi 终端）/ DASH（brain-dashboard 观测页浏览器）/ VSCODE（VS Code 操作面）`,
    `2. 核对/激活 hwnd：cu_observe {command:"title", hwnd} 逐个核对窗口标题 + cu_act {command:"act", hwnd} 激活目标窗口（前台化）`,
    `3. 缺失窗口 → cu_act {command:"click", x, y} 启动（点图标，如左下角 VS Code 图标）；观测页缺失 → 打开浏览器输入 URL（输入先验 pit84：感知任务栏输入法 → 中文则左 Shift 切英文 → cu_act {command:"type", hwnd, text} 输入 http://127.0.0.1:8124 → 感知地址栏确认 URL 完整上屏 → 回车导航 → 感知页面确认观测页加载）`,
    `4. cu_act {command:"layout", left_hwnd, mid_hwnd, right_hwnd, norm_left, norm_mid}（同开头归一化坐标）→ 三列连续平铺`,
    `5. cu_observe {command:"perceive"}（全屏）→ 确认三块窗口可见（终端 / 观测页 / VS Code）`,
    `6. 回报大脑「三分屏就位」→ 大脑进入任务闭环`,
    `布局失效恢复：搭屏后感知发现布局被破坏 → 重调 cu_act {command:"layout"}（同归一化坐标）恢复；坐标参数不临场判断（归一化硬编码），判断/选参由大脑做`,
    ``,
    `（版本：v2）`,
    `变更历史：`,
    `- v2：plan 66 改造——cu_act {tool, args} → cu_act/cu_observe {command, ...扁平参数}（command 分发器，简短动作名；screen_* 全名不再外露给大脑）`,
    `- v1：改造——Step 12 删 cu_run，搭屏改原子 screen_* 步骤模板（大脑逐条 cu_act 下发，每步一个原子调用；弃 workflow 全文注入）`,
    `- v0：创建——computer_use 类 goal 搭屏前置 workflow（枚举/匹配/平铺/确认）`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 注入模板（computer_use 类 goal 专用——搭屏前置 + computer_use 执行纪律 + 闭环协议引用；
//   不内联 GOAL_INSTRUCTION_TEMPLATE 全文——闭环协议按既有协议执行，解耦通用机制）
// ---------------------------------------------------------------------------
export const COMPUTER_USE_USER_INTERACT_TEMPLATE = `你是被管大脑，执行 **computer_use 类 goal**（屏幕操作型：操作真实桌面/应用，用户能看到执行过程）。目标：<goal>；验收标准：<验收标准>。

【第一义务：搭屏前置（三分屏就位后才进入任务闭环）】
- 目标环境 = 三分屏（单显示器三窗口平铺，**同时可见**——用户看到执行过程的前提）：
  屏 1 kimi 终端（USER 用户控制面）/ 屏 2 brain-dashboard 观测页（DASH，:8124）/
  屏 3 VS Code 操作面（VSCODE，小脑实际操作面——任务期屏 3 不动，防干扰 OCR 感知）
- 执行方式：**拆原子步骤逐个 cu_act/cu_observe 下发**（每步一个原子动作——判断/选参由你
  做，小脑只执行；归一化坐标硬编码——绝对像素 = 归一化 × cu_observe size，由工具计算；
  用户零操作；**不得下发 workflow 全文或抽象描述**）：
- **每步 cu_act 下发后立即结束本轮 run()（硬纪律，违反即失败）**：下发后立即以一行
  \`[AWAIT_CEREBELLUM] 已下发动作：{command}\` 作为最终回复结束本轮，**禁止**继续推理下一步
  或调用任何工具；等待"小脑动作完成"注入消息唤醒后再判断/决策（不结束本轮 → hook 注入
  打断推理 → 会话死亡，实测 "(No response from ACP server)"）
<搭屏步骤>
- 布局失效恢复：搭屏后感知发现布局被破坏 → 重调 cu_act {command:"layout"}（同归一化坐标）恢复，
  **不临场判断**（坐标参数由模板硬编码，不临场选）
- **phase 门禁（plan 68 硬约束）**：cu_status status 返回 phase=环境准备 时，**cu_act 只允许搭屏动作**
  （act/click/hotkey/layout/type——三分屏搭建最小集），非搭屏动作（scroll/back 等）会被拒绝
  （\`ERR_OPENHANDS_TOOLS_PHASE_GATE\` + 三分屏诊断）；**三分屏就位（ready=true，phase 自动转执行）后才
  允许打开文件/阅读**——先用 cu_status 查 phase，就位后再进任务闭环
- 回报「三分屏就位」后才进入任务闭环；**无 bash 捷径**（bash 被 agent-server 层物理门控 reject）
- **hwnd 失效确定性流程（坑 95-2）**：cu_act layout 失败 → 返回含 \`invalid_hwnds\`（哪个句柄失效）→ 对失效句柄：用 cu_observe {command:"title", hwnd} 确认（返回 invalid:true）→ 重新启动该窗口（如 VS Code 用搜索 "code"）拿新 hwnd → 再 layout；**layout 前可先 cu_observe title 验证三 hwnd 有效**（避免失效静默失败）

【感知通道选型（决策时先想清楚用哪个，禁止盲猜/盲点）】
- win API（确定性，优先）：cu_observe list / cu_observe title / cu_act layout / cu_observe size
  —— 窗口身份/布局/几何（谁在哪、多大、重叠没、窗口标题是什么）——GetWindowRect 像素级精确，零 OCR 误差
- YOLO（cu_observe icons）：图标/图形元素定位（找图标在哪、确认图形存在）——图形非文本，OCR 读不到
- OCR（cu_observe perceive / region）：文本内容（文档正文/报错关键词/按钮文字/tooltip）——唯一读文本通道
- 决策规则：几何/身份 → win API；图形定位 → YOLO；读文本 → OCR；确认动作生效 → win API 优先（title 变化），OCR 兜底
- 组合模式（不盲点，启动未运行应用）：YOLO 定位图标 → 鼠标 hover → OCR 读 tooltip 确认身份（是 VS Code 才点）→ 点击
  —— 禁止盲点：点击前必须确认目标身份（tooltip/标题/位置），点空气/点错窗口 = 浪费多步 + 可能误操作

【computer_use 执行纪律（违反即失败）】
- 屏幕操作路径：cu_act 动作命令（click 点击 / type 输入 / scroll 滚动 / hotkey 快捷键 / layout 布局）
  + cu_observe 观察命令（perceive 感知 / list 窗口 / size 屏幕尺寸 / input_method 输入法）
- 禁 bash 捷径：不试图用 bash 代替屏幕操作（Bash 门控 reject）——屏幕操作型任务无 bash 路径
- 决策分层：布局决策归 workflow（归一化坐标硬编码），小脑只执行不决策；任务期不移动窗口
  靠 workflow 纪律（软约束）
- 屏 3 不动：VS Code 操作面任务期不操作不移动（防干扰 OCR 感知）
- **输入先验（中文环境必备，pit84）**：cu_act type 输入前，先 cu_observe {command:"input_method"}
  感知输入法状态（en/zh）——若为中文输入法，**先按左 Shift 切换英文再输入**（否则中文输入法拦截
  逐字符 SendInput → 吞字符/不上屏——实测 URL 输入乱串根因）；输入后感知地址栏/输入框
  确认内容完整上屏（"看输入"——不靠间接推断）
- **VS Code 操作（应用域坑预防，逆向工程沉淀）**：
  - 标签切换优先 hotkey ctrl,pageup/pagedown（可靠、与坐标无关）；**Quick Open（ctrl,p）焦点敏感勿依赖**
  - 菜单打开用助记键（alt,f / alt,v / alt,o）——菜单栏点击不可靠
  - 打开文件对话框：hotkey ctrl,o → 定位输入框 → click 聚焦 → hotkey ctrl,a 清空 → type 完整路径（enter:false）→ 感知验证路径完整 → hotkey escape 关输入法工具栏 → 点「打开(O)」；**相对路径失败（对话框当前目录）→ 换完整路径**
  - **VS Code 句柄失效（act 报错/不在 list）→ 重新 enumerate（cu_observe list）找可用实例**，不重试旧 hwnd

【闭环协议（引用——按既有闭环协议执行，不重复展开）】
- 本 goal 闭环流程 = 通用大脑闭环协议：start（收集任务前置知识 + cu_memory recall 读坑记录/审计 + 确认三分屏就位）→
  **被注入后决策**（cu_act 下发 → brain-link 直接调 screen-tools 执行（Step 15 确定性执行）→
  执行结果直接注入决策请求 → 判断输出 → 决策下一步 →
  cu_act {command, ...扁平参数} 下发确定性单动作 → 结果注入唤醒 → 循环）→ 回溯/增补按需（cu_status trace 游标增量 +
  类型过滤）→ conclude（结论由你判断，小脑不产出结论）→ review
  （cu_memory save_*：save_pitfall 坑记录 / save_audit 复盘审计 / save_workflow
  修订，goalKey = 本 goal 主题）→ 达成验收或确证无法达成才停
- 纪律对齐：禁 sleep 阻塞（决策由 hook 注入唤醒）、**每步 cu_act 下发后立即结束本轮 run()**
  （\`[AWAIT_CEREBELLUM] 已下发动作：{command}\` 最终回复，等待注入唤醒再决策——不结束本轮 →
  hook 注入打断 → 会话死亡）、判状态以壳为准（cu_status status——phase/ready/stalled）、防假阴性靠感知质量（小脑侧）
- 收尾：目标达成 → cu_memory save_* 复盘 + 结论 JSON（errHits 非空）；被叫停（e2e_intervene
  stop_goal 注入「停止收尾」指令）→ 复盘 → finish（Step 15：小脑确定性执行不再 run，无需要停的小脑）
`;

/** 生成 computer_use 类 goal 完整指令（占位符替换：goal/验收标准/搭屏步骤——归一化坐标经步骤模板嵌入） */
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
    .replace(/<搭屏步骤>/g, workflow);
}

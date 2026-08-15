# Instance Workflow: tool-selection-decision — 感知工具选型决策（win API / YOLO / OCR）

> 创建日期: 2026-08-15 08:10
> 场景: 感知工具选型决策开发——大脑对 win API / YOLO / OCR 三通道何时用哪个不会选（坑 104/105 根因），本次给显式选型引导（goal 模板 + 工具 description）
> 当前阶段: Spec（Orient 完成——e2e 收尾 + 坑 104/105 落盘后进入开发流程）
> 模板: develop-workflow（orient → design → implement → test → verify）

## 任务判据/验收要点（plan 61 聚焦版）

1. **工具选型决策表**：大脑决策时明确"win API（确定性几何/窗口身份）vs YOLO（图标/图形检测）vs OCR（文本内容读取）"何时用哪个——决策表写入 goal 注入模板 + 工具描述
2. **工具描述增强**：screen_* 工具 description 增加"何时用/何时不用"选型引导（如 screen_window_title 标注"确定性，布局/窗口身份用它，勿用 OCR 读标题"）
3. **端到端回归**：大脑搭三分屏用 screen_layout_windows 三列（mid_hwnd + norm），布局确认用 screen_windows_list 精确坐标（不再 YOLO/OCR 猜）——回归坑 104/105

## 关键决策/上下文（拍板原话/坑）

- 用户（2026-08-15）："把工具schema描述好 还有大脑对win api yolo ocr这三个工具的综合运用能力不行 什么时候该用哪个不会用"
- 用户（2026-08-15，补充组合模式）："如果vscode关闭要打开的话应该是优先win api和yolo 识别意思vscode的图标 然后鼠标移动上去看看ocr文件是不是显示的是vscode"——**多通道协同模式：YOLO 定位图标 → 鼠标 hover → OCR 读 tooltip 确认身份**（比"盲点任务栏图标"可靠——坑 104/105 深层根因 = 大脑不知道工具怎么配合）
- 坑 104：YOLO/OCR 判布局不可靠 → 布局确认强制 win API（screen_windows_list 精确坐标）
- 坑 105：screen_layout_windows 支持三列（mid_hwnd + norm_left/norm_mid），大脑只用了 2col（没查 cu_schema）——渐进式纪律执行缺失
- 现有底座：plan 55 v2 渐进式（cu_act 索引层 + cu_schema 详情层）已落地；brain-tool-schema-description spec 管"描述透传"
- 模板现状：computer-use-user-interact.ts 搭屏步骤已写三列（mid_hwnd），但大脑决策时没被引导到"该用哪个工具"

## 选型决策表（用户确认草案——写进 goal 模板 + 工具描述）

| 需求 | 通道 | 说明 |
|------|------|------|
| 窗口身份/布局/几何 | **win API**（windows_list/window_title/layout） | 确定性 GetWindowRect，像素级精确 |
| 图标/图形定位 | **YOLO**（screen_icons） | 图形非文本，OCR 读不到；YOLO 给像素框 |
| 文本内容/tooltip/按钮字 | **OCR**（perceive/perceive_region） | 唯一读文本通道 |
| 确认动作生效 | win API 优先，OCR 兜底 | 确定性优先 |

**组合模式（多通道协同，写进模板）**：启动未运行应用 = YOLO 定位图标 → 鼠标 hover（screen_click 移动/悬停）→ OCR 读 tooltip 确认身份 → 点击。**不盲点**（盲点 = 点错窗口/点空气，坑 104 同源）。

## 环境事实

- e2e 已收尾（大脑诚实收尾：VS Code 打不开 + 渲染报错确认引用上轮）；坑 104/105 落盘
- plan 最新 60；无进行中 plan

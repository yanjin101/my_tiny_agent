# 坑 104：大脑用 YOLO/OCR 判断三分屏布局不可靠——布局确认必须用确定性 win API

> 日期: 2026-08-15
> 场景: e2e（yolo-recall-computer-use）——大脑多次误判"可观测面已搭好"，实际三屏未就位（观测页不在中间/操作面不在右半区）

## 输入
大脑用 `screen_icons`（YOLO）或 `screen_perceive`（OCR）感知屏幕，判断三分屏是否就位（观测页中间 / VS Code 右半区 / 不重叠）。

## 输出问题
- YOLO 图标检测/OCR 文本读全是**概率性视觉通道**——错别字、鼠标遮挡、低置信度都会误读
- 大脑多次得出"三分屏已就位"结论，实际布局不对（用户侧看到三屏位置错误）
- 视觉通道的**语义判断**（"这个窗口在中间"）依赖 OCR 读窗口标题 + 坐标估算，双重不可靠

## 根因
- 工具选型错误：布局验证是**确定性几何问题**（窗口矩形位置/重叠），不是视觉理解问题
- win32 `GetWindowRect`（screen_windows_list 返回 hwnd/title/x/y/width/height）是权威事实源，精确像素级——大脑没用它，改用 YOLO/OCR 猜测
- 确定性工程 × Agent 混合驱动原则被违反：能确定性计算的环节（窗口坐标判定）交给了概率性感知（YOLO/OCR）

## 修复
- 布局确认**强制用 screen_windows_list 精确坐标**：屏 2 观测页窗口中心 x ≈ 屏幕半宽；屏 3 VS Code 窗口中心 x > 0.55×宽；三屏矩形不相交
- 已通过 e2e_steer 注入纠偏指令（大脑决策时用 cu_observe 白名单里的 screen_windows_list，不用 screen_icons/screen_perceive 判布局）

## 预防（分流去向）
- 🔒 无法静态检查（运行时行为）→ 落**大脑 goal 指令模板**（computer-use-goal-instruction 的"布局确认"节明确写：用 screen_windows_list 判定，禁用 YOLO/OCR 猜布局）——📖 模块文档（openhands-tools/e2e-mcp 的 goal 模板），下次 spawn 自动生效
- 大脑侧纪律：视觉感知（screen_perceive/screen_icons）只用于"看内容"，**几何/布局判断一律走确定性工具**
- **Plan 解决方式：已由 plan 61（tool-selection-decision）根治**——感知通道选型决策表进大脑 profile（env.md → AGENTS.md 大脑环境指示节，每次会话启动注入）+ 工具 description 标"不用于判布局"（screen_perceive/perceive_region/icons）+ 选型纪律（几何/身份 → win API，禁视觉猜）——e2e-mstlkvkt 回归通过

# 坑 105：大脑用 screen_layout_windows 只当 2col——没查 cu_schema 漏掉三列能力

> 日期: 2026-08-15
> 场景: e2e（yolo-recall-computer-use）——大脑判定"三分屏做不到（2col 工具限制）"，实际 API 支持精确三列

## 输入
大脑调 `screen_layout_windows {left_hwnd, right_hwnd}`（2col），判定三分屏"观测页只能放左列 x=0-1280 非严格中间"，结论"2col 工具限制，三分屏做不到"。

## 输出问题
- 误判"API 不支持三列"——实际引擎 `screen_layout_windows` 支持**三列**（终端 | 观测页 | 目标，传 `mid_hwnd` + `norm_left/norm_mid` 控制宽度占比，默认 1/4 1/4 1/2，SetWindowPos 精确像素）
- 大脑收尾时把"三分屏未就位"记成了环境限制 + 工具能力限制——**根因是使用不当，不是能力缺失**
- 同类误判蔓延：`screen_window_move` 是引擎内部原语（不进白名单，合理），大脑却把它当"缺的 API"提出来

## 根因
- **违反 plan 55 v2 渐进式纪律**：cu_act 索引层只给首句（"布局"），完整参数（mid_hwnd/norm_left/norm_mid 可选）在 `cu_schema {tool}` 详情层——大脑决定用 layout 后**没先 cu_schema 查详情**，凭索引层首句就下发
- 索引层首句其实写了"或三列（传 mid_hwnd）"，但大脑没细读/没查详情，把"布局"默认为 2col

## 修复
- 大脑纪律：**决定用哪个 screen_* 工具后，先 `cu_schema {tool}` 查完整参数再下发 cu_act**（plan 55 v2 原文就有此纪律——执行缺失）
- 三分屏正确调用：`screen_layout_windows {left_hwnd: 终端, mid_hwnd: 观测页, right_hwnd: VS Code, norm_left: 0.25, norm_mid: 0.25}`——三列精确排布
- 已通过 e2e_steer 注入（布局用三列 mid_hwnd 参数）

## 预防（分流去向）
- 📖 大脑 goal 指令模板（openhands-tools/e2e-mcp 的 computer-use goal 模板）：三分屏节明确写"screen_layout_windows 支持三列（mid_hwnd + norm_left/norm_mid），用前 cu_schema 查详情"——下次 spawn 自动生效
- 📖 渐进式纪律强化：goal 模板加"使用不熟悉的工具前必须 cu_schema"总则（不仅布局工具）
- **Plan 解决方式：已由 plan 61（tool-selection-decision）根治**——选型纪律写"layout 三列用 mid_hwnd + norm_left/norm_mid（精确占比，坑 105）"进大脑 profile（env.md → AGENTS.md）+ 工具 description（screen_layout_windows 标"三列用 mid_hwnd + norm，用前 cu_schema 查详情"）+ 模板选型节——e2e-mstlkvkt 回归通过（三列参数 cu_schema 确认）

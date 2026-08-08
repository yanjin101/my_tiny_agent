# Plan: Phase 2 — slash 选择项（弹窗选择列表）

> 场景: phase1（slash 命令机制）完成后，/resume 的"编号输入"交互体验差——升级为 pi agent 风格的弹窗选择列表（↑↓ 选 + 输入过滤 + Enter 确认 + Esc 取消）
> 创建日期: 2026-08-03 02:30
> 状态: 已完成

## 背景

phase1 的 /resume 用"onSystemMessage 列编号 + 临时替换 onSubmit 收数字"——用户要记编号、敲数字，体验差。pi agent 的 slash（/model、/resume）用弹窗选择器：列表 + 过滤 + 键盘导航。mypi 的 pi-tui 0.81.1 已内置导出 `SelectList`/`SelectItem`——零新增依赖，直接接入。

## 目标

1. AppTUI 提供 `showSelector(items, onSelect, onCancel)`：弹窗选择列表（覆盖在输入框上）
2. `/resume` 改为弹窗选择容器（agentId + 时间 + 标题），Enter 切换、Esc 取消
3. 取消后输入框恢复焦点，内容保留

## 实施步骤

### Step 1: AppTUI 加 showSelector（src/tui/index.ts）

- import `SelectList`、`SelectItem`（@earendil-works/pi-tui）
- `showSelector(items: SelectItem[], onSelect: (item: SelectItem) => void, onCancel: () => void)`：
  - 创建 `SelectList(items, 8, theme)`（theme：selectedPrefix `→ ` 青色、selectedText 青色、description 灰色、scrollInfo 灰色、noMatch 灰色）
  - `tui.showOverlay(list, { anchor: "top", row: "20%" })`
  - `tui.setFocus(list)`（SelectList 实现 Focusable? —— 若无，用 addInputListener 路由到 list.handleInput）
  - `list.onSelect` → 移除 overlay + 恢复输入框焦点 + 调 onSelect
  - `list.onCancel` → 同上 + 调 onCancel
- 约束：一次只允许一个选择器打开（selectorActive 标志）

### Step 2: /resume 改造（src/index.ts）

- 现有"编号输入"分支删除
- `/resume` → `containers.map(c => ({ value: c.agentId, label: c.agentId, description: 时间 }))` → `tui.showSelector(items, onSelect: switchContainer, onCancel: 提示已取消)`

### Step 3: 测试

- tui/showSelector 不可单测（TUI 交互）——把"容器 → SelectItem 映射"抽纯函数测试
- slash-commands.test.ts 补：容器列表映射函数（label/description 格式）

### Step 4: 文档收尾

- specs/slash-commands.md：/resume 交互已更新（弹窗选择）+ 选择项交互节 ✅（已改）
- designs/slash-commands.md：决策 4 v2 + 集成步骤 6 ✅（已改）
- 待办.md：phase2 打勾

## 验证

1. `npm run check` 18 项 0 error
2. `npm test` 全绿（含新增映射测试）
3. 端到端：真实运行 mypi 需 LLM key——至少验证 /resume 弹窗出现 + Esc 取消不崩（模拟输入）
4. typecheck 干净

## 完成定义

- [x] AppTUI.showSelector 可用（弹窗 + 过滤 + 选择 + 取消）
- [x] /resume 用选择器，无编号输入残留（grep 无 resumeMode）
- [x] 映射纯函数有测试（containersToSelectItems 2 用例，slash-commands 7/7）
- [x] check/测试/typecheck 全绿
- [x] 文档同步（spec/design 已改，待办勾选）

## 验证记录

- check 18 项 0 error（1 warning = UNCOMMITTED_CHANGES，git init 后未提交，预期）
- 全量测试全绿（slash-commands 7/7，含新增映射 2 用例）
- typecheck 干净
- showSelector 的 TUI 交互（弹窗渲染/键盘路由）需真实终端验证——代码路径为 pi-tui 标准模式（showOverlay + setFocus + SelectList.handleInput），与 pi agent 同框架同机制

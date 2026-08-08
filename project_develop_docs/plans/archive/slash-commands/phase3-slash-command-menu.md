# Plan: Phase 3 — slash 命令菜单（输入 `/` 自动弹出命令补全）

> 场景: phase2（/resume 弹窗选择）完成后，slash 命令仍要完整记住命令名才能用——升级输入层为 pi agent 风格的命令菜单：行首输入 `/` 自动弹出命令列表，可过滤、可补全、可带参数补全
> 创建日期: 2026-08-03 01:10
> 状态: 已完成

## 背景

mypi 的输入组件是 pi-tui `Input`（单行，**无 autocomplete 概念**）——slash 命令必须完整输入后按 Enter 才分发，没有命令菜单。pi agent 用 `Editor`（多行编辑器，内建 autocomplete）+ `CombinedAutocompleteProvider`（slash 命令 + 参数补全）。pi-tui 0.81.1 已导出这两者，mypi 零新增依赖，直接替换接入。

已验证的技术事实（调研结论）：
- `Editor` 构造 `new Editor(tui, theme)`，theme = `EditorTheme { borderColor, selectList }`；Enter 提交（`tui.input.submit` → onSubmit）、Shift+Enter 换行、↑↓ 历史导航、`addToHistory(text)`
- `CombinedAutocompleteProvider(commands, basePath)`：行首 `/` 自动触发命令菜单（Editor 内置 auto-trigger）、`/cmd ` 触发 `getArgumentCompletions`
- `addInputListener` 在组件 handleInput 之前执行（tui.js 已验证）——mypi 的 Ctrl+O/Ctrl+C 拦截兼容，无需调整
- Editor **无 onEscape**（原 `Input.onEscape = exit` 需移除，Esc 行为变化写入 spec/design）

## 目标

1. 行首输入 `/` 自动弹出命令菜单（fork/resume/new/help + 一句话说明）
2. `/resume` 输入空格后弹出容器参数补全（agentId + 时间 + 当前标记）
3. Esc 取消菜单不退出程序
4. 菜单是纯输入辅助：不改变 phase1/2 的命令执行语义

## 实施步骤

### Step 1: slash 命令补全数据源（src/slash-commands.ts）

- 新增纯函数 `buildSlashCommandList(listContainers: () => ContainerOption[]): SlashCommand[]`：
  - `fork` / `new` / `help`：name + description（复用 SLASH_COMMANDS 文案）
  - `resume`：name + description + `getArgumentCompletions(prefix)` → `containersToSelectItems(listContainers())` 按 prefix 过滤
- 注意：`SlashCommand` 类型从 pi-tui 导入（`@earendil-works/pi-tui`），ContainerOption/containersToSelectItems 已存在

### Step 2: AppTUI 输入层 Input → Editor（src/tui/index.ts）

- import `Editor`、`CombinedAutocompleteProvider`、`AutocompleteProvider`（pi-tui）
- `inputField: Input` → `editor: Editor`
- 构造：`new Editor(this.tui, { borderColor: 青色边框, selectList: 复用 showSelector 的 SelectListTheme })`
- 挂载：`showOverlay(editor, { anchor: "bottom-left", row: "100%" })`——**实现时验证 overlay 宽度/高度**，Editor 需占满输入行宽度，必要时加 `width: "100%"` 或 `col`
- `onSubmit` 保持（value.trim() 后走原回调）
- 提交后：`setValue("")` → `setText("")` + `addToHistory(value)`（↑↓ 历史导航）
- **移除 `onEscape = () => process.exit(0)`**
- 新增 `setAutocompleteProvider(provider: AutocompleteProvider)` 转发到 editor
- `showSelector` 的 close() 里 `setFocus(this.inputField)` → `setFocus(this.editor)`

### Step 3: 接线（src/index.ts）

- 构造 provider：`new CombinedAutocompleteProvider(buildSlashCommandList(() => agentStore.listAgents().filter(a => a.workspacePath === process.cwd())), process.cwd())`
- `tui.setAutocompleteProvider(provider)`
- `/resume` 分支加 arg 支持：`parseSlashCommand` 已有 arg——`/resume <agentId>` 直接 `switchContainer(arg)`；无 arg 才走 showSelector 弹窗（phase2 路径保留为兜底）

### Step 4: 测试

- `slash-commands.test.ts` 补 `buildSlashCommandList`：
  - 命令列表含 fork/resume/new/help 四项（name + description 非空）
  - `/resume` 的 getArgumentCompletions 返回容器映射（label=agentId、description 含时间），prefix 过滤生效
- Editor/菜单交互不可单测（TUI），按 phase2 惯例标注需真实终端验证

### Step 5: 文档收尾

- specs/slash-commands.md：phase3 章节 ✅（已改）
- designs/slash-commands.md：决策 6/7/8 ✅（已改）
- 待办：phase3 打勾

## 验证

1. `npm run check` 18 项 0 error
2. `npm test` 全绿（slash-commands 含新增用例）
3. `npm run typecheck` 干净
4. 端到端：真实运行需 LLM key——至少验证：输入 `/` 弹出命令菜单、`/resume ` 弹出容器参数补全、Esc 取消不退出（模拟输入，plan 如实标注未真实验证项）

## 完成定义

- [x] 输入 `/` 弹出命令菜单（fork/resume/new/help），实时过滤、Enter 补全、Esc 取消
- [x] `/resume` 参数补全列出容器（agentId + 时间 + 当前标记）
- [x] `buildSlashCommandList` 纯函数有测试
- [x] Esc 不再退出程序（onEscape 移除，无残留）
- [x] Ctrl+O/Ctrl+C 行为不变（addInputListener 先于组件 handleInput，tui.js 已验证）
- [x] check/测试/typecheck 全绿
- [x] 文档同步（spec/design/plan）

## 验证记录

- `npm run check` 18 项 0 error 0 warning（1 info = UNCOMMITTED_CHANGES，git init 后未提交，预期）
- `npm test` 全绿（slash-commands 11/11，含新增 buildSlashCommandList 4 用例）
- `npm run typecheck` 干净
- **真实终端验证 ✅（用户手动验证，2026-08-03）**：输入 `/` 弹出命令菜单（fork/resume/new/help，实时过滤、Enter 补全、Esc 取消）、`/resume ` 弹出容器参数补全、Esc 取消不退出、Editor 全宽渲染正常——功能闭环

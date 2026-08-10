# agent.md: tui（模块 AI 开发指南——进模块先读）

> 创建日期: 2026-08-10 10:30
> 场景: 本模块是终端交互层（纯展示层，零业务依赖）——基于 `@earendil-works/pi-tui` 渲染 Agent 事件（流式回答/思考折叠/工具记录/ctx 指示）。给开发本模块的 AI：先读本文件，再读 spec/README。
> 本文件可被 coder subagent 加载用于开发委托（主 agent 派发子模块任务时，subagent 先读本文件——自包含指南，零上下文可独立开发；见 README「AI-native 开发机制」）
> 关联 spec: `project_develop_docs/specs/tui.md`（模块规格：核心定义/接口/约束——本文件引用不复制）
> 关联 README: `src/tui/README.md`（外部认知——交互/渲染流程）

## 模块世界观（Scope 归属——状态怎么组织）

| 组件 | Scope | 说明 |
|------|-------|------|
| AppTUI（index.ts） | App | 装配层 `src/index.ts` 创建的全局单例；渲染状态（answerBuf/transcriptText/resetThinkingOnNextTurn/selectorActive）全内存态，进程生命周期 |
| ThinkingView（thinking-view.ts） | App·实例组件 | AppTUI 持有的思考折叠/展开子组件；lines/collapsed/live/active + spinner timer 随 AppTUI 生灭 |
| BorderedEditor（bordered-editor.ts） | App·实例组件 | 包装 pi-tui Editor 补矩形边框（┌─┐│└┘）；focus/history 随 AppTUI |

> 纯展示层无 Session/Agent 状态（红线 `tui → *`）；明细见 spec §约束。改 Scope 必须同步本表 + spec。

## 接口规范（新增能力往哪挂——开闭原则落点）

- 新增**事件渲染方法** → `src/tui/types.ts` TUIRenderer 契约 + `src/tui/index.ts` AppTUI 实现（装配层按契约直调）
- 新增**交互组件** → `src/tui/` 新文件实现 pi-tui `Component`/`Focusable` + index.ts 装配（BorderedEditor 模式）
- 新增**交互回调**（提交/中断/自动补全）→ 装配层注入公共字段（onSubmit/onAbort/setAutocompleteProvider）——AppTUI 不自行连业务
- 新增**快捷键** → 构造器 `addInputListener`（Ctrl+O/Ctrl+C 既有模式）
- slash 反馈 → `onSystemMessage`/`showSelector`（AppTUI 扩展面，不入 TUIRenderer 契约）

> 接口签名以 `src/tui/types.ts` 为单一事实源（本文件只写"往哪挂"，不重复签名）。

## 开发纪律（热路径 ≤15 条——必须这么做/不能那么做）

1. 红线 `tui → *`：只 import pi-tui + 本目录文件，不得 import 业务模块（🔒 module-boundaries，check.config.json）
2. 渲染状态全内存态（answerBuf/transcriptText/selectorActive），不持久化、不落盘
3. 事件方法不增删子组件——只切 ThinkingView 内部状态（index.ts 注释"仅通过内部状态切换"）
4. 防溢出截断：onAnswer 超 100 行、onEnd 历史超 200 行截断（防 overlay 跳动）——保持此保护
5. resetThinkingOnNextTurn 语义勿改：新用户输入首轮清旧 thinking，同次输入多轮 tool call 不 reset
6. spinner 终态必须 finalize()（停转圈 + 折叠）；deactivate 必须 stopSpinner（timer 已 unref，防泄漏）
7. 组件 render() 返回 [] = 占 0 高度（active=false 不活跃）——勿返回空白占位
8. BorderedEditor 行宽必须 visibleWidth 严格对齐（内部 Editor borderColor 置空，矩形由本组件绘制）
9. 新事件渲染入口走 TUIRenderer 契约（types.ts 单一事实源）；扩展面（onSystemMessage/showSelector）只给装配层用
10. 业务判定（审批/no_progress/信号判定）上移消费方——AppTUI 只渲染装配层转来的事件

## 文档地图

- spec: `project_develop_docs/specs/tui.md`（模块规格：核心定义/接口/约束）
- design: `project_develop_docs/designs/tui.md`（组件树/事件直通/行数保护）
- README: `src/tui/README.md`（外部认知）
- 红线: `project_develop_docs/specs/project/check.config.json`（moduleBoundaries：tui → *）
- 装配层: `src/index.ts`（AppTUI 创建 + 契约调用 + 回调注入）

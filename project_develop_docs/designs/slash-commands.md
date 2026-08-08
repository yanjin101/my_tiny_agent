# Slash 命令设计（容器热切换）

> 创建日期: 2026-08-02 22:55
> 场景: 实现 specs/slash-commands.md——`/` 开头命令在进程内热切换容器（agent 目录），不退出 mypi

## 架构

```
tui.onSubmit(input)
  ├── 非 / 开头 → 正常对话（agent.run）
  └── / 开头 → slash 命令分发
        ├── /fork   → 复制当前容器 → 切到新容器
        ├── /resume → 列容器 → 用户选 → 切到目标容器
        ├── /new    → 建空容器 → 切过去
        └── /help   → 打印命令表
```

**核心：容器切换 = 热替换运行上下文**。当前运行态里绑定了容器的有：

| 运行态 | 绑定方式 | 切换时 |
|--------|---------|--------|
| `session`（SessionManager） | `sessionDir` readonly，构造时定死 | **重建** SessionManager（指向新容器目录） |
| `agent.systemPrompt` | 启动时注入 engram + state | **重建** systemPrompt（读新容器 engram + state） |
| `hookBridge` / `compatDispatcher` | `sessionId` 构造时定死 | **重建**（新 sessionId） |
| `dynamicSystemPrompt` | 模块级变量 | 更新为新容器版本 |

**切换流程（switchContainer）**：
```
async function switchContainer(agentId):
  1. 读新容器 engram → 拼新 systemPrompt（engram + state 注入，同启动逻辑）
  2. 重建 SessionManager（dir = {agentsDir}/{agentId}），init
  3. 重建 hookBridge（sessionId = 新 sessionId）+ compatDispatcher
  4. 更新 agent.systemPrompt（agent 提供 setter 或重建 agent）
  5. agentStore.touch(agentId)  // 更新活跃标记
  6. tui 显示"已切换到窗口 X"
```

## 核心类型

```typescript
// src/slash-commands.ts（新）
export interface SlashContext {
  agentsDir: string;
  cwd: string;
  currentAgentId: string;
  switchContainer(agentId: string): Promise<void>;  // 注入切换函数
  listContainers(): { agentId: string; title: string; updatedAt: number }[];
  forkCurrent(): { agentId: string };               // 复制容器
  createEmpty(): { agentId: string };               // 空容器
}

export function isSlashCommand(input: string): boolean;  // / 开头
export function parseSlashCommand(input: string): { name: string; arg?: string } | null;
```

## 关键设计决策

### 决策 1: SessionManager 支持重建（不改成可变 dir）

`sessionDir` 保持 readonly——切换时**重建** SessionManager 实例（`new SessionManager(cwd, { dir: 新目录 })`），不破坏原实例语义。原因：
- 原实例可能仍有未写完的记录（简单，切换前 flush 即可——wire 是即时 append）
- 重建 = 无状态迁移风险，每次切换都是干净的新会话句柄

### 决策 2: agent 的 systemPrompt 可更新

Agent 当前 `systemPrompt` 构造时传入。切换容器需要换 engram 注入。给 Agent 加 `updateSystemPrompt(prompt: string)`（或重建 agent）——**优先加 setter**（agent 内部状态如 tools/maxRounds 不重建，只换 prompt）。

### 决策 3: hookBridge / compatDispatcher 重建

它们持 sessionId（trace hook 用它作 traceId）。切换容器后 traceId 应跟随新容器。重建 bridge/dispatcher（同启动逻辑），旧的停止订阅（`agent.unsubscribe` 或丢弃引用）。

### 决策 4: /resume 的窗口列表交互（v2：弹窗选择，替代编号输入）

初版用"编号输入"（tui 列编号 + onSubmit 临时收数字）。**v2 升级为弹窗选择列表**，参考 pi agent 的选择器（`/model`/`/resume` 均为此模式）：

- **复用 pi-tui 内置 `SelectList`**（`@earendil-works/pi-tui` 0.81.1 已导出 `SelectList`/`SelectItem`/`fuzzyFilter`，mypi 零新增依赖）
- AppTUI 加 `showSelector(items, onSelect, onCancel)`：`showOverlay` 挂 `SelectList`，`setFocus` 给它，键盘输入走 `SelectList.handleInput`（↑↓ 选择、输入过滤、Enter 确认、Esc 取消）
- `/resume` 调用：容器列表 → `SelectItem[]`（label=agentId+时间，description=标题）→ showSelector → onSelect 回调里 switchContainer
- 取消 → 恢复输入框焦点（输入内容保留）
- 过滤：`SelectList.setFilter`（前缀匹配），与 pi agent 的 fuzzy 简化版一致——MVP 够用，后续可换 `fuzzyFilter`

### 决策 5: fork/new 复用 CLI 逻辑

`memory fork` 的 forkAgent 逻辑（复制 wire + engram）抽成可复用函数（`src/memory/container.ts` 或 agent-cli 导出），slash 命令直接调用——避免 CLI 与 slash 双份实现。

## 边界与依赖

| 本模块职责 | 不属于本模块的 |
|-----------|---------------|
| slash 命令解析与分发 | 容器复制/创建（复用 fork 逻辑） |
| 容器热切换（session/prompt/bridge 重建） | 窗口列表持久化（读 meta.json） |
| 选择模式交互（resume 列表） | agent 内部循环（不动） |
| 命令表 /help | 启动自动恢复（现有逻辑） |

## 集成步骤

1. `src/slash-commands.ts`：isSlashCommand / parseSlashCommand / SlashContext 类型
2. Agent 加 `updateSystemPrompt`
3. `src/index.ts`：tui.onSubmit 前插 slash 分发；switchContainer 实现（session/prompt/bridge 重建）
4. fork/new 逻辑复用（container 操作函数）
5. 测试（解析/分发纯函数 + 集成）
6. **v2（选择项）**：AppTUI 加 `showSelector`（SelectList + showOverlay + 焦点/键盘路由）；`/resume` 改用弹窗选择替代编号输入

---

## v3：slash 命令菜单（输入 `/` 自动弹出命令补全）

对应 specs/slash-commands.md 的 phase3 章节。目标：slash 命令"可发现、可补全"，对齐 pi agent 的输入体验。

### 决策 6: 输入层 Input → Editor + CombinedAutocompleteProvider

pi-tui 0.81.1 已导出 `Editor` / `CombinedAutocompleteProvider` / `SlashCommand`（mypi 零新增依赖），pi agent 的 slash 菜单正是这套机制：

```
SlashCommand { name, description, argumentHint?, getArgumentCompletions?(prefix) }
  → CombinedAutocompleteProvider([...commands], cwd)
  → editor.setAutocompleteProvider(provider)
    ├── 行首输入 "/" → 自动弹出命令菜单（Editor 内置 auto-trigger）
    ├── 继续输入 → 菜单实时过滤（前缀匹配）
    ├── Enter → 补全为 "/cmd "（自动加空格，光标停在参数位）
    └── "/cmd "（带空格）→ 触发 getArgumentCompletions（参数补全）
```

AppTUI 改造：

| Input 用法（现状） | Editor 用法（v3） |
|-------------------|-------------------|
| `new Input()` | `new Editor(tui, theme)`——theme = `EditorTheme { borderColor, selectList }`，selectList theme 复用 showSelector 的构造 |
| `showOverlay(inputField, { anchor: "bottom-left", row: "100%" })` | 保留（Editor 是 Component，overlay 兼容）；验证宽度/高度渲染 |
| `onSubmit` | 保持（提交语义不变） |
| 提交后 `setValue("")` | `setText("")` + `addToHistory(value)`（Editor 内置 ↑↓ 历史导航） |
| `onEscape = exit` | **移除**（Editor 无 onEscape；Esc 只取消 autocomplete，见决策 7） |

**命令补全数据源**（`src/slash-commands.ts` 扩展）：

```typescript
export function buildSlashCommandList(cwd: string, listContainers: () => ContainerOption[]): SlashCommand[] {
  return [
    { name: "fork", description: "复制当前对话开新窗口" },
    { name: "resume", description: "切回历史窗口", getArgumentCompletions: (prefix) =>
        containersToSelectItems(listContainers()).filter((i) => i.value.startsWith(prefix)) },
    { name: "new", description: "开一个空白新窗口" },
    { name: "help", description: "显示所有命令" },
  ];
}
```

`/resume` 参数补全复用 phase2 的 `containersToSelectItems`（value/label=agentId、description=时间+当前标记），数据源从 `agentStore.listAgents()` 过滤当前 workspace。

### 决策 7: Esc 行为变化（不再退出程序）

原 `Input.onEscape = () => process.exit(0)`。Editor 的 Esc 只取消 autocomplete 菜单。**移除 Esc 退出行为**：误触 Esc 不再杀进程；退出用 `exit` 命令或 Ctrl+C（Ctrl+C 由 addInputListener 拦截，先于 Editor.handleInput 执行，兼容性已验证）。与常见 REPL 一致：Esc = 取消，不退出。

### 决策 8: 菜单与执行解耦（纯输入辅助）

命令菜单（Editor autocomplete）与命令执行（handleSlash）完全独立——菜单只负责把输入补全成完整命令字符串，提交后走 phase1 的 `handleSlash` 分发。**phase2 的 showSelector 保留**作为已提交 `/resume` 的兜底：

- 菜单补全成 `/resume ` 后直接 Enter → `handleSlash("/resume")` → showSelector 弹容器列表（原路径，两个容器以上）
- 菜单补全成 `/resume <agentId>` 后 Enter → `handleSlash` 解析 arg 直接切换（plan 里加 arg 分支）

Ctrl+O（展开 thinking）/ Ctrl+C 由 `addInputListener` 在组件 handleInput **之前**执行并 consume（已验证 tui.js 执行序），Editor 收不到——现有快捷键全部兼容，无需调整。

## 边界与依赖（v3）

| 本模块职责 | 不属于本模块的 |
|-----------|---------------|
| slash 命令补全（命令列表 + 参数补全数据源） | 命令执行语义（phase1 handleSlash） |
| Editor 接入（theme/挂载/submit/清空/历史） | 容器列表持久化（读 meta.json） |
| Esc 行为调整 | agent 内部循环（不动） |

# kimi code CLI command 机制 + 前端 ✗ 语义调研

> 创建日期: 2026-08-06 16:18
> 场景: 延续 kimi code 源码研究系列（前作：`2026-08-06-1605-kimi-code-compact.md`）。用户好奇：① 终端前端渲染的 ❌（实为 ✗ U+2717 + error 红）是怎么来的、机制语义是什么；② CLI command 的意图解析机制是否调用 LLM。结论：✗ = **机制失败终态**（非语义失败）；意图解析 = **纯确定性前哨**（零 LLM，解析+查表+优先级链）。源码：`D:/learn/agent/kimi-code`（`apps/kimi-code/src/tui/`）。

---

## 1. CLI command 机制架构

**声明式注册 + 意图分发**（`apps/kimi-code/src/tui/commands/`）：

| 文件 | 职责 |
|---|---|
| `parse.ts:3` | `parseSlashInput()` — 拆 `/name args`；过滤 `/usr/local/bin` 这类路径（含 `/` 且无 `:` 拒绝） |
| `registry.ts:135` | `BUILTIN_SLASH_COMMANDS` — 声明式命令目录（name/aliases/description/priority/availability/argumentHint/completeArgs/experimentalFlag） |
| `resolve.ts:55` | `resolveSlashCommandInput()` — **意图解析**（纯确定性分类器） |
| `dispatch.ts:174` | `dispatchInput()` — 分发入口；按 intent switch 分流执行 |
| `dispatch.ts:102` | `SlashCommandHost` — 命令与 TUI 的桥（setAppState/showError/showStatus/appendTranscriptEntry/cancelInFlight） |

**关键**：slash 命令 = "即发即弃" handler，**无自己的状态机**——状态机在会话事件流里（工具调用卡片、subagent phase、swarm 进度、todo status）。

## 2. ✗ 符号的来源与语义

**定义**：`src/tui/constant/symbols.ts:8` → `FAILURE_MARK = '✗ '`（U+2717 BALLOT X + error 红色；**不是 ❌ U+274C emoji**，终端字体渲染后形似 ❌）。`SUCCESS_MARK = '✓ '`。

**渲染点**（`tool-call.ts:1428` 工具调用卡片头最核心）：
```ts
let bullet: string;
if (isFinished) {
  bullet = isError ? ✗(error红) : ●(success);
} else if (isTruncated) {
  bullet = ✗(error红);   // 截断（max_tokens 用尽）也算失败
} else {
  bullet = ●(text);
}
```
其他：subagent marker/chip（tool-call.ts:1634,1707,1818）、swarm 失败成员（agent-swarm-progress.ts:1270,1398,1448）、agent group（agent-group.ts:318）、Read 组全失败（read-group.ts:143）、progress spinner 收尾（kimi-tui.ts:2361）。

**语义 = 机制失败终态（failed/error），非语义失败**：
- 触发：`ToolResultEvent.isError === true`（事件链：agent-core loop → RPC → session-event-handler.ts:611 → streaming-ui.ts:355 → 卡片 result.is_error → ✗）、工具调用**截断**（未完成即终止）、subagent `phase === 'failed'`、swarm/Read 组失败、spinner `stop({ok:false})`
- **语义失败**（任务结果不符合预期，如漏检报错）**不触发 ✗**——由 LLM 判断并在消息里汇报，UI 无 ✗ 标记
- **取消不用 ✗**：swarm 用 `⊘`（CANCELLED_MARK）、用户中断显示 `'Interrupted by user'` 状态行
- **命令执行失败也不渲染 ✗ 卡片**：走 `showError()` 状态行（Error: …）

**三条独立 UI 通道**：失败终态（✗ 卡片）/ 取消（⊘、中断提示）/ 命令错误（状态行）。

## 3. 意图解析机制（resolve.ts 源码分析）

### 3.1 判别联合（7 种意图）

```ts
SlashCommandIntent =
  | not-command      // 非 slash（parse 返回 null）
  | builtin          // 内置命令（command/name/args）
  | skill            // skill 命令（skillName）
  | plugin-command   // 插件命令（pluginId:commandName）
  | message          // 普通消息（兜底）
  | blocked          // 被拦（reason: streaming/compacting）
  | invalid          // 非法（reason）
```

### 3.2 三个关键机制

1. **优先级链**：`builtin → skill → plugin → message`（命中即返回）——内置最优先，skill/插件**不能覆盖内置**（命名空间分层）
2. **busy 守卫**：`slashCommandBusyReason`（isStreaming→'streaming' / isCompacting→'compacting'）——busy 且命令为 `idle-only` → `blocked`（`Cannot /cmd while streaming — press Esc or Ctrl-C first.`）——**机制上防止打断进行中回合**
3. **解析与执行分离**：resolve = 纯分类器（无副作用、可单测）；dispatch 按 intent switch 执行——判别联合保证 switch 穷尽（TS 编译期检查）

### 3.3 无 LLM（确定性前哨）

**意图分类 100% 确定性，零 LLM 调用**：parseSlashInput（字符串拆解）+ findBuiltInSlashCommand（注册表查找）+ resolveSkillCommand（Map 查找）+ pluginCommandMap.has（Map 查找）+ busyReason（布尔判断）。

- 识别机制**统一**（解析+查表），差异在**查的表不同**（内置注册表/skill map/plugin map）+ 优先级链——不是"强度"差异，是"归属表"差异
- **为什么不用 LLM**：意图分类 = 输入格式 + 注册表匹配，确定性规则快、零成本、可单测、行为可预期
- **它是"LLM 前哨"**：只有 resolve 判为 `message` 的输入才进 LLM；slash 命令被确定性拦截，**LLM 永远看不到格式化的 slash 命令**
- 呼应 compact 调研结论：**确定性工程负责"不需要理解"的环节，LLM 只做语义活**

## 4. 状态 → 图标映射表

| 场景 | 状态 | 图标 | 颜色 |
|---|---|---|---|
| 通用 | 成功 / 失败 | `✓` / `✗` | success / error |
| 工具卡片头 | 执行中 / 成功结束 / 失败结束 / 截断 | `●` / `●` / `✗` / `✗` | text / success / error / error |
| subagent marker | queued/running / done / failed / backgrounded | 盲文 spinner / `●` / `✗` / `◐` | primary / success / error / dim |
| swarm | completed / failed / aborted / working | `✓` / `✗` / `⊘` / 盲文 spinner | success / error / warning / primary |
| todo | pending / in_progress / done | `○` / `●` / `✓` | textDim / primary / success |
| agent group | Completed / Failed | `✓ Completed` / `✗ Failed` | success / error |
| read group | pending / 全失败 / 混合 | `●` / `✗` / `●` | text / error / success |
| 消息 | 用户消息 | `✨` | — |

注意：kimi **没有 ⏳**——进行中用 `●`（静态点）或盲文 spinner（动态帧）。

## 5. 命令生命周期链路

```
用户输入（CustomEditor 提交）
  → handleUserInput(text)                      kimi-tui.ts:995
      ├─ bash 模式（! 前缀）→ runShellCommandFromInput()
      └─ slashCommands.dispatchInput(this, text)   kimi-tui.ts:1024
          ├─ parseSlashInput()                  parse.ts:3（拆 /name args）
          ├─ resolveSlashCommandInput()         resolve.ts:55（builtin→skill→plugin→message；busy 守卫）
          ├─ executeSlashCommand()              dispatch.ts:182（按 intent 分流）
          │    ├─ builtin → handleBuiltInSlashCommand() → 各 handler
          │    ├─ skill → sendSkillActivation() / plugin → activatePluginCommand()
          │    ├─ message → sendNormalUserInput()（经 harness 交给模型）
          │    └─ blocked/invalid → host.showError()（状态行）
          └─ handler 副作用（会话操作/弹面板/配置）
                ↓
        模型回合 → agent-core 事件流（tool_call/subagent/swarm 进度…）
                ↓
        session-event-handler.ts:611 handleToolResult（isError 判定）
                ↓
        streamingUI.completeToolResult()（streaming-ui.ts:355）
                ↓
        tool-call.ts buildHeader() → 渲染 ✗（失败）/ ●（成功）
```

## 6. 对 mypi 的启示

1. **状态语义分通道**：失败（✗ 卡片）/ 取消（⊘/中断提示）/ 命令错误（状态行）是三条独立 UI 通道——mypi `src/tui/` 渲染与 CLI Harness 退出码/状态语义可借鉴
2. **命令无状态机**：slash 命令即发即弃，状态在事件流——mypi CLI 标准同思路（`help --json` 确定性输出，状态靠退出码）
3. **意图解析模式**：判别联合做分发（类型安全）+ 优先级链（内置 > skill > 插件）+ busy 守卫（streaming/compacting 时 idle-only 命令 blocked）——mypi 的 skill 激活路由/子命令分发可借鉴
4. **确定性前哨**：意图分类零 LLM（格式+查表），LLM 只做语义活——与"确定性工程 × Agent 混合驱动"一致

---

## 7. 为什么确定性分类器 + "程序保证能力，LLM 决定意图"（✗ 示例）

### 7.1 为什么确定性分类器

**命令 = 封闭集合 + 精确语义，消息 = 开放集合 + 模糊语义**：

| | 命令（/compact、/undo） | 消息（随便说） |
|---|---|---|
| 集合 | 封闭（注册表可枚举） | 开放（无限） |
| 语义 | 精确（/undo 必须精确撤销） | 模糊（LLM 理解） |
| 副作用 | 确定性副作用（切换会话/撤销/注入） | 语义响应 |

`/undo` 必须精确触发——交给 LLM 猜会幻觉/当闲聊。确定性分类器快、准、零成本、可单测；LLM 语义理解用于开放集合（消息），用在封闭命令集合上是浪费且不可靠。

### 7.2 写死吗？——规则写死，命令集合是"数据"

不是"每个命令一个 if"的写死，是**数据驱动的确定性**：

```
规则（少量通用写死）：
  parseSlashInput（拆 /name args）→ findBuiltInSlashCommand（查表）
  → resolveSkillCommand（查 Map）→ busy 守卫（布尔）
        ↓ 查
命令集合（数据，可扩展）：
  内置：BUILTIN_SLASH_COMMANDS 数组（声明式，加命令 = 加一条注册项）
  skill：skillCommandMap（skill 安装时注册，运行时传入）
  插件：pluginCommandMap（运行时注册）
```

规则通用、表可扩展——resolve 不关心命令具体是什么，加新命令不改分类器逻辑。

### 7.3 skill 为什么不走 message（LLM）

skill 激活 = **程序性动作**（加载 skill 文件 → 内容注入上下文）。走 message 的不可靠性：LLM 要自己"意识到"是激活请求、自己找文件、自己加载——可能不知道 skill 存在、当闲聊、加载错。确定性拦截 → `sendSkillActivation()` 程序加载注入——精确、程序保证。

分层：**激活（确定性：程序加载注入）vs 内容理解（LLM：读 skill 执行）**——和工具调用同理（工具由程序保证存在，LLM 只决定调哪个，不负责怎么调）。

### 7.4 "程序保证能力，LLM 决定意图"——✗ 示例

**场景**：用户"帮我检查 mermaid 语法" → LLM 决定调用 `screen_perceive` → 引擎执行失败（`isError`）→ 前端渲染 ✗ 卡片。

**分工**：
- **LLM 决定意图**：判断"要感知屏幕" → 选择 `screen_perceive` 工具（语义决策）
- **程序保证能力**：
  - 意图分类器保证 `/命令` 精确触发（LLM 不参与）
  - 工具面（MCP tools/list）保证工具存在 + schema 正确（程序注册）
  - **✗ 渲染 = 程序确定性**：`ToolResultEvent.isError === true` → 事件流 → 卡片渲染 ✗——**LLM 不参与 ✗ 判定**（不是 LLM 说"失败了"，是程序检测事件字段）

**同一场景的不同失败形态（三条通道对照）**：

| 失败形态 | 谁判定 | UI |
|---------|--------|-----|
| 工具调用错误（`isError`） | 程序（事件字段检测） | ✗ 卡片 |
| 用户取消（Esc） | 程序（取消事件） | ⊘ / Interrupted by user |
| 命令非法（/bad） | 程序（invalid 意图） | 状态行 Error |
| 语义失败（任务结果不对，如漏检报错） | LLM（消息里自己说） | 无 ✗，普通消息 |

**启示**：确定性信号（✗/⊘/状态行）= 程序管（字段检测）；语义成败 = LLM 管（消息汇报）。**程序不渲染 LLM 的语义判断**（LLM 可能幻觉"成功了"——✗ 只认 `isError` 字段）；**LLM 不参与程序的状态判定**（失败检测是事件字段，不是 LLM 说的）——这就是"确定性工程 × Agent 混合驱动"在状态/UI 层的具体体现。

---

## 8. 真实案例：`✗ Ran a command`（wire 日志实证）

按时间顺序，这条 ✗ 从触发到出现的完整过程：

**① 工具如何触发**：用户说"或许应该记录在 agent runtime 的 readme 里面 按规范来"（触发源）→ AI 收到后决定"看 agent runtime 相关 README 现状"（第 950 轮）→ AI 决定要跑一条命令看看 README

**② 如何检索工具（使用前）**：kimi 每次请求都把可用工具集提供给 AI（Bash/Read/Edit/Write/Grep/Find/Ls 等内置工具，含名字 + 参数说明）→ AI 判断"这个任务要跑 shell 命令"→ 从工具集中**选中 Bash** → 生成调用：

```json
tool.call:
  name: "Bash"
  toolCallId: "call_00_Z0CzkXTIPL90BWhK5byk3230"
  command: "cd /d/learn/mypi && echo \"=== src/compaction/README.md ===\" && head -30 src/compaction/README.md && echo \"\" && echo \"=== src/ 下 README ===\" && ls src/*.md src/*/README.md 2>/dev/null && echo \"\" && echo \"=== compaction README 行数 ===\" && wc -l src/compaction/README.md"
```

**③ 使用工具之后如何确定性意图分发**：调用请求发出 → kimi **按工具名确定性地分发**给 Bash 执行（程序分发，不是 LLM 判断"该不该跑"）→ Bash 启动 shell 跑命令

**④ 如何返回码 2**：命令执行：cd/echo/head 成功 → `ls src/*.md src/*/README.md`：
- `src/*/README.md` → **匹配到了 9 个**（正常列出）
- `src/*.md` → **一个文件都没有**（src 顶层没有 .md）→ ls 对不存在的路径报"无法访问"
- 虽然 `2>/dev/null` 把错误提示吞了、虽然一部分成功列出来了，**ls 只要有一个参数无效，整体退出码就是 2**（ls 的约定：0=全成功、1=小问题、2=严重问题/无法访问）

**⑤ 使用工具如何失败**：退出码非零 → Bash 工具判定失败，`tool.result` 标记：

```json
tool.result:
  isError: true          ← 前端 ✗ 就是读这个字段！
  output 尾部: "=== src/ 下 README ===
     src/agent-profiles/README.md
     src/cli-harness/README.md
     ...（9 个 README 都列出来了）
     Command failed with exit code: 2."   ← 但命令整体失败
```

→ 结果传到前端，前端读 `isError: true` → "Ran a command" 卡片画红 ✗

**一句话**：用户触发 → AI 检索并选中 Bash → 确定性分发执行 → ls 无匹配退出码 2 → `isError: true` → 前端 `✗ Ran a command`。

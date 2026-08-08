# Postmortem: Slash 命令机制（容器模型交互）+ 启动提示

> 场景: 复盘 slash 命令机制（/fork /resume /new /help）与启动提示的开发过程

> 日期: 2026-08-02
> 模块: 交互层（src/slash-commands.ts + src/index.ts + src/tui/index.ts + src/agent.ts）
> 工作流: spec → design → plan → implement → verify

## 做了什么

容器模型（agent = 自包含会话容器）之前只能"启动时自动恢复 + CLI `memory fork`"交互，用户在会话内无法开新窗口/切换窗口。本轮实现会话内 `/` 命令体系：

| 命令 | 语义 |
|------|------|
| `/fork` | 当前容器深拷贝（wire + engram 快照，零共享），热切换过去 |
| `/new` | 创建空容器，热切换过去 |
| `/resume` | 列出同 workspace 容器，选一个热切换 |
| `/help` | 打印命令表 |
| 启动提示 | 启动时区分"已自动恢复 agent X（上次活跃）" vs "已创建新 agent X" |

实现要点：`src/slash-commands.ts`（解析 + helpText）、`Agent.updateSystemPrompt()`（切换容器换 engram）、`src/index.ts` 热切换 `switchContainer()`（重建 session + prompt + hookBridge/compatDispatcher + currentAgentId）、`tui.onSystemMessage()`（`[system]` 前缀显示）。fork 复制逻辑内联在 index.ts（不 import built-in-cli）。

## 自检结果

| 检查项 | 结果 |
|--------|------|
| check 17 项 | ✅ 17 通过 0 错误 0 警告 |
| typecheck | ✅ 干净 |
| 全量测试 | ✅ 16 组全绿（slash-commands 5/5） |
| 端到端脚本（fork 复制/隔离、resume 最近活跃、help） | ✅ 全过 |
| 三件套（spec/design/plan） | ✅ 完成，plan 标记完成 |

## 发现的问题

1. **TS6059 跨目录 import**：fork 最初想复用 built-in-cli 的复制逻辑，但 tsconfig `rootDir = src/` 禁止 src import built-in-cli 下文件——fork 复制逻辑内联进 index.ts（agent 目录 wire/engram 复制仅 10 行），避免引入 CLI 依赖
2. **`/resume` 选择模式未真实 TUI 测过**：临时替换 `tui.onSubmit` 收编号的模式只在端到端脚本验证了容器语义，真实 TUI 交互（`[system]` 列表显示 + 编号输入）需真实运行 mypi 才能确认——需要 LLM API key，未测
3. **启动提示此前缺失**：`mypi` 启动静默恢复，用户不知道当前身份来源是"自动恢复"还是"新建"，误以为每次都是新会话——本轮补打印区分两条路径

## 改进措施

1. **模块边界按 tsconfig 实际约束走**：src 依赖 built-in-cli 会报 TS6059——跨目录复用先查 tsconfig rootDir，避免设计文档写了、实现被迫内联
2. **TUI 交互分支的测试盲区**：`onSubmit` 临时替换这类交互态，端到端脚本覆盖不到——后续考虑给 tui 交互加可注入的伪输入流，或至少在 plan 完成定义里标注"需真实验证"的项

## 经验

- **slash 作为容器模型的用户入口**：容器（fork/resume）语义先定好（用户在"fork 之后两窗口互不影响"上反复确认），命令只是把语义映射成用户语言——语义对了，交互层实现自然薄
- **启动提示让"恢复 vs 新建"显式化**：一行 console.log 消除了用户对身份来源的困惑，配合 slash 机制形成完整交互闭环（自动恢复 → 看提示 → 想开新窗口手动 /fork）
- **进程内热切换**：不退出 mypi 完成容器切换（重建 session/prompt/bridge），比"退出重进"体验好，且 wire 已 append 的内容天然保留——"暂停保存"语义零额外成本

# mermaid 渲染检测失败：预览未打开，小脑滚动源码区 6 分钟

> 创建日期: 2026-08-08 01:30
> 场景: e2e-supervision 端到端验证（goal：检测 0154 文档 mermaid 渲染错误，errHits 非空）——小脑执行 workflow v7 后结论 errHits 空，大脑验收不通过陷入迭代循环

## 现象

- 小脑（壳内 ACPAgent，会话 14799caa）执行 workflow v7：**379 事件、finished（01:56:12）**，结论"渲染正常，errHits 空"
- 大脑（33f569f8）450 次 cu_get_events 轮询 + 6 次 cu_review，因验收（errHits 非空）不满足持续迭代——**表象"迟迟完成不了"**
- 用户肉眼观测屏幕：**mermaid 显示为原文本（源码块），从未进入预览渲染**；小脑一直在源码区来回滚动

## 根因

1. **预览从未真正打开**：hotkey 注入不可靠——01:43:56 Ctrl+P 未生效（窗口标题不变）、01:46:23 Ctrl+Shift+V 可能同样未生效（或焦点错）、01:49:11 返回 `ERR_SCREEN_MCP_KEY: 无法发送按键`。VS Code 快捷键依赖焦点在编辑器内，按键注入时焦点不对 → 快捷键无效
2. **小脑无"预览已渲染"的前置强确认**：workflow 阶段 C 要求感知确认预览内容，但小脑未确认到"mermaid 已渲染"（原文本 ≠ 渲染），继续执行阶段 D
3. **阶段 D 在源码区滚动检测**：源码区 ```mermaid 块不渲染、不显示 Parse error——**无效检测**。小脑 01:49-01:55 在源码区（带行号）滚动 6 分钟看 mermaid 原文本，01:55:55 才切预览区、只看 1 帧就 finished
4. 结论 errHits 空 → 大脑验收不通过 → 复盘迭代循环

## 证据

- check-mermaid 脚本：0154 文档第 212 行 Parse error（ground truth 有效，`{id}` 花括号触发）
- 小脑 screen_window_title 01:46:09：`2026-08-03-0154-openhands-agent-sdk.md`（目标文档已打开 ✅）
- 小脑 hotkey 序列：01:43:56 ctrl,p → 01:44:38 ctrl,z（撤销 type 误入）→ 01:46:23 ctrl,shift,v → 01:49:11 失败（ERR_SCREEN_MCP_KEY）
- 小脑 01:49-01:55 感知：region 500,100 带行号文本（源码区），章节 1→13 章滚动，无 Parse error

## 预防（分流）

- 🔒 check：无法静态检查（运行时屏幕问题）
- 📖 workflow 阶段 D 修订（高优先级）：**检测前先确认预览已渲染**——感知到 mermaid 图（非源码文本）才继续；预览 pane 滚动到 mermaid 图位置（x:1900 区域）再判定
- 📖 screen 工具面 hotkey 可靠性（工具层）：按键注入前确认焦点/重试/失败 fallback（菜单点击等）——登记为工具增强候选
- 📖 workflow 阶段 B/C 的 hotkey 确认逻辑（坑 8 复发）：Ctrl+P 失效已有确认逻辑，Ctrl+Shift+V 同样需要"预览已渲染"确认

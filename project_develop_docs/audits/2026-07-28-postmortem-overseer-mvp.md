# Postmortem: Overseer MVP — 自监督 Hook 实现
> 场景: 复盘 Overseer MVP 自监督 Hook 的实现过程

> 时间：2026-07-28
> 工作流：vibe-implement
> 实施人：implementer

## 做了什么

基于已有的 spec 和 design，实现了 Overseer MVP：
- `user_data/overseer/corrections/` — 纠正记录存储目录 + 示例文件
- `hooks/overseer-hook.mjs` — 三层检测：关键词匹配 + heuristic drift + LLM 语义偏移
- `hooks/overseer/install.mjs` — Kimi Code 自动安装脚本
- AGENTS.md 项目结构更新

## 自检结果

| 检查项 | 结果 | 说明 |
|--------|------|------|
| AGENTS.md 更新 | ✅ | 添加了 user_data/overseer/ 和 hooks/overseer/ |
| README 更新 | ❌ | MVP 阶段暂无项目 README 更新（hooks/overseer/ 缺少内部 README） |
| spec/design 一致 | ✅ | 此前已更新 |
| 测试覆盖 | ❌ | MVP 未写测试，仅手工验证 |
| package.json 依赖 | ✅ | 纯 Node.js stdlib，无新增依赖 |

## 发现的问题

### 🔴 硬编码路径（违反规范 5.3）

安装说明和 hook 注释中写了 `D:/learn/mypi/hooks/overseer-hook.mjs`。

**根因：** 写安装说明时顺手抄了当前工作路径，没有意识到这是硬编码。不是不知道规范，是"顺手"的习惯性动作。

**修复：** 改为安装到 `~/.kimi-code/hooks/overseer.mjs`，创建 install.mjs 自动脚本，路径转为正斜杠避免 TOML 转义问题。

### 🟡 跳过 Plan 阶段

从 Design 直接跳到 Implement，虽然 vibe-implement 允许省 Plan，但自检清单没跑完就以为做完了。

**根因：** 自检是软性的——没人拦着我跳过。需要强制反省机制。

**修复：** 此 postmortem 即为第一次强制反省。同时更新了所有 workflow，在最后加入写 postmortem 的硬性步骤。

### 🟡 TOML 路径转义

install.mjs 用 Node.js `join()` 生成的 Windows 反斜杠路径直接写入 TOML，导致 `\U`、`\1` 等非法转义序列。

**根因：** Windows 路径分隔符与 TOML 字符串转义冲突。Node.js `path.join()` 返回反斜杠，TOML 基本字符串中反斜杠是转义符。

**修复：** install.mjs 加入 `toTomlPath()` 转为正斜杠。

## 改进措施

1. **所有路径必须用 env var 或相对路径**，实现中写路径时默念"规范 5.3"
2. **工作流最后一步强制产出一个文件**（postmortem），自检后再过一遍这个文件才算完成
3. **Windows 路径写入 TOML 时必须转正斜杠**

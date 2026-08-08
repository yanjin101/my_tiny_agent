# Postmortem: project-check 模块开发
> 场景: 复盘 project-check 模块的开发过程

> 日期: 2026-07-31
> 模块: project-check (npm run check)
> 工作流: vibe-spec-driven

## 回顾

开发了 `src/check/` 模块，实现了 `npm run check` 命令，用于在代码层面自动验证 AGENTS.md 和模块开发规范.md 中定义的项目结构规范。

### 做了什么

| 阶段 | 产出 | 状态 |
|------|------|------|
| Spec | `specs/check.md` | ✅ |
| Design | `designs/check.md` | ✅ |
| Plan | `plans/phase1-check.md` | ✅ |
| Implement | `src/check/` (types, formats, checkers, runner, CLI) | ✅ |
| Verify | 三种输出模式验证通过 | ✅ |

### 检查项覆盖

| # | 检查项 | 严重度 | 结果 |
|---|--------|--------|------|
| 1 | 根目录白名单 | error/warning | ✅ 通过 |
| 2 | src/{module}/types.ts | error | ⚠️ 检出 5 个缺失 |
| 3 | src/{module}/README.md | warning | ⚠️ 检出 6 个缺失 |
| 4 | hooks/{name}/hook.md | error | ✅ 通过 |
| 5 | 工具命名规范 | error | ✅ 通过 |

### 遇到的决策

1. **formats/text.ts 是否多余？** 最初觉得过度设计想合并到 runner，讨论后确认分离是合理的——checker 只管产出 Diagnostic，formats/ 负责渲染，职责清晰
2. **零第三方依赖** — 只用了 Node.js 内置 fs/path，没有引入任何 npm 包，符合"轻量"原则

## 经验

- eve 的 discover 系统（`classifyAgentRootEntry` 穷举 + `TOOL_SLUG_PATTERN` 正则 + structured diagnostics）是一个很好的模式参考
- 格式与逻辑分离（format + checker）让新增检查项非常干净——只加文件 + 注册一行
- 这次直接按 spec → design → plan → implement 走，没有返工

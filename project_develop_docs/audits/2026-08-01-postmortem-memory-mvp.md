# Postmortem: memory 模块（agent 主键架构 MVP）
> 场景: 复盘 memory 模块 agent 主键架构 MVP 的开发过程

> 日期: 2026-08-01
> 模块: memory（src/memory/ + built-in-cli/memory/）
> 工作流: vibe-spec-driven

## 回顾

开发了 agent 主键记忆架构 MVP：session 数据库（node:sqlite）+ 恢复入口 + engram 记忆痕 + fork agent 管理 CLI。从"wire/session 平铺"演进为 agent 主键模型（agent=生命、workspace=环境、session=工作记忆、engram=经历概况）。

### 做了什么

| 阶段 | 产出 | 状态 |
|------|------|------|
| Spec | `specs/memory.md`（重写为 agent 主键架构） | ✅ |
| Design | `designs/memory/architecture.md` + `short-term.md`（评审 2 轮 + 8 点反馈吸收） | ✅ |
| Plan | `plans/memory.md`（重写，MVP 8 步） | ✅ |
| Implement | `src/memory/`：agent-store / session-db / engram-store + 恢复入口 + memory CLI | ✅ |
| Verify | 测试 3 套件 + typecheck + check 14 项 + 冒烟 | ✅ |

### 交付文件

- `src/memory/agent-store.ts` — agents/ 扫描 + meta 读写（最近活跃恢复）
- `src/memory/session-db.ts` — node:sqlite（events/state 表 + 15 轮窗口还原）
- `src/memory/engram-store.ts` — engram 记忆痕读写
- `src/memory/MemoryStore.ts` — 旧接口迁移（委托 EngramStore）
- `built-in-cli/memory/` — agent 管理 CLI（fork/list/switch）
- `src/index.ts` — 恢复入口 + 事件双写 + 旧记忆迁移

### 关键决策

1. **engram 语义修正**：MVP 从"直接注入 session 全量历史（占位）"改为"空 engram + 手动写入（写入才是承诺）"——engram 是凝合后的概况（有界），不是流水账（无界）
2. **wire 为主，db 从**：wire.jsonl 是唯一事实源，session.db 是其派生查询面（db 可从 wire 重建，写失败降级只写 wire）——双写一致性语义简单化
3. **粒度术语统一**：run（交互级）/ round（迭代级）/ record（事件级）三层模型（研究报告实证 kimi code wire 是事件级），turn 一词避用——并落地为 `term-consistency` 检查项（check 第 14 项）
4. **存储可插拔**：`MemoryStorage` 接口（SessionStore + EngramStore），默认本地、数据不出本机（开源项目隐私安全）
5. **fork 快照**：子 agent 复制父 engram 快照（前提冻结），不做活引用；恢复默认最近活跃

### 遇到的问题

1. **JS 模板字符串 `\|` 陷阱**：测试里豁免正则 `\|` 实际是 `|`（`\` 被丢弃），导致术语表解析 bug——用 `\\|` 修复（真实文件不受影响）
2. **sqlite 返回类型**：`db.all()` 返回 `SQLOutputValue[]`，转 `EventRow[]` 需 `as unknown as` 双重断言
3. **tool_call 窗口还原**：初始实现把 tool_call 挂到后面的 assistant 消息，实际应生成独立 assistant 消息（content null + tool_calls）——修复后单 tool_call 链完整还原
4. **term-consistency 落地被真实文档打脸**：29 个误报逼出三层豁免体系（内置引号/路径豁免 + 豁免上下文列 + 作用域收窄），并抓到 short-term.md 6 处漏改的旧术语

## 自检结果（合规检查，explore 子 Agent）

| 检查项 | 结果 |
|--------|------|
| spec→design→plan 时序 | ✅ spec(07-31) < design(08-01) < plan(08-01 20:30) |
| plan 8 步兑现 | ✅ 全部实现（含 baseline 清理） |
| 验证闭环 | ✅ npm test / typecheck / check 14 项 0 错误 |
| AGENTS.md 同步 | ✅ 结构树已更新（src/memory + built-in-cli/memory） |
| 🔴 memory_append 注册 | ❌ 初始未注册（复发坑）→ **已修复**（createTools() 注册） |
| 🔴 CLI 命令名一致 | ❌ 文档写 `mypi fork`、实现是 `memory fork` → **已修复**（文档统一 + package.json script） |
| 🟡 迁移测试 | ❌ 零覆盖 → **已修复**（migrateLegacyEngram 4 测试，含目录创建 bug 修复） |
| 🟡 MemoryStorage 接口 | ❌ 只有拆分接口 → **已修复**（types.ts 补组合接口） |

## 改进措施

1. **工具注册闭环**：`src/index.ts` createTools() 注册后必须确认——`memory_append` 是第二次踩坑（2026-07-30 postmortem 已记录），下次新增工具先查 createTools()
2. **CLI 命令名以实现为准**：文档写命令名后实现前对齐——`mypi fork` 与 `memory fork` 分叉源于设计定名未在实现时校正，命令名统一为 `memory fork/list/switch`（与 check/teach 独立 CLI 模式一致）
3. **迁移类逻辑先建目录再写**：migrateLegacyEngram 的 ENOENT bug——文件写入类函数需防御性 mkdir（EngramStore.append 有，迁移函数漏了）
4. **postmortem 模板对齐**：audits/README 要求"自检结果表 + 分级待修"，本轮补上；后续 postmortem 直接按模板写

## 经验

- **领域知识翻译层**：术语表是知识资产（人/agent/check 共享），check 只是消费层——术语知识更新一处，check 规则/文档/agent 规范同步生效
- **node:sqlite 零依赖**：Node 24 内置 DatabaseSync 满足需求，不需要 better-sqlite3
- **恢复降级链**：窗口 → wire 全量 → 空启动，每层降级都保留数据可用性
- **闭环验证价值**：`npm run check` 在新写的 plan 里当场拦下"turn 级刷新"裸用——程序强制 vs 自觉的差异

## 遗留

- `state_update` 工具（state 表接口就绪，工具接入第二步）
- 多 tool_calls 窗口还原（Roadmap 并行还原）
- dream 凝合 / 遗忘机制 / 记忆召回（FTS）——design Roadmap

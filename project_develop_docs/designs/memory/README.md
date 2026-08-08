# designs/memory — 记忆架构设计

> 创建日期: 2026-08-01
> 场景: memory design 文档过多（5 份平铺），整理为子目录分层——架构主文档 + 子模块

## 职责

mypi 记忆系统的设计文档。核心模型：**agent 主键 + workspace/session/engram 分层**（agent=生命、workspace=环境、session=工作记忆数据库、engram=经历概况）。

## 文档索引

| 文档 | 内容 |
|------|------|
| `architecture.md` | **架构定稿**：本体论、命名、存储模型、engram/session/state 语义、fork 继承、MVP、Roadmap |
| `short-term.md` | 会话内记忆（Runtime Context / Compaction / Session Persistence）——session 工作记忆的机制基础 |

## 写入时机

- 记忆架构演进（分层/语义变化）→ 更新 `architecture.md`
- 会话内记忆机制（压缩/窗口/恢复）细节 → 更新 `short-term.md`
- 新子模块（如 session 数据库表设计、fork 实现）独立成文件时，在本 README 登记

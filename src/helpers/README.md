# helpers

通用工具函数——与具体业务无关的共享辅助逻辑。

## 是什么

跨模块复用的工具函数集合。**当前为空模块骨架**（`getProjectRoot` 已于 2026-08-12 归档——plan 36 死代码处置：plan 03 改 `process.cwd()` 后零消费方，代码移 `project_develop_docs/archive/2026-08-12-dead-code/`）。

## 目录

```
src/helpers/
├── types.ts   ← 函数签名类型单一事实源（目前仅 ProjectRootResolver，随实现归档后暂无消费方）
└── (待新增实现)
```

## 约定

- 新增与具体业务无关的辅助函数放这里（先 `types.ts` 声明类型，再实现）
- 与某个模块强相关的辅助逻辑放对应模块内部，不放 helpers
- 复用已归档 helper：从 `project_develop_docs/archive/2026-08-12-dead-code/` 取回，勿从零重写

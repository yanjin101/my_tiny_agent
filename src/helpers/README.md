# helpers

通用工具函数——与具体业务无关的共享辅助逻辑。

## 是什么

跨模块复用的工具函数集合。目前仅一个：

- `getProjectRoot(cwd?)` — ⚠️ 零消费方（2026-08-12 死代码审查确认：plan 03 改 `process.cwd()` 后无调用方；README 原"如 memory-append 使用"不实）——待归档

## 目录

```
src/helpers/
├── types.ts   ← ProjectRootResolver 函数签名类型
└── project.ts ← getProjectRoot 实现
```

## 约定

- 新增与具体业务无关的辅助函数放这里（先 `types.ts` 声明类型，再实现）
- 与某个模块强相关的辅助逻辑放对应模块内部，不放 helpers

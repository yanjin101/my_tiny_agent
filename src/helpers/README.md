# helpers

通用工具函数——与具体业务无关的共享辅助逻辑。

## 是什么

跨模块复用的工具函数集合。目前仅一个：

- `getProjectRoot(cwd?)` — 从当前目录向上查找项目根（含 `AGENTS.md` 的目录），供需要定位项目根的工具（如 memory-append）使用。

## 目录

```
src/helpers/
├── types.ts   ← ProjectRootResolver 函数签名类型
└── project.ts ← getProjectRoot 实现
```

## 约定

- 新增与具体业务无关的辅助函数放这里（先 `types.ts` 声明类型，再实现）
- 与某个模块强相关的辅助逻辑放对应模块内部，不放 helpers

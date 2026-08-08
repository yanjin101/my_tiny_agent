# Helpers 模块设计
> 创建日期: 2026-07-31 11:50
> 场景: 补配套 design（helpers 模块设计说明）

## 设计要点

- **单一职责**：每个辅助函数一个文件（project.ts），类型在 types.ts 声明
- **平台无关**：不涉及操作系统特定调用
- **文件系统探测**：getProjectRoot 用 `AGENTS.md` 作为项目根标记（与 mypi 约定一致）

## 文件

```
src/helpers/
├── types.ts   ← ProjectRootResolver
└── project.ts ← getProjectRoot 实现
```

## 演进

新增通用辅助函数时：先扩展 `types.ts` 声明签名，再在对应文件实现，最后在 README 登记。

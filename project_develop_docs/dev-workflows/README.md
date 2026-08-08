# Dev Workflows — Profile 编排工作流

## 定位

`profiles/roles/` 定义了每个角色的职责和能力（积木）。
`dev-workflows/` 定义如何将这些角色编排成完整的工作流（图纸）。

一个 workflow = 一个场景 + 一组按顺序执行的 profile + 角色间的交接方式。

## 与 profiles/ 的关系

```
profiles/（积木）             dev-workflows/（图纸）
├── researcher                 ├── vibe-implement.md（一键实现）
├── spec-writer                ├── vibe-spec-driven.md（需求驱动）
├── designer                   ├── vibe-design-first.md（设计先行）
├── implementer                └── vibe-quick-fix.md（快速修复）
└── verifier
```

## 通用原则

1. **串行执行** — 每个 worker 完成后，产出物交给下一个 worker 作为输入
2. **角色即约束** — 每个 worker 使用对应的 profile，物理上只能使用 profile 允许的工具
3. **最少环节** — 能 2 步完成不走 4 步。按场景选择最简 workflow
4. **闭环验证** — 最后一个 worker 必须是 verifier，确保结果可验证
5. **强制反省** — 每条 workflow 最后必须写 Postmortem 到 `audits/`，产出物是硬性要求，不能跳过
6. **强制审查** — implementer 完成代码后、verifier 验证前，必须加载 `code-review` skill 审查本次新增/修改代码（5 支柱框架，🔴🟡💭 分级）；🔴 修复后才可进入验证，🟡/💭 在 audits/ 留痕追踪

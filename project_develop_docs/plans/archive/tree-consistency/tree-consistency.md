# Plan: 实现 tree-consistency 检查项

> 创建日期: 2026-08-01 00:45
> 场景: 实现 specs/tree-consistency.md + designs/tree-consistency.md，把 AGENTS.md 结构树腐化检测做成 check 第 8 项

## 变更范围

新增：
```
built-in-cli/check/src/checkers/tree-consistency.ts   — parseTreePaths 纯函数 + treeConsistencyChecker
```

修改：
- `built-in-cli/check/src/config.ts` — `CheckConfig.checks` 加 `treeConsistency` 字段
- `built-in-cli/check/src/runner.ts` — CHECKERS 注册 + isCheckEnabled 映射
- `built-in-cli/check/default-config.json` — 加 `checks.treeConsistency`（files/requiredPaths/ignorePaths/severity）
- 测试文件（check 测试所在位置，沿用现有测试模式）
- `built-in-cli/check/README.md` — 检查项表加一行 + 必画清单说明
- `AGENTS.md` — 硬规则表登记 `tree-consistency` 🔒

## 实现步骤

1. **config.ts**：`CheckConfig["checks"]` 加 `treeConsistency: { enabled, files, requiredPaths, ignorePaths, severity }`
2. **tree-consistency.ts**：
   - `parseTreePaths(fileName, content): string[]` — 纯函数，围栏代码块 + 行正则 `^((?:│\s{3}| {4})*)(├──|└──)\s*(.+)$` + 栈合并 + 注释剥离（`←` / 双空格）+ 通配符豁免
   - `treeConsistencyChecker.check(rootDir, config)` — 读 `files` 各文档 → 解析路径 → 存在性检查（跳过树根/通配符/ignorePaths）→ 必画清单比对 → 产出 `TREE_PATH_MISSING` / `TREE_ENTRY_MISSING` 诊断
3. **runner.ts**：导入 + CHECKERS 数组 + `isCheckEnabled` 加 `"tree-consistency": "treeConsistency"`
4. **default-config.json**：启用，`files: ["AGENTS.md"]`，`requiredPaths: ["coderead", ".mypi"]`，`ignorePaths: ["node_modules"]`，`severity: "error"`
5. **测试**：parseTreePaths（深度合并/注释剥离/通配符/占位跳过）+ check（存在性命中/必画缺失/豁免/severity 降级）
6. **文档**：check README 检查项表 + 必画清单登记说明；AGENTS.md 硬规则表加行
7. **验证**：`npm run check` 8 项通过零新增诊断；typecheck + test；临时腐化用例（树写坏一条路径）→ 必须报 `TREE_PATH_MISSING`

## 验收标准

- [ ] `npm run check` 输出 8 项检查，tree-consistency 通过
- [ ] mypi 自身 AGENTS.md 树零诊断（src/tools 修复后）
- [ ] 腐化回归：树中写不存在的路径 → error `TREE_PATH_MISSING`
- [ ] 必画回归：删掉树中 `coderead` 条目 → error `TREE_ENTRY_MISSING`
- [ ] typecheck + test 全绿

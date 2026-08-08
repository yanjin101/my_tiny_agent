# tree-consistency 检查项规格

> 创建日期: 2026-08-01 00:31
> 场景: AGENTS.md/README 中的项目结构树人工维护，代码一变更就腐化（src/tools 已重构为 builtins/ 分组，树还画着扁平工具列表）；把"树中路径必须真实存在"从靠自觉变成程序强制

## 业务场景

AGENTS.md 的项目结构树是给 agent 的导航地图，但它是人工维护的，代码结构一变就过期。树腐化会让 agent 按图导航走错路径（实例：树写 `src/tools/bash.ts`，实际文件在 `src/tools/builtins/filesystem/`）。

目标：check 新增 `tree-consistency` 检查项，双向程序化保证：

- **存在性**：树中出现的路径必须真实存在（防"写了不存在的文件"）
- **必画清单**：配置登记的关键路径必须出现在树里（防"存在但漏画"）

文档腐化由此从 📖 靠自觉升级为 🔒 程序强制（AGENTS.md 书写原则 8"树是导航，不是事实源"）。

## 约束

- 零第三方运行时依赖（只用 Node.js 内置 API）
- 只读检查，不修改任何文件
- 树是**示意性**的：不要求覆盖全部真实目录（根白名单文件如 config.toml 故意不画），只要求"画了的必须真实" + "必画清单必须画了"
- 解析范围：配置指定文档（如 `AGENTS.md`）中的 ``` 代码块缩进树
- 通配符条目（如 `courses/{topic}/`）不参与存在性检查
- 树外内容（`>` 注释、正文）不在解析范围

## 接口定义

配置（`project_develop_docs/specs/project/check.config.json` 的 `checks.treeConsistency`）：

```jsonc
"treeConsistency": {
  "enabled": true,
  "files": ["AGENTS.md"],              // 扫描哪些文档中的树
  "requiredPaths": ["coderead", ".mypi"],  // 必画清单：必须出现在树里的路径（防漏画）
  "ignorePaths": ["node_modules"],     // 树里出现也不检查的路径
  "severity": "error"                  // 违规严重度
}
```

诊断码：

| 码 | 触发 | 说明 |
|----|------|------|
| `TREE_PATH_MISSING` | 树中出现的路径在文件系统不存在 | 存在性违反 |
| `TREE_ENTRY_MISSING` | 必画清单中的路径没出现在树里 | 必画违反 |

## 成功标准

- [ ] 树中每条路径都真实存在时，无诊断
- [ ] 树中出现不存在的路径（如 `src/tools/bash.ts`）→ `TREE_PATH_MISSING` error
- [ ] 必画清单里的路径不在树中 → `TREE_ENTRY_MISSING` error
- [ ] 通配符路径（`courses/{topic}/`）被豁免，不报错
- [ ] 支持配置 `files` 指定多文档、`requiredPaths` 必画清单、`ignorePaths` 豁免
- [ ] `npm run check` 包含该检查项（mypi 默认配置启用）

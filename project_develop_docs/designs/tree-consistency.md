# tree-consistency 检查项设计

> 创建日期: 2026-08-01 00:40
> 场景: 实现 specs/tree-consistency.md，把 AGENTS.md/README 结构树的腐化检测做成 check 程序化检查项

## 架构

```
src/checkers/tree-consistency.ts
├── parseTreePaths(filePath, content)   → string[]   // 树解析器（纯函数，可单测）
├── check()                             → CheckResult // 存在性 + 必画清单
```

解析器与检查逻辑分离：`parseTreePaths` 是纯函数（输入文件内容，输出规范化路径列表），便于单测；`check` 负责文件读取、文件系统比对、产出诊断。

## 树解析器

### 输入：``` 围栏代码块内的缩进树行

```
mypi/
├── bin/                    ← 运行时基础设施
│   ├── cli.js              CLI 入口
│   └── raw-text-loader.mjs
├── src/                    ← 核心代码
│   ├── tools/             工具系统（builtins/ 按域分组）
```

### 行解析规则

每行形态：`<前缀><连接符><名称><注释>`，用正则提取：

```ts
/^((?:│\s{3}| {4})*)(├──|└──)\s*(.+)$/
```

| 部分 | 规则 |
|------|------|
| 前缀 | `│   `（父级）或 `    `（空级）的 4 字符重复；深度 = 前缀中 `│` 个数 + 1 |
| 连接符 | `├──` 或 `└──`，后接空格 |
| 名称 | 路径片段，可能带 `/` 结尾 |
| 注释 | 名称后第一个 `←` 之后全部剥离；无 `←` 时，名称后连续空格 + 说明文字剥离（名称与注释间 ≥2 空格） |

### 路径合并（栈算法）

- 深度 = 前缀中 `│` 计数 + 1（树根 `mypi/` 为深度 0）
- 维护 `stack: string[]`：当前深度的祖先路径片段
- 新行深度 d：`stack.length = d`（弹掉更深条目），`stack.push(name)`
- 完整路径 = `stack.join("/")` 去尾部 `/`

### 豁免规则（不参与存在性检查）

| 情况 | 处理 |
|------|------|
| 树根行（深度 0，如 `mypi/`） | 代表项目根，跳过 |
| 路径含 `{` 或 `}`（如 `courses/{topic}/`） | 通配符占位，跳过 |
| 命中 `ignorePaths` 前缀（如 `node_modules`） | 跳过 |
| 深度 > 0 但名称以 `(` 开头（文档占位说明，如旧版 `cli-harness/ (docs)`） | 跳过 |

## 存在性检查

- 基准：`rootDir`（项目根）
- 每条解析路径 `p`：`existsSync(join(rootDir, p))` 为 false → 诊断 `TREE_PATH_MISSING`
- 诊断含 `sourcePath`（指向树所在文件）与 `docRef`

## 必画清单检查

- 配置 `requiredPaths: string[]`（如 `["coderead", ".mypi"]`，防历史漏画复发）
- 规范化：去首尾 `/`、去尾部 `/`
- 解析出的路径集合（同样规范化）不含某必画路径 → 诊断 `TREE_ENTRY_MISSING`
- 精确匹配（不做前缀匹配）：必画路径必须作为独立树条目出现

## 配置与注册

### config.ts（CheckConfig.checks 加字段）

```ts
treeConsistency: {
  enabled: boolean;
  files: string[];        // 扫描哪些文档（相对 rootDir）
  requiredPaths: string[]; // 必画清单
  ignorePaths: string[];   // 存在性豁免前缀
  severity: "error" | "warning";
};
```

### default-config.json

```jsonc
"treeConsistency": {
  "enabled": true,
  "files": ["AGENTS.md"],
  "requiredPaths": ["src/tools/builtins", "coderead"],
  "ignorePaths": ["node_modules"],
  "severity": "error"
}
```

> `requiredPaths` 初始只登记 2 个"已验证真实存在"的路径（`src/tools/builtins`、`coderead`），后续按需追加，不搞全量必画（树是示意性的）。

### runner.ts

- `CHECKERS` 数组加 `treeConsistencyChecker`
- `isCheckEnabled` 映射加 `"tree-consistency": "treeConsistency"`

## 边界情况

| 场景 | 行为 |
|------|------|
| 文档无 ``` 围栏代码块 | 解析 0 条路径，无诊断（仅必画清单可能报） |
| 树条目是目录带 `/` 或文件不带 `/` | 统一存在性检查，不区分类型 |
| 多 `files`（如 AGENTS.md + README.md） | 每个文件独立解析，路径集合合并 |
| 必画路径存在于树中但文件系统不存在 | 存在性报错（先修树或先建目录） |
| severity 配置为 warning | 所有诊断降级为 warning，`passed` 不受影响 |

## 验证策略

- 单测：`parseTreePaths`（深度合并/注释剥离/通配符）+ 完整 checker（存在性/必画/豁免）
- 自检：`npm run check` 启用后，mypi 自身树（含刚修的 src/tools）必须零诊断
- 回归：故意写坏一条树路径 → check 必须报 `TREE_PATH_MISSING`

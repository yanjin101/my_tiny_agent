# find

查找文件（纯 Node.js 递归遍历，遵循 .gitignore）。

## 用法

find({ pattern: "<文件名模式>", path?: "<路径>", limit?: <数字> })

## 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| pattern | string | 是 | 文件名模式，支持基础 glob：\*.ts, \*\*/\*.json, 文件名全匹配 |
| path | string | 否 | 搜索路径（默认当前目录 .） |
| limit | number | 否 | 最大结果数（默认 100） |

## 示例

- find({ pattern: "*.ts" })
- find({ pattern: "**/*.json", path: "src" })
- find({ pattern: "README.md" })
- find({ pattern: "*.test.ts", limit: 20 })

## 输出格式

每行一个文件路径。目录以 `/` 结尾。

## 错误信息

- 无匹配 → "在 <路径> 中未找到匹配: <模式>"
- 路径不是目录 → "路径不是目录: ..."
- 路径不存在 → "查找失败: ..."

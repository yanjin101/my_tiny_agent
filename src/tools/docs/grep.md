# grep

在文件中搜索文本（纯 Node.js 递归搜索目录，遵循 .gitignore）。

## 用法

grep({ pattern: "<正则>", path?: "<路径>", glob?: "<后缀>", ignoreCase?: <布尔>, limit?: <数字> })

## 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| pattern | string | 是 | 搜索模式（正则表达式） |
| path | string | 否 | 搜索路径（默认当前目录 .） |
| glob | string | 否 | 文件后缀过滤，如 .ts |
| ignoreCase | boolean | 否 | 是否忽略大小写（默认 false） |
| limit | number | 否 | 最大结果数（默认 50） |

## 示例

- grep({ pattern: "TODO" })
- grep({ pattern: "function", glob: ".ts" })
- grep({ pattern: "error", path: "src", ignoreCase: true })
- grep({ pattern: "class.*Handler", limit: 10 })

## 输出格式

每行：`<文件路径>:<行号>: <匹配行内容>`

## 错误信息

- 无匹配 → "在 <路径> 中未找到匹配: <模式>"
- 路径不存在 → "搜索失败: ... 不存在"
- 正则无效 → "搜索失败: ... 无效的正则表达式"

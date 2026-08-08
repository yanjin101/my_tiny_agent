# edit

编辑文件：精确替换文本。

## 用法

edit({ path: "<文件路径>", oldText: "<原文>", newText: "<新文本>" })

## 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| path | string | 是 | 文件路径 |
| oldText | string | 是 | 要被替换的原文（必须唯一匹配） |
| newText | string | 是 | 替换后的新文本 |

## 示例

- edit({ path: "README.md", oldText: "旧标题", newText: "新标题" })
- edit({ path: "src/config.ts", oldText: "port: 3000", newText: "port: 8080" })

## 错误信息

- 文件不存在 → "编辑失败: ... 不存在"
- 原文不匹配 → "替换失败: 未找到匹配的原文。请确保 oldText 完全匹配文件中的内容。"
- 权限错误 → "编辑失败: ... 权限被拒绝"

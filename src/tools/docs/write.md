# write

写入/覆盖文件，自动创建父目录。

## 用法

write({ path: "<文件路径>", content: "<文件内容>" })

## 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| path | string | 是 | 文件路径 |
| content | string | 是 | 要写入的文件内容 |

## 示例

- write({ path: "output.txt", content: "Hello World" })
- write({ path: "src/data.json", content: '{"name": "test"}' })
- write({ path: "logs/2024-01.log", content: "日志内容" })

## 输出

写入成功后返回文件行数和字节数。

## 错误信息

- 路径无效 → "写入失败: ..."
- 权限不足 → "写入失败: ... 权限被拒绝"
- 磁盘空间不足 → "写入失败: ..."

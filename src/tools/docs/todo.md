# todo

管理待办事项（内存存储，重启后丢失）。

## 用法

todo({ action: "<操作>", item?: "<内容>", index?: <序号> })

## 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| action | string | 是 | 操作类型：add（添加）/ list（列出）/ done（完成）/ clear（清空） |
| item | string | 仅 add | 待办内容 |
| index | number | 仅 done | 待办序号，从 1 开始 |

## 示例

- todo({ action: "add", item: "买牛奶" })
- todo({ action: "list" })
- todo({ action: "done", index: 1 })
- todo({ action: "clear" })

## 错误信息

- action 为 add 时 item 为空 → "错误：请提供待办内容。用法：todo({ action: 'add', item: '...' })"
- action 为 done 时序号无效 → "错误：序号无效，当前共 N 项"
- 未知 action → "未知操作: ...（支持: add / list / done / clear）"

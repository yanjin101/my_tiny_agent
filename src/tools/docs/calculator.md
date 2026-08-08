# calculator

执行数学计算。

## 用法

calculator({ expression: "<数学表达式>" })

## 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| expression | string | 是 | 数学表达式，支持 + - * / ^ ( ) % |

## 示例

- calculator({ expression: "1 + 2" }) → "3"
- calculator({ expression: "(2 + 3) * 4" }) → "20"
- calculator({ expression: "2 ^ 10" }) → "1024"
- calculator({ expression: "10 % 3" }) → "1"

## 错误信息

- 空表达式 → "错误：表达式不能为空。用法：calculator({ expression: '1+2' })"
- 非法字符（如字母、函数调用）→ "非法表达式: ..."
- 除零 → "Infinity"
- 语法错误 → "计算错误: ..."

# bash

执行 shell 命令。

## 用法

bash({ command: "<命令>", timeout?: <超时秒数> })

## 参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| command | string | 是 | 要执行的 shell 命令 |
| timeout | number | 否 | 超时秒数（默认 30，最大 300） |

## 示例

- bash({ command: "ls -la" })
- bash({ command: "node --version" })
- bash({ command: "npm test", timeout: 60 })
- bash({ command: "curl -s https://api.example.com" })

## 输出

stdout 和 stderr 合并返回。命令非零退出时包含退出码。

## 错误信息

- 超时 → "命令超时（N秒）"
- 非零退出码 → "退出码: N" + stderr
- 命令不存在 → "退出码: 127" 或系统错误

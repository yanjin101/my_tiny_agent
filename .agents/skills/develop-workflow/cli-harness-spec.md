# CLI Harness 标准

> 本文件是 `develop-workflow` skill 的支撑文件，随 skill 一起分发，可移植。

mypi 通过 CLI Harness 标准扩展工具。任何遵循此标准的 CLI 都可以被 Agent 自动发现和调用。

## 合规要求（4 条硬规则）

1. **`help --json`** → 输出命令列表和参数 Schema
2. **子命令支持 `--json` 参数输入** → 如 `teach start --json '{"course":"x"}'`
3. **stdout 输出 JSON** → `{"status":"ok","data":...}` 或 `{"status":"error","code":"ERR_...","message":"..."}`
4. **自测试命令输出 JSON** → 供 Agent 自动解析验证结果

## 输出格式

**成功：**

```json
{"status":"ok","data":{...}}
```

**失败：**

```json
{"status":"error","code":"ERR_CODE","message":"人类可读描述"}
```

错误必须有明确错误码（`ERR_XXX`）。

## help --json 结构

```json
{
  "version": "1.0",
  "cli": "teach",
  "description": "编程教学系统",
  "commands": [
    {
      "name": "start",
      "description": "启动课程服务器",
      "params": {
        "type": "object",
        "properties": {
          "course": { "type": "string", "description": "课程名" }
        },
        "required": ["course"]
      }
    }
  ]
}
```

## 设计原则

- **JSON-in/JSON-out** — Agent 通过 `--json` 传参，CLI 通过 stdout 输出 JSON
- **自描述** — `help --json` 输出命令列表，Agent 无需预配置
- **本地优先** — 子进程调用，高频低延迟，不依赖网络
- **单一职责** — 每个 CLI 聚焦一个业务领域

## 错误码

| code | 含义 |
|------|------|
| `ERR_UNKNOWN_COMMAND` | 不存在的子命令 |
| `ERR_INVALID_PARAMS` | 参数校验失败 |
| `ERR_XXX` | 各业务领域自定 |

## 发现流程

Agent 调用 CLI 的过程：

```
1. Agent 配置中注册了 CLI 的路径
2. scanner 调用 CLI help --json 获取命令列表
3. 为每个命令生成 Tool 包装
4. Agent function calling 时调用对应命令
5. stdout JSON 解析后返回给 Agent
```

## 验证

- `npm run check` 的 `tool-naming` 项校验工具名正则
- 自测试命令（如 `npm run verify`）输出 JSON 供 Agent 解析

> 参考：CLI-Anything (HKUDS) — "让所有软件都能被 Agent 驱动"

# CLI Harness Specification

> 参考：CLI-Anything (HKUDS, 46k★) — "让所有软件都能被 Agent 驱动"
> CLI-Anything 的核心理念：结构化 JSON 输出 + `--help` 自描述 + 子命令模式

myspi CLI Harness 定义了一套标准，任何遵循此标准的 CLI 都可以被 mypi 的工具系统自动发现和调用。

---

## 1. 设计原则

1. **JSON-in/JSON-out** — Agent 通过 `--json` 传参，CLI 通过 stdout 输出 JSON
2. **自描述** — `help --json` 输出命令列表，Agent 无需预配置
3. **本地优先** — 子进程调用，高频低延迟，不依赖网络
4. **单一职责** — 每个 CLI 聚焦一个业务领域

## 2. 接口规范

### 2.1 自描述

```bash
$ teach help
teach — 编程教学系统
子命令: start, verify, list, help

$ teach help --json
```
```json
{
  "version": "1.0",
  "cli": "teach",
  "description": "编程教学系统",
  "base_dir": "/path/to/teach",
  "commands": [
    {
      "name": "start",
      "description": "启动课程服务器",
      "params": {
        "type": "object",
        "properties": {
          "course": { "type": "string", "description": "课程名" },
          "port": { "type": "number", "default": 3000 }
        },
        "required": ["course"]
      }
    },
    {
      "name": "verify",
      "description": "验证课程页面",
      "params": {
        "type": "object",
        "properties": {
          "course": { "type": "string" }
        },
        "required": ["course"]
      }
    }
  ]
}
```

### 2.2 调用

```bash
$ teach start --json '{"course":"context-compaction","port":3000}'
```

### 2.3 输出

**成功：**

```json
{"status":"ok","data":{...}}
```

**失败：**

```json
{"status":"error","code":"ERR_CODE","message":"人类可读描述"}
```

## 3. 错误码

| code | 含义 |
|------|------|
| `ERR_UNKNOWN_COMMAND` | 不存在的子命令 |
| `ERR_INVALID_PARAMS` | 参数校验失败 |
| `ERR_COURSE_NOT_FOUND` | 课程不存在 |
| `ERR_SERVER_FAILED` | 服务启动失败 |

## 4. 发现流程

Agent 调用 CLI 的过程：

```mermaid
flowchart TD
    A["mypi 配置注册 CLI 路径"] --> B["scanner 调 help --json<br/>获取命令列表与参数 schema"]
    B --> C["为每个命令生成 Tool 包装"]
    C --> D["Agent function calling<br/>选中对应命令"]
    D --> E["子进程调用 CLI<br/>--json 传参"]
    E --> F["stdout JSON 解析"]
    F --> G{"status?"}
    G -- "ok" --> H["结果返回 Agent"]
    G -- "error" --> I["错误码 + 消息返回 Agent"]
```

```
1. mypi 配置中注册了 teach CLI 的路径
2. scanner 调用 teach help --json 获取命令列表
3. 为每个命令生成 Tool<A,O> 包装
4. Agent function calling 时调用对应命令
5. stdout JSON 解析后返回给 Agent
```

## 5. 参考

- [CLI-Anything](https://github.com/HKUDS/CLI-Anything) — Harness 生成器，46k★
- Claude Code 的 CLI-first 设计哲学

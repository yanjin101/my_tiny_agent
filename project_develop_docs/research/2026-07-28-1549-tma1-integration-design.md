# TMA1 集成 设计
> 场景: 设计 TMA1 集成方案

## 1. 架构

### 1.1 组件关系

```
┌──────────────────────────────────────────────────┐
│                  Kimi Code                         │
│                                                    │
│  HookEngine ──trigger──▶ [[hooks]] config.toml     │
│       │                                            │
│       │  spawn(command)                            │
│       ▼                                            │
│  tma1-hook.ps1 (子进程)                            │
│       │                                            │
│       │  POST http://127.0.0.1:14318/api/hooks     │
│       ▼                                            │
│  TMA1 Server (独立进程)                             │
│       │                                            │
│       ├── GreptimeDB (本地 SQLite 存储)              │
│       ├── Detector (异常检测引擎)                    │
│       └── Dashboard (http://localhost:14318)        │
└──────────────────────────────────────────────────┘
```

### 1.2 数据流

```
Agent 调工具 → PostToolUse → TMA1 记录
                                    ↓
用户新输入 → UserPromptSubmit → TMA1 检查异常 → 有? → 注入 <tma1-context>
                                                        ↓ 无? → 空响应
Agent 想结束 → Stop → TMA1 检查异常 → 有 HIGH? → {"decision":"block","reason":"..."}
                                                        ↓ 无? → 空响应
```

### 1.3 文件位置

```
~/.tma1/
├── bin/tma1-server          ← TMA1 二进制
├── config/                  ← GreptimeDB 配置
├── data/                    ← GreptimeDB 数据
└── hooks/
    └── tma1-hook.ps1        ← Windows hook 脚本

~/.kimi-code/config.toml    ← hook 注册入口
```

## 2. Hook 协议

TMA1 hook 脚本从 stdin 接收事件 JSON，POST 到本地 TMA1 服务器，然后将服务器响应写到 stdout。

### 输入（stdin）

```json
{
  "hookEventName": "UserPromptSubmit",
  "sessionId": "abc-123",
  "cwd": "<project-root>",
  "workspaceRoot": "<project-root>",
  "toolName": "",
  "toolInput": {},
  "timestamp": "2026-07-28T12:00:00Z"
}
```

### 输出（stdout）

有异常时：
```
<tma1-context>
...
anomalies:
  - [MEDIUM] repeated_tool_failures — 连续 3 次搜索失败，检查拼写
</tma1-context>
```

无异常时：空 stdout。

## 3. 安装步骤

1. 下载 TMA1：`irm https://tma1.ai/install.ps1 | iex`
2. 启动服务：`tma1-server`
3. 配置 Kimi Code hook：手动编辑 `config.toml` 追加 [[hooks]]
4. 验证：打开 `http://localhost:14318`

## 4. 边界与依赖

| 本系统职责 | 不属于本系统的 |
|-----------|---------------|
| 记录工具调用链路 | 修改 Agent 行为 |
| 检测异常模式（反复失败、执行过久） | 修复 Agent 的错误 |
| 注入上下文提醒 | 替代 Agent 的决策 |
| 阻断 Stop 时注入修正原因 | 运行时改变 Agent 的工具集 |

## 5. 失败安全

- TMA1 不可用 → hook 脚本超时 → 空 stdout → Agent 正常运行（零影响）
- TMA1 崩溃 → GreptimeDB 数据保留 → 重启后恢复
- hook 脚本 500ms 超时硬上限，不阻塞 Agent 主循环

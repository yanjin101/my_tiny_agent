# TMA1 集成 规格
> 场景: 编写 TMA1 集成规格说明

## 业务场景

mypi Agent 在执行任务时缺少外部监督。LLM 在犯错（如拼写错误、tool_call 参数错、在错误方向越走越远）时不会自发纠正。
需要一个外部监督系统，在 Agent 执行过程中默默记录，在检测到异常时注入提醒或阻断执行。

TMA1 是目前唯一实现此模式的本地工具：hook 注入上下文 + Stop 门控阻断。

## 约束

- **Kimi Code 环境** — TMA1 的 hook 脚本通过 Kimi Code 的 config.toml 注册，不是 Claude Code 的 settings.json
- **本地运行** — TMA1 服务器在本地启动，数据不出本机
- **零侵入** — TMA1 是独立进程，不修改 mypi 或 Kimi Code 的代码
- **失败安全** — TMA1 不可用时不影响 Agent 正常运行

## 集成接口

```toml
# Kimi Code config.toml 追加
[[hooks]]
event = "SessionStart"
command = "~/.tma1/hooks/tma1-hook.ps1"

[[hooks]]
event = "UserPromptSubmit"
command = "~/.tma1/hooks/tma1-hook.ps1"

[[hooks]]
event = "PostToolUse"
command = "~/.tma1/hooks/tma1-hook.ps1"

[[hooks]]
event = "Stop"
command = "~/.tma1/hooks/tma1-hook.ps1"
```

## 成功标准

1. TMA1 服务启动后能在 `http://127.0.0.1:14318` 访问
2. Kimi Code 的 hook 事件正确转发到 TMA1（SessionStart / UserPromptSubmit / PostToolUse / Stop）
3. TMA1 仪表盘能显示工具调用记录和 token 消耗
4. 异常检测生效（如连续失败的工具调用触发 MEDIUM 提醒）
5. TMA1 服务停止后 Agent 不受影响（fail-open）

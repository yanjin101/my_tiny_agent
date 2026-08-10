# 实例 workflow：agent-server service 常态化

> 模板: integration-test-workflow（.agents/skills/integration-test-workflow/SKILL.md）
> 创建日期: 2026-08-10 23:00
> 场景: 壳（agent-server，openhands.agent_server）由 service manager 统一托管，不再手动拉起（用户反对"靠自觉拉起"）
> 状态: 待用户确认判据表

## 前置条件（环境事实）

- 端口 8000 当前被 PID 17192（python.exe）占用——手动拉起的壳（判据 E 反对的形态，验证时需停掉由 service 接管）
- **openhands-sdk 自包含**：`~` 下 openhands-sdk 仓库自带 `.venv`（uv 管理，可 import openhands）——`SERVICE_AGENT_SERVER_PY` 指向其 `.venv` python，`SERVICE_AGENT_SERVER_CWD` 指向仓库根，**无需装包**（用户确认 2026-08-10）
- `SERVICE_AGENT_SERVER_PY` 未设 → serviceDefs 跳过 agent-server（B1 决策保留）

## 判据表（预期行为 → 可验证判据，机械判定）

| # | 预期行为 | 可验证判据 |
|---|---------|-----------|
| A | 配置生效 | `SERVICE_AGENT_SERVER_PY`（+CWD）设置后 `serviceDefs()` 含 agent-server；未设 → 跳过（回归 B1） |
| B | start 拉起壳 | `mytiny-service start` 后：agent-server 在 procs 列表 + 端口 8000 就绪（`/api/conversations/search` 200） |
| C | stop 杀干净 | `mytiny-service stop` 后：agent-server 进程消失（taskkill 整树）+ 端口 8000 释放 |
| D | status 活性 | `mytiny-service status` 显示 agent-server running（start 后）/ stopped（stop 后） |
| E | 唯一启动路径 | 不再手动拉起——壳只由 service start 启动（grep 手动拉起脚本残留） |
| F | 孤儿兜底 | 手动起 agent_server 进程 → `mytiny-service stop` → 孤儿被 commandline 匹配杀掉（坑 51 回归） |

## 自测试命令

`npm run verify:agent-server`——断言 A-F 全绿（TDD：先写脚本再实现）

## 待确认项

1. 判据表 A-F 是否覆盖预期？（补充：start 是否要等 kimi 配置就绪？）
2. 前置已解：openhands-sdk 自包含 .venv（无需装包）——`SERVICE_AGENT_SERVER_PY` 指向其 python 即可；验证时会停掉手动拉的 PID 17192（判据 E 反对的形态）由 service 接管——确认可动它？

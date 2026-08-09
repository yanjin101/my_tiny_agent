# service-manager 审查知识（reviewer 注入）

> 创建日期: 2026-08-09
> 场景: 09 service-manager（App 级进程管理 CLI，built-in-cli/service/）对抗式审查的知识注入——审查按本文件 + spec/design/plan 对照代码。

## 模块定位

- **built-in-cli/service/**：App 级进程管理 CLI（`mytiny-service`）——start（拉起长驻服务 + pid 文件 + 就绪探测）、stop（taskkill /T 杀整树 + 孤儿兜底）、status（活性查询）
- **核心价值**：screen 工具服务常驻（实测复用 50ms vs 冷启动 2s）+ 进程生命周期程序化管控（坑 51/55：不靠 agent 自觉拉起/关闭）
- **唯一停止路径 = service stop**（不靠 agent 记得关）

## Spec 决策表（审查对照）

| 决策 | 内容 |
|------|------|
| 放置 | built-in-cli/service/ 独立 CLI |
| agent-server 管理 | service 定义引用外部 OpenHands SDK（不搬代码，SERVICE_AGENT_SERVER_PY env） |
| skill 拉起 | 不做（skill 只写"用 service start/stop"） |
| third-party 放 agent server | 不做（外部 Python SDK 非本仓库资产） |
| 服务范围 | B1：先管 screen-tools + agent-server；serve/brain/e2e 预留 |
| 进程管控 | 程序强制（start/stop/status + taskkill 进程树），不靠 agent 自觉 |

## 已知坑（审查重点）

1. **坑 51（TaskStop 只杀顶层 → 孤儿）**：service stop 必须 taskkill /T 杀整树 + 孤儿兜底（PowerShell 枚举 commandline 匹配 entry.ts/win-ocr/http-entry-screen/agent_server/screen-mcp）
2. **坑 55（MCP 上移 App 级）**：进程生命周期归 service，不归 kimi 会话/调用方
3. **坑 57（端口预检 + PID 校验）**：start 前 netstat 查端口 LISTEN（残留占端口报 ERR_SERVICE_PORT_BUSY）；readyCheck 后验证端口响应者 = 本次启动 PID（pidDescendsFrom 进程树归属——Start-Process 拿的是 tsx 父 pid，实际监听是子进程）
4. **Start-Process 脱离父进程**（无 Job 继承）：父进程退出子进程存活，taskkill /T 仍有效
5. **唯一停止路径**：service stop（pid 文件 + 孤儿兜底）
6. **no-user-path**：built-in-cli/service/ 无盘符硬编码（SERVICE_PROJECT_ROOT env + import.meta.url 上溯探测）
7. **零依赖**：built-in-cli/service/ 不 import src/ 业务模块（服务定义只含命令/端口/readyCheck——配置驱动）
8. **CLI Harness 契约**：help --json 顶层 CLIHelpResponse（无 ok 包裹，scanner 直接消费，params 为 JSON Schema）
9. **错误码**：ERR_SERVICE_*（RUNNING/PORT_BUSY/SPAWN/PID_MISMATCH/ACTION/READY/UNKNOWN_CMD）
10. **并发 start 防重**：已有 pid 文件且进程存活 → ERR_SERVICE_RUNNING（不静默重拉）；stale（进程已死）→ 清理后重拉
11. **killOrphans 误伤调用链（09 审查 💭1）**：commandline 子串匹配会命中调用进程树自身（bash/powershell 含模式字面量）——枚举结果应跳过 pidDescendsFrom(pid, process.pid) 的进程
12. **stop/status 缺单测（09 审查 💭2）**：stop 是唯一停止路径（风险面高），后续补 serviceStop（taskkill 循环 + 删 pid 文件 + killOrphans 编排）与 serviceStatus（alive 检测）单测
13. **taskkill 失败掩盖权限错（09 审查 💭5）**：taskkill 失败统一标"已退出"——权限错误会被掩盖，应区分错误码（权限 vs 进程不存在）

## 参考源对照

- 参考源：`infra/service-manager.mts`（344 行，App 级进程管理）
- 参考源路径用 MYPI_REF 环境变量标注，不硬编码

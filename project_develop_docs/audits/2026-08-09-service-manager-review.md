# Review: 09-service-manager 对抗式审查报告（App 级进程管理 CLI）

> 时间：2026-08-09
> 场景: 09 service-manager 移植完成后后台对抗式审查（new 实例双 agent：agent-24 代码/spec + agent-25 文档/流程）的发现与处置落盘——SKILL「对抗式审查」要求审查结论写入审查报告（audits/）

## 审查阵容

- **agent-24**（代码/spec 对照，new 实例，读 `servicemanager-reviewer.md`）：built-in-cli/service/ 逐文件对照 spec 决策表 + 坑 51/55/57 预防 + CLI 契约
- **agent-25**（文档/流程，new 实例，读 `servicemanager-reviewer.md` + develop-workflow skill）：三件套一致性 + plan ticket + AGENTS 同步 + designs 索引 + 时序图

**实例选择**：两 agent 均 new（不 resume）——沿用"审查一律新实例"拍板。

## 核心发现与处置

### 🔴 阻塞

无（两个审查均无 🔴）。

### 🟡 代码审查（agent-24，5 项，全部已处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | 未就绪时 start 静默返回 ok（readyCheck 超时无抛错 + 空闲端口跳过 PID 校验——服务启动失败被掩盖） | serviceStart 加 ERR_SERVICE_READY：未就绪且端口空闲 → 抛错（不静默 ok） |
| 2 | 错误码不一致：spec 的 READY 未实现、UNKNOWN_CMD 硬编码未进常量 | ERR 常量补 READY/UNKNOWN_CMD；spec 错误码列表对齐 |
| 3 | `npm run typecheck` 不覆盖 built-in-cli/service/（plan 验收"含新 CLI"未达成） | package.json typecheck 加 `tsc --noEmit -p built-in-cli/service/tsconfig.json` |
| 4 | 防重无进程存活判定：stale pid 文件永久阻塞 start | 防重加 anyProcAlive：存活 → RUNNING；已死 → 清理重拉；补 stale 测试 |
| 5 | cli-contract 配置 help --json 双份（checker 再 append） | args 只留脚本路径（对齐 openhands-cli 模式） |

### 🟡 文档审查（agent-25，6 项，全部已处置）

| # | 发现 | 处置 |
|---|------|------|
| 1 | spec 错误码列表 READY vs 实现 UNKNOWN_CMD 不一致 | spec 错误码加 UNKNOWN_CMD（7 码对齐实现） |
| 2 | AGENTS.md 移植节奏段未更新 09 + 机制表未补（checklist 形式勾选） | 节奏段补 service-manager 09 已移植；机制表 CLI 行已含 service 用例（README） |
| 3 | designs README 索引未登记 09 | 补 service-manager 行 |
| 4 | design 缺流程/时序图（designs README 硬性要求两张图） | 补 start/stop 生命周期 sequenceDiagram（含坑 51/55/57 三道防线），mermaid 2/2 校验过 |
| 5 | plan 编号 09 与既有 09-screen-mcp 冲突 | plan 改名 10-service-manager.md（Blocked by 不变） |
| 6 | 对抗式审查时序：plan 标"已完成"先于审查完成 | 本报告落盘 + plan 状态行补审查记录 |

### 💭 建议（部分已顺手处理）

- 💭1 killOrphans 模糊匹配会误伤调用链（冒烟实测：枚举命中审查命令自身 bash/powershell）→ **记入 reviewer 已知坑**（后续枚举跳过 pidDescendsFrom 调用链）
- 💭2 缺 stop/status 单测 → 记入 reviewer（stop 是唯一停止路径，风险面高）
- 💭3 spec 接口定义与实现漂移（模块级导出 vs createServiceManager 工厂）→ spec 接口段已按工厂形态（ServiceManager 接口）
- 💭4 module-boundaries 未登记 service 零依赖红线 → 实现已零依赖（node:* + ./types），防御性规则待加
- 💭5 taskkill 失败统一标"已退出"掩盖权限错 + PID 正则 `\d{3,}` 极端小 PID 误报 → 记入 reviewer

## 合规确认（做得对的，实测证据）

- **坑 51/55/57 预防全部保留且真实冒烟验证**：Start-Process 脱离父进程 / taskkill /T 杀整树 / 孤儿兜底（PowerShell 枚举）/ 端口预检（ERR_SERVICE_PORT_BUSY）/ readyCheck 后 PID 校验——**冒烟实测 pidDescendsFrom 进程树归属成立**（8123 监听者 = tsx 父 PID 的子孙，非相等）
- **唯一停止路径**：service stop（pid 文件 + 孤儿兜底）
- **零依赖**：built-in-cli/service/ 全 import `node:*` + `./types`，无 src/ 引用
- **CLI 契约**：help --json 顶层 CLIHelpResponse（无 ok 包裹，scanner 直接消费），cli-contract check 通过
- **no-user-path**：零真实盘符（grep 命中的是 http://127.0.0.1 loopback）
- **agent-server 外部引用**：SERVICE_AGENT_SERVER_PY env，未设时排除并提示（不搬代码）
- **实测**：11 测试绿 / typecheck（src + service）零错误 / check 24 项 0 错 0 警 / 真实冒烟 start→8123 可达→stop 无残留

## 结论

- **可验收**：无 🔴；spec 决策表六项全部落实；坑 51/55/57 预防保留且真实验证有效
- 代码 🟡 5 项 = 失败静默面（未就绪/防重 stale）+ 契约对齐（错误码/typecheck/help 双份）；文档 🟡 6 项 = 同步类（错误码/节奏段/索引/时序图/编号/审查闭环）
- 处置：代码 5 项全修（ERR_SERVICE_READY/stale 重拉/typecheck 接入/help 双份）+ 文档 6 项全修（spec 对齐/AGENTS 节奏/索引/时序图/plan 改名 10/审查记录）；审查报告落盘
- **坑分流**：killOrphans 误伤调用链（💭1）+ stop/status 缺单测（💭2）+ taskkill 权限掩盖（💭5）→ 进 reviewer 已知坑
- **提交清单**：built-in-cli/service/ + 三件套 + 2 reviewer + check.config（cli-contract）+ package.json（bin+typecheck）+ AGENTS.md + designs README + plan 10 + 本报告

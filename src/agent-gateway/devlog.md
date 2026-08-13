# devlog — agent-gateway（本地委派网关）过程记忆

> 创建日期: 2026-08-13 16:00
> 场景: 模块级过程记忆——决策/坑/演进/未决四节，防重开已否决决策、防重复踩坑。生命周期随模块：创建 → 活跃（闭环读写）→ 封存（提炼分流）→ 遗忘。

## 决策记录（已拍板，勿重开）

| 日期 | 决策 | 理由 | 预防分流 |
|------|------|------|---------|
| 2026-08-13 | capability 形态 = 声明式组合（工具面+约束+输出契约+提示词片段，profile 从配置装配） | 用户 AskUserQuestion 拍板；排除 Cordis 完整插件生命周期（重框架）与 step 钩子（当前无宿主支持） | spec 决策表 |
| 2026-08-13 | 委派入口 = CLI 本地一次性（后台 bash + task notification） | 用户拍板；主 agent 命令式调用够用，MCP 服务级是监督者形态 | spec 决策表 |
| 2026-08-13 | 与 agent-server = 独立进程 | 用户拍板；不耦合 kimi runtime 生态 | spec 决策表 |
| 2026-08-13 | 命名 = `agent-gateway` | 用户指示参考 dsh 术语表（gateway = 适配进程/网络/RPC/API 边界）；不撞 agent-server/openhands-client/subagent-bridge | 术语表词条 |
| 2026-08-13 | capability 载体 = 声明式定义 + kimi Agent 文件 frontmatter 映射（零转换） | 用户指示参考 dsh 术语表；kimi tools/disallowedTools 双重强制检查 = 确定性门控现成载体；排除自建声明层（多一层无收益） | spec 决策表 |
| 2026-08-13 | 后端顺序 = 先 kimi 后 agent-core | 用户拍板；第一版零改动跑通验证 capability 体系，agent-core 后续可插拔（seam） | spec 决策表 |
| 2026-08-14 | 与 agent-server 关系 = **轻量级本地化**（非"避免耦合 kimi"——agent-gateway 本就适配 kimi，耦合是本职；轻量 = 无状态机/事件流/审批/长驻，本地化 = 直连 kimi CLI 不经过服务端） | 用户纠偏：上一轮"不耦合 kimi runtime 生态"表述错误，核心定位是轻量级本地化 | spec 决策表 #4 |

## 坑记录（已踩过，勿重复）

| 日期 | 坑 | 避坑方式 | 预防分流 |
|------|-----|---------|---------|
| 2026-08-13 | **kimi 参数顺序**：`kimi -p --agent-file <path>` 报 "unknown command"（--agent-file 被当成命令）；实测必须 `kimi --agent-file <path> -p "<task>"` | design/README/agent.md 三处标注命令形态 + "探针实测" | 📖 agent.md 纪律 #2 + README 关键实现事实节 |
| 2026-08-13 | **SIGKILL 兜底失效**：先 arm killTimer 再 finish() 会被 finish 的 clearTimeout 清掉（兜底永不生效）——必须**先 finish() 再 arm SIGKILL 兜底** | kimi-provider.ts:190 顺序注释 + 测试覆盖超时路径 | 📖 reviewer 已知坑（agent-gateway-reviewer.md） |
| 2026-08-13 | **事件循环排空**：run() 内主超时定时器 unref 后测试可能永不触发、进程静默 exit 0——mainTimer 不 unref（子进程句柄挂住循环），unref 只用于 SIGKILL 兜底 | kimi-provider.ts:184-186 注释 | 📖 reviewer 已知坑（agent-gateway-reviewer.md） |
| 2026-08-13 | **kimi 无 --cwd 参数**：spawn 传 `--cwd` 报 unknown option——工作目录走 spawn 的 cwd 选项 | provider 实现 + 测试断言"不传 --cwd 参数" | 📖 agent.md 纪律 #2 + README 关键实现事实节 |
| 2026-08-14 | **错误响应带失败会话定位字段**：选 `err(code, message, extra?)` 附加字段方案（不破坏 CLI Harness 三字段契约）而非 `data` 包裹；透传链路需同步改 `cli.ts` runCli 序列化（否则 extra 被丢——实现时关键发现） | output.ts err 第 3 参 + cli.ts 透传 + 测试断言 | 📖 README run 端点描述（含失败定位字段） |
| 2026-08-14 | **临时文件清理选"run 后删自己的文件"**（finish 统一删 + close 补删兜底超时残留）而非"run 前清旧文件"——后者有误删并发 kimi 进程正在读取文件的窗口风险，前者零并发风险、best-effort 不掩盖委派结果 | kimi-provider cleanupTmp() | 📖 无（代码注释） |

## 演进里程碑

- 2026-08-13：立项——spec/design/plan 42 + 术语表登记 + 模块三件套骨架；探针验证 kimi `--agent-file` 委派链路跑通（PROBE_OK 返回）
- 2026-08-13：实现完成（委托 coder agent-151）——types.ts + capability-loader + coder.md + KimiProvider + CLI（registry 分发）+ 23 测试全绿；真实委派冒烟闭环（`链路OK`，4417ms，落盘 `.mypi/agent-gateway/coder/`）
- 2026-08-14：对抗式审查（agent-153）——无 🔴，3 🟡（devlog 销账 / moduleBoundaries 登记 / run 错误路径 sessionDir）+ 10 💭；🟡1-2 已修，🟡3 委托 coder
- 2026-08-14：审查 🟡3 + 💭1 修复完成（委托 coder）——run 错误响应带 sessionDir/output 定位失败会话 + tmp 临时文件自动清理；24 测试全绿 + 真实冒烟闭环（超时路径错误响应带 sessionDir + 产物落盘）

## 未决与 TODO

- [x] types.ts + capability-loader + KimiProvider + CLI 实现（plan 42 Step 2-5，委托 coder）——已完成，23 测试全绿
- [x] 第一个 capability profile（coder）工具面白名单——已完成（Read/Grep/Glob/Edit/Write/Bash/ReadMediaFile/WebSearch/FetchURL/TodoList/TaskList/TaskOutput）
- [x] 委派结果落盘目录——已按 `.mypi/agent-gateway/{capability}/{run-ts}/` 实现（result.json/stdout.txt/stderr.txt）
- [x] run 错误路径返回 sessionDir（审查 🟡3）——2026-08-14 修复完成（24 测试全绿 + 真实冒烟验证）
- [x] tmp 临时 agent 文件清理（审查 💭1）——2026-08-14 修复完成（finish 统一删 + close 补删兜底）
- [ ] agent-core 后端 provider（后续阶段，DelegationProvider 接口已预留）

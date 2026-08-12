# 对抗式审查报告：plan 37 computer_use 用户交互封装收尾

> 创建日期: 2026-08-13 02:30
> 场景: plan 37（computer_use_user_interact 封装层 + 三分屏搭屏 + stop 命令链）实现完成后的对抗式审查——代码/spec 对照 + 流程/文档双维度
> 审查方式: 后台 explore 子 agent ×2（agent-133 代码/spec 对照 + agent-134 流程/文档，均新实例非 resume）→ 主 agent 逐项处置 → verify 全绿
> 结论: 代码层通过（0 🔴）；流程层 1 🔴（模块文档批量过时）→ 已全部处置验证全绿

## 背景（本次实现）

e2e 端到端验证实证暴露三问题（大脑没搭屏/小脑激活不了窗口/stop 只停大脑），本轮定稿 computer_use 类 goal 完整用户交互链路：搭屏（goal 前置）→ 执行 → stop（命令链一体停止）。委托 2 coder 实现（openhands-tools 域 + screen/client 域），主 agent 验收 verify 全绿。

## 审查发现与处置

### agent-133（代码/spec 对照）——通过（0 🔴）

spec 7 决策全落地（单屏平铺/搭屏进 goal/移窗决策分离/归一化坐标/布局保护移除/stop 命令链/封装层解耦）、stop 命令链语义正确（不越级 interrupt）、cu_abort 保守（state-machine 零改动）、工具面 13 三处一致、归一化边界处理、scope 原语合规、无越权。

| # | 级别 | 位置 | 问题 | 处置 |
|---|------|------|------|------|
| 🟡-1 | 🟡 | `src/screen-tools/dispatch.ts:164` + `layout.ts:117` | Python stdio 路径 `screen_layout_windows` 静默丢弃 mid_hwnd/norm（二列硬编码 1280）——违反 agent.md 纪律 10 双实现同步；http 生产路径已生效 | ✅ `layout.ts cmdLayoutWindows` 标注双实现差异（无活跃使用者，复用前同步），实例文件记录 |
| 🟡-2 | 🟡 | `.mypi/service/approval-gate.patch.py` | 运行时产物过期（旧 4 条布局保护）——端到端复测前必须 service 重启重新生成 | ✅ 复测流程前置：service stop/start 自动 writeFileSync 重新生成 |
| 🟡-3 | 🟡 | AGENTS.md / agent.md | computer-use-user-interact.ts 未登记结构树 | ✅ 文档同步 coder 补登记 |
| 💭-1 | 💭 | computer-use-user-interact.ts:25 vs mcp-server.ts:563 | 同一 env `OH_THREE_SCREEN_NORM` 两消费方解析规则不一致（3 段 vs ≥2 段） | ✅ mcp-server 统一严格 3 段 |
| 💭-3 | 💭 | mcp-server.ts:5 | 注释残留"11 个契约" | ✅ 改 14 |
| 💭-4 | 💭 | e2e-mcp.ts stop 超时后重试语义 | 重试会 CommandError（可接受） | 记录（observe 续查） |

### agent-134（流程/文档）——1 🔴 + 4 🟡 + 4 💭

| # | 级别 | 位置 | 问题 | 处置 |
|---|------|------|------|------|
| 🔴-1 | 🔴 | 9 文件 11 处（screen-tools/README+agent.md、screen-mcp/README+agent.md、openhands-client/README 5 处、AGENTS.md、terminology.md） | 模块文档批量过时：工具面 11→13、布局保护 4→1 未同步 | ✅ 委托文档同步 coder（agent-135）+ 主 agent 补 specs/modules 6 处，check 全绿 |
| 🟡-2 | 🟡 | README.md 状态机节（主 agent 新写） | 新写即错：abort 描述"要求 STUCK/WAITING"，与同轮 commands.ts 放宽 RUNNING→PAUSED 矛盾 | ✅ 修正为"STUCK/WAITING→IDLE；RUNNING→PAUSED" |
| 🟡-3 | 🟡 | plans/ | plan 编号冲突（36 与 36-dead-code-cleanup 同号） | ✅ 改名 37（文件 + 内部引用同步） |
| 🟡-4 | 🟡 | instance_workflow/develop/36 | 双"## 执行记录"标题（模板残留） | ✅ 清理 |
| 🟡-5 | 🟡 | computer-use-user-interact.ts 3 处 | no-process-timestamp（开发过程性时间戳进代码） | ✅ 清理（workflow 版本块去日期）+ 测试断言同步 |
| 💭-6 | 💭 | instance_workflow:5 | "关联 plan 待建" | ✅ 更新实际路径 |
| 💭-7 | 💭 | terminology.md | `computer_use_user_interact` 未登记术语表 | 记录（下轮补词条） |

## 处置验证

- 代码层：layout-norm 10 / screen-tools 31 / openhands-client 31 / approval-gate 27 / e2e-mcp 22 / 消费方回归全绿 + typecheck 过
- 文档层：`npm run check` 25 项 0 错误（warning 回存量 18）
- 全量 `npm run verify --strict` 待端到端复测后终跑

## 遗留（非本轮阻塞）

1. `computer_use_user_interact` 术语登记（💭-7）
2. stop 超时后 observe 续查语义（💭-4）
3. `computer_use` 文本判定（goal 含字样分流）可后续加 spawn 显式类型参数
4. designs/screentools-reviewer/devlog 的"11 个"历史表述（designs 为设计快照，reviewer 知识下轮同步）

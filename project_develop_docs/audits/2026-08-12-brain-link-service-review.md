# 对抗式审查报告：plan 34 brain-link 服务托管 + 双会话 MCP 接线（约束 1）

> 创建日期: 2026-08-12 14:50
> 场景: plan 34（约束 1：brain-link 服务托管 8125 + 大脑挂 brain-link cu_* + 小脑挂 screen-tools screen_* 白名单）对抗式审查
> 审查方式: openhandstools-reviewer agent-118（代码审查，实证）+ openhandstools-doc-reviewer agent-119（流程审查）双通道 → 主 agent 处置 → 回归
> 结论: 代码审查**通过**（无 🔴；3 🟡 全处置）；流程审查**不通过→处置后通过**（1 🔴：pit80 预防落点未执行 + 4 🟡 全处置）

## 审查发现与处置

### 🔴 必须修（1 项，已处置）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🔴-1 | pit80 预防落点 | pit80 坑 B 的预防分流声明"登记模板前置条件"但从未落地（e2e-function-acceptance / e2e-verify-workflow / integration-test-workflow 三个模板 grep `engine.state` 零命中）→ plan 34 集成验证原坑复发（e2e-mcp-brain/engine.state 残留 finished → e2e_spawn 报"goal 要求状态 ∈ [idle]"），且 plan 34 未记录 | ✅ ① plan 34 Step 3 加前置重置步骤 ② e2e-function-acceptance 模板 Step 2 加 engine.state 前置检查（pit80 落点兑现）③ pit80 文件更新"已登记"标注 ④ postmortem 记录本次复发 |

### 🟡 建议修（7 项，已全部处置）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🟡-1（code） | design brain-link 节 | brain-link 服务 = 进程级单例 8125 全大脑共享（参考源是每大脑一进程）——事件环形缓冲跨会话保留，连续两个大脑会话时 `cu_get_events` 会看到残留事件；并发双大脑互相覆盖；此语义变化未登记 | ✅ design「已知限制」登记"单活跃大脑共享 brain-link 单例"（当前 e2e-mcp 单活跃会话语义下顺序场景可用；并发/多大脑隔离留待后续） |
| 🟡-2（code） | design brain-link 节 | readyCheck 只验传输层（POST /mcp ping → 200，MCP 对未 initialize 也返 200），不验工具面就绪——与 e2e-mcp/screen-tools 同款浅检查 | ✅ design「已知限制」登记 readyCheck 浅检查（工具面完整性靠 service.test + 集成验证兜底） |
| 🟡-3（code） | service.test.ts | 无"双 env 互斥"反向断言——两个 def 若被同时注入两个 env，现有断言全绿 | ✅ 补 2 行反向断言（e2e-mcp 无 OH_CEREBELLUM_MCP_CONFIG / brain-link 无 OH_BRAIN_MCP_CONFIG） |
| 🟡-1（doc） | plan 34 验收标准 | 验收 5 只验"ping + tools/list 含 cu_run"（brain-link 可调），不覆盖"双会话接线闭合"核心（约束 1 落地判据）——接线损坏仍可合规关闭 | ✅ 验收 5 强化 + 新增验收 6（e2e_spawn 大脑会话 mcp_config 含 brain_link / cu_run 小脑会话含 screen_tools——已实测通过） |
| 🟡-2（doc） | brain-link.ts:10 + openhands-tools/README.md:75 | "screen 未移植默认不设"过时声明三处只修 types.ts 一处（plan 34 变更范围只列 types.ts） | ✅ brain-link.ts 头注释 + README env 行同步为"service 托管注入（plan 34）" |
| 🟡-3（doc） | spec 落地登记表 | 状态列 4 行全写"待实施（plan 34）"，实现已完成——失实 | ✅ 状态列改"已完成（plan 34）" |
| 🟡-4（doc） | 集成验证 near-miss | 验证脚本查错路径（查顶层 `d['mcp_config']` 实为 `d['agent']['mcp_config']`）差点误判"小脑未挂载"——near-miss 未留档 | ✅ 并入 postmortem（现象/根因/防法） |

### 💭 小问题（登记不阻塞）

- mcpServers key 名下划线风格（`brain_link`/`screen_tools`）：客户端侧标识符，spec/design/实现三处一致，与 `.kimi-code/mcp.json` 的 `e2e` 无强制——低风险
- 服务清单文本硬编码（头注释/help/README 四处列出端口清单）：加服务要改多处，现有模式非本轮新增
- spec 头部"修订日期: 2026-08-07"未随两次落地登记更新（存量，非本轮引入）

## 合规确认（做得对的）

- ✅ env 接线语义正确（无双 env 混淆）：`OH_BRAIN_MCP_CONFIG` → e2e-mcp 进程（e2e-mcp.ts:51 createBrainClient 读，注入大脑会话）；`OH_CEREBELLUM_MCP_CONFIG` → brain-link 进程（brain-link.ts:210 createTarget 读，注入小脑会话）——与 spec「env 语义」逐字一致
- ✅ mcp_config 结构语义正确：`{"mcpServers":{"<name>":{"transport":"http","url":...}}}` 与 transport-openhands.ts:104-108 sessionNew 的 `agent_settings.mcp_config` 传参吻合，且与已验证的 `.kimi-code/mcp.json` 同构
- ✅ PowerShell env 注入 JSON 双引号兼容性实测排除（`$env:K='${v}'` 单引号包裹 + 外层 `\"` 反转义，JSON env 值逐字节完整到达子进程）——plan 34 首次给 service 引入含双引号 env 值
- ✅ MCP SDK 裸 ping（未 initialize）实测返 200——readyCheck 可行
- ✅ 模块依赖红线：service-manager.ts 零 import src 业务模块（配置驱动），module-boundaries 通过
- ✅ scope 原语保持：brain-link targets Map keyed by target / e2e-mcp per-session Map keyed by session_id——均显式 keyed，未引入模块级 `let` 反模式
- ✅ 越界检查：brain-link.ts/e2e-mcp.ts 业务逻辑零改动（仅 brain-link.ts:10 注释同步）、screen-tools/openhands-mcp 零改动——与 plan「不改动」清单吻合
- ✅ check.config.json 豁免机制正确：`OH_*` env 名命中 CODE_REF_RE（全大写下划线 = 诊断码误报）进 ignorePatterns 是正确修法（env 名非错误码），非掩盖真实问题

## 验证

- service 测试 43→45 全绿（含新增 2 行双 env 互斥断言）
- `npm run verify --strict` exit=0 全绿（typecheck + npm test + 25 项 check）
- 集成验证全过：start 拉起 brain-link（8125 active）/ POST 8125/mcp ping + tools/list 含 cu_run / e2e_spawn 大脑会话 `agent.mcp_config` 含 `brain_link`（→ http://127.0.0.1:8125/mcp）/ cu_run 小脑会话 `agent.mcp_config` 含 `screen_tools`（→ http://127.0.0.1:8123/mcp）/ stop orphans 干净

# 对抗式审查报告：plan 33 e2e-mcp 服务托管（约束 2）

> 创建日期: 2026-08-12 11:30
> 场景: plan 33（约束 2：主 agent 挂载 e2e MCP——e2e-mcp 服务托管 + 项目级 mcp.json）对抗式审查
> 审查方式: explore agent-116 只读审查（对齐参考源 + SDK 行为取证 + 实证 ping）→ 主 agent 处置 🟡 → 回归
> 结论: 通过（无 🔴；4 🟡 已全部处置）

## 审查发现与处置

### 🔴 必须修

无。

### 🟡 建议修（4 项，已全部处置）

| # | 位置 | 问题 | 处置 |
|---|------|------|------|
| 🟡-1 | AGENTS.md 结构树 | service 行无 e2e-mcp 8126；openhands-tools 行"不注册"对 e2e-mcp 已过期（e2e-mcp 现已挂载给主 agent） | ✅ service 行加 e2e-mcp 8126（plan 33）；openhands-tools 行注明 e2e-mcp 例外（经 .kimi-code/mcp.json 挂载，cu_*/screen_* 仍不注册） |
| 🟡-2 | service-manager.ts:337 | 内联注释漏 e2e-mcp（console.error 已含，注释没同步） | ✅ 注释补 e2e-mcp |
| 🟡-3 | service.test.ts:185 | "常驻 3 服务存活"注释过期（现 4 个） | ✅ 改"常驻 4 服务" |
| 🟡-4 | mcp.json vs PORTS | 无双向一致性保障（改端口时 mcp.json 静默漂移） | ✅ 加测试断言：读项目根 .kimi-code/mcp.json 校验 e2e url 含 PORTS.e2eMcp（service 测试 39→40） |

### 💭 待确认（登记不阻塞）

- 验收标准 5 端点写法（/tools/call vs MCP 标准 /mcp + tools/call）：协议层可调已实证（tools/list 200），集成测试补最终闭环
- kimi code 客户端侧挂载生效：mcp.json 与参考源逐字节一致，客户端实际加载由集成测试确认
- e2e_spawn 的 brain-link 工具面缺失（约束 1 前）：当前大脑会话无 cu_* 工具，goal 闭环指令无法真正闭环——**预期**（约束 2 只托管观测通道），集成验收不误判为可端到端跑通
- service README B1 决策注遗漏 brain-dashboard + e2e-mcp（存量过期，非 plan 33 引入）

## 合规确认（做得对的）

- ✅ 对齐参考源（service-manager.mts:114-139）：key/command/args/env/port/readyCheck 逐项对齐；env 裁剪为 OH_BASE_URL + OH_PROJECT_ROOT（不注入 OH_BRAIN_MCP_CONFIG = 约束 1，与 plan/design/spec 三处声明一致）
- ✅ ORPHAN_PATTERNS 精确化：`e2e-mcp\.ts` 对齐 `idle-watchdog\.ts` 先例（escPs 正斜杠转换后命令行仍含 e2e-mcp.ts）；全仓 grep 无 stdio 形态 spawn e2e-mcp，无误杀面
- ✅ mcp.json 与参考源完全一致；.gitignore 否定合法（`.kimi-code/*` + `!.kimi-code/mcp.json`）；用户级 ~/.kimi-code/ 含凭证（gh_*.json）——项目级全忽略仅放行 mcp.json 决策正确
- ✅ readyCheck 实证：真实进程 POST /mcp ping → 200（SDK webStandardStreamableHttp.js:693 取证，stateless 模式免 session 校验）
- ✅ 根目录白名单：check.config.json allowedDirs 加 `.kimi-code`（登记）
- ✅ 集成验证全过：service start 拉起 e2e-mcp（8126 active）/ tools/list 返回 e2e_* 4 工具 / stop orphans 干净

## 验证

- service 测试 40/40（新增 mcp.json 一致性断言）；`npm run verify --strict` exit=0
- 集成：start 6 服务（含 e2e-mcp）/ tools/list e2e_* 齐全 / stop orphans: []

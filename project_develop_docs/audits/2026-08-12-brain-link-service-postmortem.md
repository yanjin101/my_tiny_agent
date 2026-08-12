# Postmortem：plan 34 brain-link 服务托管 + 双会话 MCP 接线（约束 1）

> 创建日期: 2026-08-12 14:50
> 场景: plan 34（约束 1：brain-link 服务托管 8125 + 大脑挂 brain-link cu_* + 小脑挂 screen-tools screen_* 白名单）全流程复盘
> 关联: 审查报告 `audits/2026-08-12-brain-link-service-review.md`（成对）

## 过程回顾

1. **三件套**：spec「约束 1 落地登记」节 + design「brain-link 服务定义」节 + plan 34（取证发现交接笔记"brain-link 无 http 入口"过时——brain-link.ts:410-437 已有 `--http` 入口，实际工作量从"http 化 + 托管"缩为"纯接线"）
2. **委托 coder**（agent-117）：service-manager brain-link def + e2e-mcp env 加 OH_BRAIN_MCP_CONFIG + types.ts 注释 + service.test（43 用例，含联动数量断言）
3. **主 agent 验收**：git diff 审查 + verify --strict 全绿 + 集成验证（start 7 服务 / brain-link 8125 可调 / 双会话接线实证 / stop 干净）
4. **对抗式审查**（agent-118 代码 + agent-119 流程）：代码通过（3 🟡）；流程不通过（1 🔴 pit80 落点 + 4 🟡）→ 全部处置
5. **回归**：双 env 互斥断言 + verify --strict 全绿 + check 25/25

## 关键决策与坑

### 坑 1：pit80 预防落点从未执行 → 原坑复发（对抗式审查 🔴-1）

- **现象**：plan 34 集成验证 e2e_spawn 报"goal 要求状态 ∈ [idle]，当前 finished"——pit80 坑 B 同源（e2e-mcp-brain/engine.state 残留）
- **根因**：pit80（2026-08-12 10:16 落盘）坑 B 的预防分流写"登记模板前置条件"，但三个 e2e 模板从未登记——**纸上预防，坑照常复发**（坑 44"防靠记得"同源：预防必须分流到可执行处，不能只标"待登记"）
- **修复**：① plan 34 Step 3 加前置重置 ② e2e-function-acceptance 模板 Step 2 加 engine.state 前置检查（落点兑现）③ pit80 更新"已登记"标注
- **教训**：写预防分流时必须**当场落地到目标文件**（模板/check/agent.md），不能只写"待登记"——"待登记" = 未分流 = 纸面预防

### 坑 2：验证脚本查错路径 → near-miss 差点误判（对抗式审查 🟡-4）

- **现象**：小脑会话查 mcp_config 用 `d.get('mcp_config',{})` 返回空，一度误判"小脑未挂载"（差点去改代码修不存在的 bug）；实际 mcp_config 在 `d['agent']['mcp_config']`（agent 字段内）
- **根因**：base_state.json 结构是 `{id, agent: {mcp_config, ...}, workspace, ...}`——mcp_config 在 agent 子对象里；凭"经验"猜顶层键查错路径
- **处置**：对比大脑会话（已挂 brain_link）后才确认是查错路径非代码问题——**交叉验证**救了误判
- **教训**：验证脚本查新结构字段时，先打印顶层 keys / 用递归定位字段真实路径，不凭猜测查顶层；怀疑"功能坏了"前先确认"验证方式本身没坏"（确定性工程：验证手段先自检）

### 决策 1：约束 1 是"纯接线"——http 入口与 env 读取均已存在

- 交接笔记（plan 33 后）记"brain-link 无 http 入口待 http 化"——取证发现 brain-link.ts:410-437 已有 `--http --port` 入口（默认 8125）、e2e-mcp.ts:51 已读 `OH_BRAIN_MCP_CONFIG`、brain-link.ts:210 已读 `OH_CEREBELLUM_MCP_CONFIG`
- **教训**：交接笔记/调研结论是"记笔记不是证明"——开工前以代码为准再取证，避免按过时结论做多余设计

### 决策 2：双 env 语义 = "下一级会话挂 MCP"

- `OH_BRAIN_MCP_CONFIG`（e2e-mcp 进程读 → 注入**大脑**会话挂 brain-link cu_*）
- `OH_CEREBELLUM_MCP_CONFIG`（brain-link 进程读 → 注入**小脑**会话挂 screen-tools screen_* 白名单）
- 结构 `{"mcpServers":{"<name>":{"transport":"http","url":...}}}` 与 kimi mcp.json 同构（经 agent_settings.mcp_config 传壳，transport-openhands.ts:104-108 实证）

### 决策 3：brain-link 服务 = 进程级单例（登记已知限制）

- service 托管 = 8125 单例全大脑共享（参考源是每大脑一进程）——当前 e2e-mcp 单活跃会话语义下顺序场景可用；并发/多大脑隔离留待后续（design「已知限制」登记，不掩盖）

## 验证

- 双会话接线实证（核心判据）：e2e_spawn 大脑会话 `agent.mcp_config` = `{"brain_link": {"url": "http://127.0.0.1:8125/mcp", "transport": "http", "enabled": true}}`；cu_run 小脑会话 = `{"screen_tools": {...8123...}}`——两 env 接线均生效，约束 1 落地
- service 测试 45 全绿（含双 env 互斥断言）；`npm run verify --strict` exit=0；check 25/25

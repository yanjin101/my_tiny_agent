# Spec: openhands-tools（cu_*/e2e_* 工具面，MCP server 形态）

> 创建日期: 2026-08-09 03:40
> 场景: openhands-client 门面 + 消费方 CLI（04）+ serve（05）落地后，第三个消费方形态——**工具面**：cu_*（大脑控制小脑，brain-link）+ e2e_*（主 agent 观测，e2e-mcp），经 MCP server 暴露给 agent。参考源 = MYPI_REF（`openhand_service/tools/brain-control.ts` + `e2e-mcp.ts` + `http-mcp.ts` + `timeout.ts`），按"复制实现 + 适配层解耦"移植。

## 业务场景

主 agent（大脑）经 MCP 工具面操控被管会话（小脑）：`cu_*` 11 工具控制小脑生命周期（run/abort/resume/pause/interrupt/confirm/finish/cleanup/status/get_events/review），`e2e_*` 4 工具观测大脑闭环（spawn/observe/intervene/result）。与 CLI/serve 互补：CLI = 命令行（人肉/临时）、serve = HTTP 常驻端点、**tools = MCP 工具面（agent 会话内直接调用）**。三形态共享 openhands-client 门面 + 状态机。

## 功能范围

### 什么要做

- `src/openhands-tools/` 模块（消费方独立目录，与 openhands-mcp/serve 对称）+ 测试
- **cu_* 工具面（brain-link，11 工具）**：cu_run（workflow **路径读取注入全文**——server 读文件注入 instruction）/ cu_abort / cu_resume / cu_pause / cu_interrupt / cu_confirm / cu_finish / cu_cleanup / cu_status / cu_get_events（长轮询）/ cu_review（goal_memory 复盘，resolve 白名单防 `../` 逃逸）
- **e2e_* 工具面（e2e-mcp，4 工具）**：e2e_spawn（官方 goal 循环启动——**computer_use 类 goal 走 computer-use-user-interact 封装层注入**（搭屏前置 + computer_use 执行纪律 + 闭环协议引用），非 computer_use 回退通用模板）/ e2e_observe（进度快照，无副作用）/ e2e_intervene（stop_goal/abort/finish，仅用户叫停；**stop_goal = 命令链**——goal stop + 注入停止收尾指令 + 状态核对，返回 `StopGoalCascadeResult`）/ e2e_result（官方结论 + errHits 确定性验收 + 复盘确认）
- **http-mcp.ts**：MCP streamable-http 传输层（共享，brain-link/e2e-mcp 两用）
- **timeout.ts**：withTimeout 超时包装（零依赖）
- **MCP 协议**：brain-link 手写 stdio JSON-RPC 2.0（对齐参考源，协议版本 2024-11-05）；e2e-mcp 用官方 SDK（McpServer + StdioServerTransport + streamableHttp，SDK 1.30.0 已装）
- **注册策略**：**不注册到工具面**（用户拍板 computer-use 未注册延续）——移植骨架 + 测试，可运行但不接入
- **硬编码路径全走 env 注入**（no-user-path）：OH_BASE_URL / OH_PROJECT_ROOT / OH_STATE_DIR / goal_memory 根 / audits 目录，全环境变量可覆盖

### 什么不做（Out of Scope，本次明确不做）

- **screen 工具服务链路**（13 文件：dispatch/digest/layout/screen-bridge/throttle/types/mcp-client/entry/http-entry-screen/server/index + 2 py）——computer-use 链路核心（screen-mcp 引擎 + Python venv + OCR/UIA 外设未移植），**完全裁剪**（用户拍板"computer-use 工具保持未注册"）
- **OH_CEREBELLUM_MCP_CONFIG**（小脑会话挂 screen-tools 的 MCP 配置）——依赖 screen 工具服务，无对应物，**留空/不设**
- **cu_run 注入 header**（参考源硬编码"computer-use 小脑…只允许 screen_* 工具"）——语义依赖 computer-use 小脑形态，**按本项目小脑形态泛化**（去掉 screen 工具限定，保留"被管会话"语义）
- **trace-recorder / mcp-config**（延续 05 裁剪）
- **goal_memory 目录结构**（参考源硬编码 `mcp_service/mcp_tools/computer-use/...`）——本项目无此目录，env 注入替代
- **自动审批**（ToolStateTracker 白名单审批）——cu_confirm = 人工审批命令，判定权在消费方（03 决策继承）
- **SKILL.md 外部资产依赖**（e2e_spawn 的闭环指令模板）——参考源读 computer-use 模块 SKILL.md；本项目无此资产，**模板内联为模块常量**（避免外部资产依赖，测试可断言）

## 约束

- **依赖方向**：openhands-tools → openhands-client（门面）；门面不反向依赖（ESM 环消除，保持）
- **Scope 原语**：client 实例 = **App 级无状态句柄**（每 target/会话独立实例，状态在壳/engine.state 文件，无跨会话累积）；**消除参考源模块级 `let brainClient` 反模式**（e2e-mcp.ts:130，App 级隐式持有最近会话）→ 显式 per-session keyed 状态
- **no-user-path**：路径全 env 注入（OH_BASE_URL/OH_PROJECT_ROOT/OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR），不硬编码盘符/参考源目录布局
- **错误码**：ERR_OPENHANDS_TOOLS_* 前缀（如 ERR_OPENHANDS_TOOLS_UNKNOWN_TOOL / ERR_OPENHANDS_TOOLS_REVIEW_PATH）
- **测试**：brain-link.test.ts 零依赖直接跑（虚拟 stdio PairIO）；e2e-mcp.test.ts mock client 注入（setClientFactory），SKILL.md 模板内联后断言可达
- **零新依赖**：@modelcontextprotocol/sdk（已装 1.30.0）+ zod（已装 3.23.0），package.json 不新增

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 模块命名/放置 | `src/openhands-tools/`（消费方独立目录） | 目录即信息：与 openhands-mcp（命令面）/openhands-serve（HTTP 通道）对称，tools = 工具面形态 | §功能范围 |
| 注册策略 | **不注册到工具面** | 用户拍板"computer-use 工具保持未注册"（AGENTS.md 移植节奏）；移植骨架 + 测试可跑，接入按需 | §功能范围 |
| screen 链路裁剪 | 13 文件完全裁剪 | computer-use 链路核心（screen-mcp 引擎/Python 外设未移植），延续 CLI/serve"裁剪不背债"拍板 | §Out of Scope |
| SKILL.md 模板 | **内联为模块常量**（非外部资产读取） | 参考源读 computer-use 模块 SKILL.md（本项目无此资产）；内联避免外部依赖，测试可断言"闭环流程"字样 | §Out of Scope |
| 硬编码路径 | 全 env 注入（OH_STATE_DIR/GOAL_MEMORY_ROOT/AUDITS_DIR 新增） | no-user-path 硬规则（error 级）；参考源 3 处硬编码（e2e-mcp BRAIN_STATE_DIR/SKILL.md/auditsDir）+ http-mcp 盘符（makeLogger 默认值含盘符）全部清除 | §约束 |
| brainClient 反模式 | 消除模块级 `let brainClient` → per-session keyed 状态 | AGENTS.md scope 原语：App 级隐式持有 = 反模式（用户 2026-08-08 审查定）；参考源自标"反模式边缘" | §约束 |
| 残留 import | 删 brain-link 的 ApprovalPolicy 残留 import（未使用） | 无死代码（项目硬规则） | §功能范围 |
| cu_run 注入 header | 泛化（去 screen 工具限定） | 语义依赖 computer-use 小脑形态；本项目小脑 = 通用被管会话 | §Out of Scope |
| e2e_spawn 注入分流（2026-08-12 plan 37 登记） | computer_use 类 goal → computer-use-user-interact 封装层（搭屏前置 + computer_use 执行纪律 + 闭环协议引用）；非 computer_use 回退通用模板 | computer_use 类 goal（屏幕操作型）需三分屏搭屏前置 + 屏幕操作纪律，与通用闭环协议解耦（引用而非内联复制）；正则 `/computer_use/i` 分流 | §功能范围 |
| stop_goal 命令链（2026-08-12 plan 37 登记） | e2e_intervene stop_goal = 命令链：① 官方 goal stop → ② 注入「停止收尾」指令（大脑先停小脑 cu_abort/cu_cleanup → 复盘 → finish）→ ③ 状态核对大脑+小脑全 paused/finished 才返回 ok；返回 `StopGoalCascadeResult{action, brain, cerebellum, ok}`（不再 `{action, result}`） | 主 agent 一次 stop = 执行单元（大脑+小脑）整体停，程序保障；命令链自上而下，e2e-mcp 只注入指令 + 核对状态，不越级 interrupt 小脑（大脑管小脑） | §功能范围 |

## 测试接缝（Seam）

- **主接缝 1** = `src/openhands-tools/brain-link.test.ts`（参考源照搬）：虚拟 stdio PairIO 注入，测 initialize / tools-list（11 个 cu_* 全在、brain_* 全不在）/ ping / 未知工具 isError / cu_review 白名单内写入 + `../` 越界拒绝（注入临时 goalMemoryRoot）
- **主接缝 2** = `src/openhands-tools/e2e-mcp.test.ts`（参考源照搬 + SKILL.md 内联适配）：mock client 注入（setClientFactory 记录 goalStart/goalStop/status/abort/finish/result 调用），测工具面只含 e2e_* / spawn 必填校验 / observe 快照 / intervene 三分发 + 未知拒绝 / result errHits 验收三分支
- 真实壳调用（REST/WS 集成）不在单测覆盖（参考源同：e2e 阶段验证）
- 全量验收 = `npm run verify`

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 模块范围 | cu_*/e2e_* + screen 全移植 / **cu_*/e2e_* 最小集 + screen 裁剪** | **最小集 + 裁剪** | 调研证实 cu_*/e2e_* 不依赖 screen 链路（依赖在 screen-bridge/dispatch 处断开）；screen 依赖未移植外设（screen-mcp 引擎/Python/OCR），裁剪不背债 |
| 2 | 最小文件集 | 7 文件（types/timeout/http-mcp/brain-link/e2e-mcp + 2 测试） | **7 文件** | 调研报告 §6：仅依赖门面 + builtins + SDK（已装）；brain-link 测试零依赖直接跑 |
| 3 | 注册策略 | 注册到 ToolRegistry / **不注册（骨架+测试）** | **不注册** | 用户拍板 computer-use 未注册；工具面形态对齐（MCP server 可独立启动，注册由后续按需接） |
| 4 | SKILL.md 模板 | 外部文件读取（参考源）/ **内联常量** | **内联常量** | 本项目无 computer-use SKILL.md 资产；内联避免路径依赖 + 测试可断言；模板内容从参考源 SKILL.md 提取 |
| 5 | brainClient | 保留参考源模块级 let / **per-session keyed** | **per-session keyed** | scope 原语反模式（App 级隐式持有）；per-goalId 显式状态，session 结束清理 |
| 6 | cu_run header | 保留"screen 工具限定" / **泛化** | **泛化** | 本项目 computer-use 未注册，小脑不限定 screen 工具；header 描述被管会话通用语义 |
| 7 | 端口 | 参考源 8125（brain-link）/ 8126（e2e-mcp） | **保留参考源端口** | 延续 serve 17892 模式；env 可覆盖 |
| 8 | 协议版本 | brain-link 手写 stdio 2024-11-05 / SDK 自协商 | **保持参考源现状** | 参考源已验证；SDK 1.30.0 同版 |

## 接口定义

```typescript
// src/openhands-tools/types.ts（模块 types 单一事实源）
export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

// brain-link：cu_* 11 工具（cu_run/cu_abort/cu_resume/cu_pause/cu_interrupt/
//   cu_confirm/cu_finish/cu_cleanup/cu_status/cu_get_events/cu_review）
//   - startBrainLinkServer({input, output, toolTimeoutMs?, goalMemoryRoot?}) 手写 stdio MCP
//   - cu_review resolve 白名单防 ../ 逃逸（goalMemoryRoot 注入）

// e2e-mcp：e2e_* 4 工具（e2e_spawn/e2e_observe/e2e_intervene/e2e_result）
//   - setClientFactory(factory) 测试注入；handleCall(tool, args) 直接调用（不经协议层）
//   - 官方 goal 循环（goalStart/goalStop/goalResume/result）+ errHits 确定性验收

// http-mcp.ts：startHttpMcpServer(options)（streamable-http 传输层，共享）
// timeout.ts：withTimeout(promise, ms, label) → TimeoutError

// 环境变量（全注入，不硬编码）：
//   OH_BASE_URL（默认 http://127.0.0.1:8000）/ OH_PROJECT_ROOT（默认 cwd）
//   OH_STATE_DIR / GOAL_MEMORY_ROOT / AUDITS_DIR（参考源硬编码路径的注入替代）
```

```bash
# 运行形态（MCP server，注册由后续按需接）
# brain-link: stdio / --http --port 8125
# e2e-mcp: stdio（McpServer + StdioServerTransport）/ http :8126

# 错误码
ERR_OPENHANDS_TOOLS_UNKNOWN_TOOL / ERR_OPENHANDS_TOOLS_REVIEW_PATH（cu_review 越界）
```

## 成功标准

- [ ] `npm run typecheck` / `npm run test` / `npm run check` / `npm run verify` 全过
- [ ] brain-link.test.ts 全绿（11 cu_* 工具面 + cu_review 白名单/越界）
- [ ] e2e-mcp.test.ts 全绿（4 e2e_* + spawn 必填 + intervene 分发 + result errHits 三分支）
- [ ] 无 screen 链路 import：`grep -rn "dispatch\|screen-bridge\|digest\|layout\|throttle\|screen-mcp" src/openhands-tools/` 无 import 命中
- [ ] 无硬编码路径：`grep -rn "mcp_service\|computer_use_goal_runtime" src/openhands-tools/` 无命中（注释除外）
- [ ] 无 `let brainClient` 模块级残留（per-session keyed 状态）
- [ ] 门面无反向 import（src/openhands-client/index.ts 无 openhands-tools）
- [ ] 零新依赖（package.json dependencies 无新增）

## 待办/开放问题

- 注册策略后续按需：接入 ToolRegistry / MCP server 暴露给 kimi（用户拍板 computer-use 未注册，不预接）
- screen 工具服务（dispatch/digest/layout 等 13 文件）：computer-use 链路，后续阶段随 screen-mcp 外设移植再评估
- cu_review 的 goal_memory 目录约定：本项目用 env 注入（GOAL_MEMORY_ROOT），具体目录结构后续定

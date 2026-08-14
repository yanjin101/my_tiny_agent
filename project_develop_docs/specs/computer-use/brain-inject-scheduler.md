# 大脑注入统一调度（共享底层 agent loop hook 模块入口 + e2e_steer，归档旧 steer）

> 创建日期: 2026-08-15 01:20
> 场景: pit90 实证（2026-08-15）——两套"注入大脑"机制并存（brain_link hook 自动注入 + steer 手动命令），steer 无 busy 保护导致 busy 打断 kimi = 必死（"(No response from ACP server)" + 0 token，会话报废）。用户三轮指正定稿：① 注入应复用 hook 机制；② steer 消息不进 brain_link hook 队列（防洗脑）；③ brain_link 语义 = 大脑↔小脑控制链接（inner，"小脑是大脑的"），主 agent 外部注入独立通道；④ 深入 brain_link 找到共享底层 agent loop hook 模块入口——抽取 `injectBrainMessage`（busy 保护 + sendMessage），两宿主共用。

## 业务场景

大脑的唤醒 = 注入（方案 C：消息 append + run）。当前注入通道两套并存且各写各的：
- **brain_link hook（injectBrain）**：小脑完成信号 → 检测 → 注入大脑（有 busy 检查/节流/熔断）
- **steer_start**：openhands-mcp 命令面，主 agent 手动注入（裸注入，pit90 补排队式但仍是命令内自实现）

两套重复"注入大脑"逻辑，steer 缺保护 → busy 打断 kimi 必死（pit90）。**抽离共享底层**：注入大脑的"busy 保护 + sendMessage"（agent loop 唤醒/入队）抽为通用模块 `injectBrainMessage`——brain_link hook（小脑完成信号）与 e2e_steer（主 agent 纠偏，外界消息接收器）两宿主共用，语义隔离（steer 不进 brain_link hook 队列）。

## 功能范围

### 什么要做

1. **共享底层抽取（`injectBrainMessage`）**：从 brain-link `injectBrain` 抽取"注入大脑"通用能力——`busy 保护`（pit90：RUNNING 延迟重试 ≤10s 不打断）+ `sessionOps.sendMessage`（run 参数化：run=true 唤醒 agent loop / run=false 纯入队）——**agent loop 注入的统一入口**（brain_link hook 与 e2e_steer 共用）
2. **e2e_steer 工具面**：e2e-mcp 加 `e2e_steer {goalId?, content}`（主 agent 工具面 5→6）——主 agent 大脑纠偏注入，与 e2e_intervene（终止）/spawn/observe/events/result 同面；内部调共享 `injectBrainMessage`（**run=false 入队**——大脑下一轮自然消费，零轮询零打断）
3. **brain_link hook 改用共享模块**：injectBrain 构造"小脑第 N 步完成"内容后调 `injectBrainMessage(run=true)`（busy 保护逻辑从 injectBrain 移到共享模块，hook 语义不变）
4. **归档旧逻辑**：steer_start 旧实现（openhands-mcp 命令面直接注入/排队轮询）归档到 `project_develop_docs/archive/`（含对应测试）

### 什么不做（Out of Scope）

- 不做 kimi 打断机制（busy 注入打断 = 死，pit90 实证——永不实现打断式注入）
- 不改变小脑确定性执行（Step 15：cu_act 直调 screen-tools 原样）
- 不改变 hook 的小脑完成信号检测语义（自动注入主通道，节流/熔断/thought 归并专属小脑完成信号，不共享）
- 不做主 agent 挂载 brain-link 工具面（主 agent 只挂 e2e MCP——e2e_steer 在 e2e 面，不加 brain-link 工具）
- 不引入新外部依赖

## 约束

- 共享底层 `injectBrainMessage` = busy 保护 + sendMessage（run 参数化）——run=true 必须 busy 保护（pit90）；run=false 天然不打断
- steer 消息不进 brain_link hook 队列（语义隔离防洗脑，术语表「大小脑链接」组）
- e2e_steer 实时性：run=false 入队 → 大脑下一轮消费（同 hook 注入时机，busy 时本来就不能注入）
- 错误码延续 `ERR_OPENHANDS_TOOLS_*` 前缀

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 共享底层抽取 | **注入大脑的"busy 保护 + sendMessage"抽为通用模块 `injectBrainMessage`**（agent loop 注入统一入口）——brain_link hook 与 e2e_steer 共用 | "深入brain_link的调用机制 找到steer的共享底层agent loop的hook模块入口"——2026-08-15 用户：抽离 hook 消息队列底层，两宿主复用不各写各的 | §功能范围 1 |
| 注入语义隔离 | **brain_link = 大脑↔小脑控制链接（inner，"小脑是大脑的"）**：小脑完成信号 hook 注入大脑；**主 agent steer = 独立外界消息接收器**（消息不进 brain_link hook 队列，防洗脑） | "steer消息不应该直接进入brain_link里面 那是洗脑"→"小脑是大脑的 这是brain_link的语义 或许应该叫brain_inner_link"——2026-08-15 用户三轮指正 | §功能范围 2-3 + 术语表 |
| steer 通道 | **e2e MCP 工具面加 `e2e_steer {goalId?, content}`**——内部调共享 `injectBrainMessage(run=false)` 入队，大脑下一轮自然消费 | "现在主agent的工具面有哪些"→"那你是不是应该加e2e_steer"→"加入大脑消息队列 让大脑自己去拿steer信息"——主 agent 只挂 e2e，steer 在 e2e 加工具 | §功能范围 2 |
| 归档旧逻辑 | steer_start 旧实现（openhands-mcp 命令面直接注入/排队）归档 `project_develop_docs/archive/`（含测试） | 用户："归档旧逻辑代码"——旧逻辑被共享模块 + e2e_steer 替代，物理隔离防再造 | §功能范围 4 |
| busy 不打断 | run=true 注入必须 busy 保护（pit90 铁律）；e2e_steer run=false 从机制上不打断 | pit90 双实证：busy 打断 kimi = 必死，会话报废 | §约束 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **injectBrainMessage 单测**（共享模块测试）：busy 保护（RUNNING → 延迟重试 → IDLE 注入 / 超时放弃不注入）+ run 参数化（run=true 注入唤醒 / run=false 纯入队）+ sendMessage 调用断言
- **brain_link hook 单测**（brain-link.test.ts）：injectBrain 改用共享模块后语义不变（构造内容 + 调 injectBrainMessage(run=true) 断言）
- **e2e_steer 单测**（e2e-mcp.test.ts）：e2e_steer → injectBrainMessage(run=false) 断言（入队立即返回 { queued: true }）；tools/list 含 e2e_steer
- **端到端复测**：主 agent e2e_steer 大脑（布局纠偏）→ 入队 → 大脑下一轮消费生效（不打断，无 "(No response)"）

## 决策过程（wayfinder 内化）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 注入底层 | 两套各写 / 抽共享模块（busy 保护 + sendMessage） | 抽共享模块 | pit90：steer 无保护 → busy 打断死；用户："深入brain_link的调用机制 找到steer的共享底层agent loop的hook模块入口"——注入大脑是通用能力，抽离共用 |
| 2 | 注入语义隔离 | steer 进 brain_link hook 队列 / 独立外界消息接收器 | 独立接收器 | 用户："steer消息不应该直接进入brain_link里面 那是洗脑"——小脑完成信号 vs 主 agent 纠偏语义隔离 |
| 3 | brain_link 命名 | brain_link / brain_inner_link | brain_link（候选改名） | 用户："小脑是大脑的 这是brain_link的语义 或许应该叫brain_inner_link"——语义登记（inner），代码改名待拍板 |
| 4 | steer 宿主 | openhands-mcp 命令 / brain-link HTTP / e2e MCP 工具 | e2e MCP 工具（e2e_steer） | 主 agent 只挂 e2e MCP，大脑操作全在 e2e 面（用户指正） |
| 5 | steer 注入语义 | run=true 唤醒（busy 保护）/ run=false 入队 | run=false 入队 | 用户："加入大脑消息队列 让大脑自己去拿steer信息"——不打断，大脑下一轮自然消费 |
| 6 | 旧逻辑处置 | 删除 / 归档 archive / 保留 | 归档 archive | 用户："归档旧逻辑代码"——物理隔离防再造 |

## 接口定义

### 共享底层模块（injectBrainMessage——agent loop 注入统一入口）

```
injectBrainMessage(client, brainSessionId, content, opts?: { run?: boolean })
  → 返回 { queued: boolean; skipped?: "busy" }   # queued:false + skipped:"busy" = run=true 且大脑持续 busy 超时放弃（不打断，pit90）
  run=true（默认）：busy 保护——sessionOps.status 查 agent-server 实时状态，RUNNING → 500ms 重试 ≤10s → IDLE 注入 / 超时放弃
  run=false：直接 sessionOps.sendMessage（纯入队，不触发 run、不进打断路径）
  → sessionOps.sendMessage(brainSessionId, content, { run })
```

### e2e-mcp 新增（e2e_steer 工具）

```
e2e_steer {goalId?, content}
  → resolveBrainClient(goalId) 定位大脑会话（复用现有）
  → injectBrainMessage(client, brainSessionId, content, { run: false })   ← 共享底层入队
  → 立即返回 { queued: true }
  → 大脑当前轮结束 → 下次注入（hook 完成信号 run=true）→ kimi 下一轮 prompt 含未消费 user 消息（含 steer）
```

### brain_link hook（injectBrain 改用共享模块）

```
injectBrain（小脑完成信号）：
  构造内容（thought 归并 + tool_call 摘要 + "小脑第 N 步完成"）
  → injectBrainMessage(client, brainSessionId, content, { run: true })   ← 共享底层（busy 保护移入共享模块）
  （节流/熔断/thought 归并专属小脑完成信号，保留在 injectBrain 不共享）
```

### 归档（旧逻辑）

```
src/openhands-mcp/commands/steer.ts + steer.test.ts
  → project_develop_docs/archive/<归档目录>/（旧实现：命令内直接注入/排队轮询）
```

## 成功标准

- [ ] 共享底层 `injectBrainMessage` 抽取（busy 保护 + sendMessage run 参数化）——单测覆盖 busy 重试/超时放弃/run 两态
- [ ] brain_link hook 改用共享模块（injectBrain 构造内容 → injectBrainMessage(run=true)），hook 语义不变（小脑完成信号自动注入）
- [ ] 主 agent `e2e_steer {content}` → injectBrainMessage(run=false) 入队立即返回 { queued: true }（不阻塞、不轮询、不打断）；大脑下一轮消费生效（无 "(No response from ACP server)"）
- [ ] e2e-mcp 工具面 5→6（e2e_steer 加入，tools/list 断言）
- [ ] 旧 steer 逻辑（openhands-mcp 命令面直接注入/排队）归档 archive（含测试），src/ 无残留
- [ ] npm run check --strict / npm test / npm run verify 全绿
- [ ] 端到端复测：主 agent e2e_steer 大脑布局纠偏 → 生效（不打断）

## 待办/开放问题

- brain_link → brain_inner_link 改名（代码/服务名/配置）：语义已登记术语表，代码改名待用户拍板（涉及 service def/README/AGENTS.md/env 配置）
- e2e_steer 与 e2e_intervene 的边界：intervene = 终止（用户叫停），steer = 纠偏（运行中提醒）——语义独立，工具面分开

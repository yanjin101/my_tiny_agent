# Design: e2e 观测机制（观测工具面 + 裁判职责抽离）

> 创建日期: 2026-08-07 08:35
> 修订日期: 2026-08-07（v2 重写：主 agent 观测者 + 裁判职责抽离，依据 spec v2）
> 场景: 按 spec `specs/computer-use/e2e-supervision.md` v2 实现——主 agent = 观测者（只和用户一起看，用户叫停才介入），裁判职责抽离给官方 goal 循环 + errHits 确定性程序，e2e MCP = 观测工具面（约束工具面）

## 0. 一句话（trivial）

主 agent 会话**只挂 e2e MCP**（http 长驻，service 管理）：`e2e_spawn`（给 goal 建大脑，官方 goal 循环）→ **和用户一起 `e2e_observe` 看进度**（不自主判停滞）→ **用户叫停时 `e2e_intervene`**（终止 goal）→ `e2e_result` 收结论（errHits 程序判定）。**裁判 = 官方 judge_goal + errHits，主 agent 不承担裁判判断**。大脑仍用 brain-control cu_* 自主闭环——职责按工具面隔离（主 agent 观测层，大脑业务层），越权形态（主 agent 有 cu_*/screen_*）在挂载层消灭。

## 1. 分层架构

```mermaid
graph TD
    subgraph "主 agent 会话（观测者）"
        MA[主 agent: 只观测 + 用户叫停才介入]
        MA -->|只挂 e2e MCP| E2E[e2e MCP http :8126]
    end

    subgraph "e2e MCP（观测工具面）"
        S[e2e_spawn: 建大脑给 goal]
        O[e2e_observe: 进度快照]
        I[e2e_intervene: 仅用户叫停终止]
        R[e2e_result: 结论 + errHits 验收]
    end

    subgraph "agent-server agent-server :8000"
        REST[会话 / ACP / 事件流]
    end

    subgraph "大脑（闭环执行者）"
        BC[brain-control cu_*: 写 workflow → 驱动小脑 → 复盘 → 迭代]
    end

    subgraph "小脑（执行者）"
        ST[screen-tools screen_*: 感知 / 操作]
    end

    subgraph "裁判（程序化，v2 抽离）"
        JG[judge_goal: LLM 裁判审结果判完成]
        EH[errHits: 确定性验收字段]
    end

    E2E --> S
    E2E --> O
    E2E --> I
    E2E --> R
    S --> REST
    O --> REST
    I --> REST
    R --> REST
    REST --> BC
    BC --> ST
    JG --> BC
    EH --> R
```

**关键**：e2e MCP 只暴露观测工具（无 cu_*/screen_*）；主 agent 不挂 brain-control（看不到 cu_*）；大脑不挂 e2e MCP（不观测自己）。e2e 内部**不再封装 brain_***（brain_* 已删）——直接用官方 goal 端点（objective 注入闭环指令）做起点，goal stop/resume 由官方管理。

## 2. 角色-职责（v2）

| 角色 | 工具面 | 职责 | 不做什么 |
|------|--------|------|---------|
| 主 agent（观测者） | e2e MCP 5 工具 | 建大脑给 goal、e2e_observe/e2e_events 看进度（事件流审计 pit82）、用户叫停时终止、转达结论 | 不裁判、不判停滞、不自主介入 |
| 大脑（闭环执行者） | brain-control cu_* | 写 workflow → 驱动小脑 → 观察 → 复盘 → 迭代 | 不变 |
| 小脑（执行者） | screen-tools screen_* | 感知/操作 | 不变 |
| 裁判（程序化） | 官方 goal 循环 + errHits | judge_goal 审结果 + errHits 确定性验收 | 抽离出主 agent |

## 3. 裁判职责抽离（v2 核心）

**主 agent 不再承担裁判判断**——裁判 = 官方 goal 循环（judge_goal）+ errHits 确定性程序：

```mermaid
graph LR
    subgraph "官方 goal 循环（自治）"
        GC[GoalController: 确定性决策 iteration/上限]
        JG2[judge_goal: LLM 裁判审结果]
    end
    subgraph "mypi 叠加"
        EH2[errHits: 确定性验收字段]
    end
    subgraph "主 agent（退出裁判位）"
        MA2[只和用户一起观测 + 用户叫停才行动]
    end
    GC --> JG2
    JG2 --> EH2
    EH2 --> MA2
```

为什么这是"确定性工程 × Agent 混合驱动"的彻底版：裁判 = 确定性工程（程序 judge_goal + errHits），主 agent = Agent 观测者——约束不再靠主 agent 自觉，靠程序。

## 4. e2e MCP 实现（e2e-mcp.ts，独立 http 长驻）

### 4.1 进程形态

- 独立入口 `openhand_service/tools/e2e-mcp.ts`（tsx 跑，`--http --port 8126`）
- 复用 `createOpenHandsClient`（连agent-server :8000）+ `http-mcp.ts`（streamable-http 传输层）+ 官方 goal 端点（conversation_router.goal start/stop/resume + agent_final_response）
- **进程级单例**（坑 58：http MCP 状态跨请求——本 MCP 无状态，client 单例）
- service-manager 加第 4 个长驻进程 `e2e-mcp`（:8126，pid 文件 + 端口就绪）

### 4.2 工具实现（v2 语义：观测 + 用户叫停终止）

| 工具 | 实现 | 数据源 | v2 语义 |
|------|------|--------|---------|
| `e2e_spawn` | `client.goalStart({ objective: goal 指令模板 })`——goal 指令 = SKILL.md 大脑指令模板（替换 goal/验收占位符）；官方后台自治循环（非单轮 prompt） | agent-server REST POST /conversations + POST /{id}/goal | 起点不变：建大脑会话给 goal |
| `e2e_observe` | `c.status()`（会话状态）+ 官方 GoalStatus（含 verdict）+ 阶段汇报（agent-server 事件） | agent-server REST / 事件 | **观测**（无副作用）——不自主判停滞 |
| `e2e_intervene` | `c.goalStop()/c.abort()/c.finish()`——按 action 分发（stop_goal / abort / finish） | agent-server REST | **仅用户叫停时终止**——无主 agent 自主介入语义 |
| `e2e_result` | 官方 `final_response`（GET /conversations/{id}/agent_final_response）+ goal_memory 复盘落盘确认（读 `goal_memory/<goal>/audits/` 最新 postmortem mtime）+ errHits 确定性验收 | agent-server REST + 文件系统 | **程序判定**（errHits 非空=完成），主 agent 只转达 |

### 4.3 goal 指令模板

e2e_spawn 的 instruction = `goal_runtime/SKILL.md`「建大脑会话的指令模板」替换占位符（goal/验收标准/goal 主题）——**大脑拿到完整闭环协议**（无记忆 agent 自主闭环）。

### 4.4 大脑任务开始机制（SessionStart hook + 环境文件 + AGENTS 注入，2026-08-08 用户定）

> **背景（实证，两轮 e2e 复现）**：大脑的"环境准备（三分屏）"约束力不足——v9/v10 两轮大脑都**读了** workflow 的阶段 0a 但零 `screen_window_move` 布局调用。根因不是"没看到"，是**注入层级错位**：身份认知（为谁干活/用户在看/观测面是义务）被放在 **objective（user 消息）** 里，大脑把它当"任务清单里可权衡的一步"而非"存在方式"。用户定：**任务开始要有程序化机制（kimi 原生，不靠 LLM 自觉），大脑每次启动/重启都重新检查环境文件（用户最新指示）**。

**机制（实证 + 源码双重确认）**：
- **SessionStart hook 对 kimi acp 会话生效（实证 2026-08-08）**：起 `kimi acp` 会话（agent-server spawnwn 大脑同款），config.toml 配 `[[hooks]] event="SessionStart"` 写标记文件 → 会话创建后标记文件**已写入** ✓。kimi acp 是完整 app（KimiHarness → agent-core-v2），加载 `IConfigService` 的 `[[hooks]]` 并执行。
- **startup 和 resume 都触发（源码）**：`SessionCreateSource = 'startup' | 'resume' | 'fork'`（`agent-core-v2/src/session/sessionLifecycleHooks/sessionLifecycleHooks.ts:18`），`SessionExternalHooksService` 在 `onDidCreateSession`（非 fork 源）触发 `SessionStart`——**大脑重启/被打断后 resume 重触发** ✓
- **AGENTS.md 变化自动重载注入（源码）**：`WorkspaceInstructionsService` watch AGENTS.md 文件，变化 → reload + `onDidChange` → profile 服务 re-read → 注入更新（`workspaceInstructionsService.ts` + `instructionsProvider.ts`）✓
- **AGENTS.md = kimi 身份注入通道（源码）**：`prepareSystemPromptContext` → `loadAgentsMdForRoots(deps, brandHome, [workDir])`——按 workDir 的 git root→leaf 目录链收集，注入 system prompt（"injected in full"）

**方案（三层分离）**：

1. **环境文件**（用户最新指示，动态）：`goal_runtime/env.md`——用户随时改（三分屏要求/优先级/最新指示）；**每次大脑启动 hook 重读**
2. **SessionStart hook**（触发机制，kimi 原生）：config.toml `[[hooks]] event="SessionStart"` → 脚本读 `env.md` → 写入 AGENTS.md 注入链（项目根 AGENTS.md 的专属节，hook 管理）
3. **AGENTS.md 注入**（内容通道）：kimi 检测到 AGENTS.md 变化 → 自动重载 → 大脑 system prompt 含最新环境指示

**为什么不是改 workDir / 静态 AGENTS.md（排除理由）**：
- workDir 方案（brain-home 专属目录）：改动 e2e_spawn 默认 workDir = 影响面大、AGENTS.md 注入链依赖 workDir、agent-server不透传 additionalDirs 有读写风险——用户否：**"创建时不是能指定 agentProfile 吗，修改一开始创建时注入的文件就好了"**
- 静态 AGENTS.md：内容写死，用户改环境文件不生效——**环境文件必须动态**（用户最新指示）

**实现改动**：
- 新增 `goal_runtime/env.md`（环境文件：用户最新指示模板，初始含三分屏义务 + 环境准备要求）
- 新增 hook 脚本 `goal_runtime/scripts/session-start-env.mjs`：读 `env.md` → 把内容渲染成 AGENTS.md 专属节（`## computer-use 大脑环境指示（hook 维护）`）追加到项目根 `AGENTS.md`（幂等：先删旧节再插新节）
- 注册 hook：`config.toml`（用户级）或项目级——**落点待定：用户级 config.toml 对 kimi acp 会话生效（已实证），项目级需验证 kimi acp 是否加载项目 config**
- `SKILL.md` 指令模板：环境准备段改为"先确认环境文件已注入（hook 自动），再执行"

**验收（可机检）**：① 起 kimi acp 会话 → `AGENTS.md` 出现"环境指示"节（hook 写入）② 改 `env.md` 内容 → 重启会话 → AGENTS.md 节更新（重读生效）③ 两轮 e2e 观察大脑首次动作 = 环境准备（三分屏布局调用 > 0）。

### 4.4.1 落地补充（2026-08-12 约束 3，plan 35——本项目落点定稿）

> §4.4 是参考源定稿设计（参考源 = MYPI_REF，未实现）。本项目落地需定落点：

**本项目落点（源码取证 + 既有先例）**：

1. **env.md 位置**：`.mypi/goal_memory/env.md`——goal_memory 是大脑外化状态家（types.ts:43 默认 `{root}/.mypi/goal_memory`），env.md 是用户给大脑的最新指示（用户随时改，hook 每次 SessionStart 重读）。不放项目根（根目录白名单硬规则）。
2. **hook 脚本位置**：`.agents/hooks/session-start-env/handler.mjs`——对齐现有 `.agents/hooks/test-guard/` 结构（handler.mjs）。逻辑：workDir 项目检测（env.md 存在）→ 读 env.md → 渲染 AGENTS.md 专属节 `## 大脑环境指示（hook 维护）` → 幂等更新项目根 AGENTS.md（内容相同跳过写入——防每次 SessionStart 产生 git diff）。
3. **hook 注册**：用户级 `~/.kimi-code/config.toml` `[[hooks]] event="SessionStart"`——源码取证 config.toml 只加载用户级（agent-core/src/config/path.ts:13，仅 homeDir + configPath 显式传参；agent-core-v2 projectLocalConfig 只支持 local.toml additionalDirs）。既有先例：PreToolUse test-guard + Stop compliance-self-check 已注册用户级。**脚本 workDir 项目检测防污染其他项目**（非本项目 env.md 不存在 → no-op）。
4. **AGENTS.md 专属节通用化**：hook 写入的节对**所有加载项目根 AGENTS.md 的 kimi 会话生效**（主 agent / 大脑 / 小脑——AGENTS.md 按 workDir git root→leaf 收集注入）。三分屏义务对主 agent 观测者同样有意义（主 agent 不碰屏幕 = 观测者纪律），节内容设计成通用观测纪律。**节模板必须过 check**（doc-flow-diagram 若含流程描述会要求 mermaid 图——节内容写"指示/义务"不写"步骤"；doc-reference-freshness 不引用路径/诊断码）。
5. **e2e-mcp.ts GOAL_INSTRUCTION_TEMPLATE**：加回「环境准备（三分屏）」段（e2e-mcp.ts:60-85 内联模板裁剪了三分屏——约束 3 补回：大脑闭环第一义务 = 确认 env.md 已注入 + 三分屏就位（小脑 screen_* 布局，主 agent 不碰屏幕坑 34））。

### 4.4.2 Bash 门控（per-run 注入 + approval-gate agent-server回调，2026-08-12 终局——源码取证 + 集成验证实证）

> 背景：用户指出"大脑不应该自己决策点开左下角 vscode 图标打开吗 或许只有禁用才能彻底根除走捷径行为"——大脑/小脑必须物理禁 bash，三分屏操作面只能走小脑 screen_* 点图标（用户路径）。**门控位置 = agent-server `request_permission` 回调**（approval-gate monkey-patch）。

**机制（源码实证 + 端到端铁证，2026-08-12）**：

```
openhands 建会话传 sessionMode: "default"（ACP modeId → acpModeToToggles('default').permission = manual）
  → openhands acp_session_mode → set_session_mode('default')（acp_agent.py:2919）→ kimi setMode('default') → setPermission(manual)
  → kimi permissionPolicyService policy 链：manual → 非 yolo/auto → Bash 不在
    DEFAULT_APPROVE_TOOLS（default-tool-approve.ts：Read/Grep/Glob/WebSearch/Agent/Goal 系列——不含 Bash）
    → 兜底 FallbackAsk（fallback-ask.ts）→ kind: 'ask'
  → kimi 产 ask（wire interaction.request approval）→ 发 session/request_permission（ACP client SDK
    acp/client/router.py 自动路由）→ agent-server _OpenHandsACPBridge.request_permission 回调（acp_agent.py:1410）
  → approval-gate monkey-patch 三态门控：Bash → DeniedOutcome(cancelled) reject（端到端铁证
    `Tool "Bash" was not run because the approval request was cancelled.`）；白名单（screen_*）→ approve；
    其他 → 放行
```

**关键取证**：
- **mode 决定审批流**：manual 产 ask（agent-server回调被调，approval-gate 可拦截）/ **yolo/auto 直接 approve**（`yolo-mode-approve`/`auto-mode-approve` policy 在 fallback-ask 之前——agent-server回调零调用，门控不参与）。**yolo 实验 ≠ manual 结果**（2026-08-12 教训：曾 6 方向曲解源码）
- **kimi 的 mode 来源（双通道）**：① **per-run 注入（推荐）**：openhands `acp_session_mode` → `set_session_mode('default')`（acp_agent.py:2919——kimi unknown provider 时**显式传才生效**，之前未传导致 mode_id=None 跳过）→ kimi `setMode` → `setPermission`；② **用户 config**：`~/.kimi-code/config.toml` `default_permission_mode`（agent-core-v2 `bindBootstrap` :197 应用）——per-run 注入优先且**主 agent 不受影响**（2026-08-12 端到端铁证）
- **ACP `session/new` 参数**只有 `_meta`/`additionalDirectories`/`cwd`/`mcpServers`（无 agent/工具面参数——排除 agent 文件 disallowedTools 路线；workspace `.agents/agents/*.md` 发现但不激活，ACP 会话无 profileName 选择）
- **agent-server回调收到 ACP `ToolCallUpdate`**（字段 `title`/`raw_input`/`tool_call_id`，**无 name/tool**）——approval-gate `_tool_name`/`_layout_reject` 必须用 title/raw_input 提取（2026-08-12 修复；初版只提取 name/tool → 空 → pass → auto-approve 放行）
- **Bash 在 kimi 进程内执行**：openhands agent-server `create_terminal` 等 `raise NotImplementedError("ACP server handles terminal operations")`（未声明 terminal 能力）——agent-server只能事后收事件，唯一拦截点 = request_permission 回调

**落地**：
1. **per-run 注入**：openhands 建大脑/小脑会话传 `sessionMode: "default"`（transport sessionMode → `acp_session_mode` → `set_session_mode('default')` → kimi `setMode('default')` → `setPermission(manual)`）——**主 agent 独立会话不传保持 yolo，无需改全局 config**（2026-08-12 端到端铁证：yolo config + sessionMode=default → Bash reject）。**备选**：全局 config `default_permission_mode = "manual"`（影响主 agent，需 /yolo 覆盖）。**状态：✅ 已验证（plan 35）**
2. **approval-gate 注入落地**：agent-server 启动 wrapper exec `approvalGatePatchCode()` 生成的 Python monkey-patch（`_OpenHandsACPBridge.request_permission` 门控）——service-manager 选型 = wrapper 方案（`.mypi/service/agent-server-wrapper.py` 预加载 acp_agent → exec patch → `runpy.run_module("openhands.agent_server")`），patch 单一事实源 = `approvalGatePatchCode()`（service-manager import src/openhands-client/approval-gate.ts）。**已实现 + 集成验证（plan 35）**
3. **门控规则**：三态决策 `decideApprovalGate`——布局保护（reject）→ Bash（reject）→ 白名单（approve）→ 其他（pass）；布局保护 > 白名单（screen_window_move 仍 reject）；`APPROVAL_GATE_ENABLED` 开关保留。**已实现（plan 35）**

**注意（manual 模式副作用）**：manual 下所有非默认工具都 ask——白名单工具（screen_*）也走agent-server审批（程序化秒批，多一次 ACP 往返，延迟可接受）；kimi 默认 approve 工具（Read/Grep/WebSearch 等）不触发（policy 第 10 条命中）——正常闭环不受影响。

## 5. 主 agent 挂载（约束工具面）

`.kimi-code/mcp.json`：

```json
{
  "mcpServers": {
    "e2e": { "transport": "http", "url": "http://127.0.0.1:8126/mcp" }
  }
}
```

- 移除 brain-control 注册（主 agent 不再直接见 brain_*/cu_*）
- 主 agent 工具面 = e2e_* 4 个工具（+ 宿主内置工具如 bash/read——用于 service start/stop、cron）
- **注意**：主 agent 的"宿主工具"（bash）仍可用（service/cron 需要）——e2e MCP 约束的是"computer-use 业务面"（cu_*/screen_* 不可见），不约束宿主 shell

## 6. 主 agent cron 语义（v2）

**从"判停滞介入"降级为"空闲唤醒提醒用户看进度"**：

- 停滞判定归官方 goal 循环（PAUSED/ERROR/STUCK 早停）——mypi 不重复实现
- 主 agent cron 只做：空闲时唤醒，提醒用户"大脑还在跑，来看进度"（e2e_observe）
- cron prompt 写法：不含判停滞逻辑，只含"提醒用户观测"语义

## 7. skill 升级（观测者指南）

`computer-use-screen-operator/SKILL.md` 升级为**观测者定位**：

- 角色：**观测者，不是裁判、不是执行者**——大脑执行闭环，官方 goal 循环 + errHits 裁判，主 agent 只和用户一起看
- 流程：`service start` → `e2e_spawn`（给 goal，官方 goal 循环）→ **和用户一起 `e2e_observe` 看进度** → 用户叫停时 `e2e_intervene` → `e2e_result` 转达结论 → `service stop`
- 工具面约束：**只能用 e2e 工具**（不直接调 cu_*/screen_*——坑 34）；宿主工具（bash/service/cron）照常用
- **不自主判停滞介入**：停滞判定归官方 goal 循环早停；主 agent cron 只做空闲唤醒提醒用户看进度

## 8. 关键流程（时序）

```mermaid
sequenceDiagram
    participant UA as 用户
    participant MA as 主 agent（观测者）
    participant E2E as e2e MCP
    participant Shell as agent-server agent-server
    participant Brain as 大脑（cu_* 闭环）
    participant Judge as 官方 goal 循环

    UA->>MA: 开始 goal 观测
    MA->>E2E: service start
    MA->>E2E: e2e_spawn { goal, 验收 }
    E2E->>Shell: POST /conversations + goal
    Shell->>Brain: 建大脑会话，启动闭环
    Brain->>Brain: 写 workflow → 驱动小脑 → 复盘 → 迭代
    loop 用户与主 agent 一起观测
        UA->>MA: 看进度
        MA->>E2E: e2e_observe
        E2E->>Shell: 会话状态 / GoalStatus
        E2E-->>MA: 进度快照
        MA-->>UA: 转达进度
    end
    Judge->>Brain: judge_goal 审结果判完成
    Brain-->>Shell: goal 完成（final_response + errHits）
    alt 用户叫停
        UA->>MA: 叫停
        MA->>E2E: e2e_intervene { stop_goal }
        E2E->>Shell: goal stop（可 resume）
    end
    MA->>E2E: e2e_result
    E2E->>Shell: GET final_response
    E2E-->>MA: 结论 + errHits 验收
    MA-->>UA: 转达结论（errHits 非空 = 完成）
    MA->>E2E: service stop
```

## 9. 迁移步骤（plan 输入）

1. 实现 `e2e-mcp.ts` v2 语义（复用 client + http-mcp + 4 工具，intervene 收窄为"用户叫停终止"）
2. service-manager 加 e2e-mcp 长驻进程（:8126）
3. `.kimi-code/mcp.json` 注册 e2e（移除 brain-control）
4. skill 升级（观测者定位：不自主判停滞，cron 只做空闲唤醒提醒）
5. 测试：e2e-mcp 单元测试（4 工具 mock）+ 集成（service start 后 tools/list 只有 e2e_*）
6. e2e 验证：主 agent 经 e2e MCP 观测大脑闭环（errHits 非空）

## 10. 风险

| 风险 | 缓解 |
|------|------|
| 主 agent 宿主工具（bash）仍可读/操作屏幕（绕过 e2e MCP） | 宿主工具是 kimi 侧能力，mypi 无法约束——**e2e MCP 约束的是"computer-use 业务面"**，宿主 shell 属主 agent 自有能力（设计边界：skill 说明"业务面只用 e2e MCP"） |
| e2e_observe 进度快照数据源（agent-server 事件/GoalStatus） | 复用agent-server REST c.status + 官方 GoalStatus——先确定性（状态字段），阶段汇报为增强 |
| e2e_result 的 goal_memory 落盘确认 | 读 audits 最新 postmortem mtime（复盘已写）——brain 侧 cu_review 是唯一写通道（已白名单校验） |
| "用户叫停才介入"的触发形态 | e2e_intervene 只暴露终止类 action（stop_goal/abort/finish），无介入类 action——工具面语义即约束；skill 说明"只在用户叫停时调用" |
| 主 agent 遗忘"不自主判停滞" | skill 观测者定位写死 + e2e_intervene 无自主介入语义（工具面收窄）——双保险 |

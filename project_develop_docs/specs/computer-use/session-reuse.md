# Spec: computer-use 角色级固定会话（会话复用架构 + 堆积修复）

> 创建日期: 2026-08-08 22:30
> 场景: 端到端测试发现agent-server `workspace/conversations/` 下堆积 50 个会话（每轮 e2e 新建大脑+小脑一对，从不复用）。用户定：**角色级固定会话**——大脑一个固定会话 id、小脑一个固定会话 id，跨轮次复用（初次创建，之后 resume）。执行者是带记忆的有状态 agent（对用户的记忆 + 工作/任务记忆），每轮新建 = 每次失忆，破坏架构定位。

## 业务场景

computer-use 闭环（大脑 + 小脑两级被管会话）当前**每轮 e2e 都新建会话**：
- 大脑：`e2e_spawn` → `goalStart` → 本地 state 每次 e2e 前被清理 → `sessionNew`
- 小脑：`cu_run` → `rmSync engine.state` + 重建 target → `run()` 无条件 `sessionNew`

结果：被管会话目录堆积（实测 50 个），且**执行者每轮失忆**（new_session = 全新 kimi session，无跨轮记忆）。与"执行者是带记忆的有状态 agent"的架构定位矛盾（用户 2026-08-08 拍板）。

## 术语（本 spec 内）

| 术语 | 含义 |
|------|------|
| 角色级固定会话 | 每个角色（大脑/小脑）绑定一个固定会话 id，跨轮复用 |
| 执行者记忆 | kimi session 内累积的历史（对用户的记忆 + 工作记忆）——**复用会话 = 保留记忆** |
| 会话 id | agent-server conversationversation UUID（持久化在本地 StateStore） |
| kimi session id | kimi acp 侧 `session_<uuid>`（agent-server bashe_state.json 持久化，恢复时 load_session） |

## 功能范围

### 什么要做

1. **大脑/小脑各一个固定会话 id，跨轮次复用**（初次创建，之后 resume/goal 续跑）
2. **会话堆积修复**：不再每轮新建 → agent-server目录不膨胀（已有 50 个历史会话归档/清理一次）
3. **坑 50 矛盾解决**：本地 StateStore 区分"会话 id（持久）"与"任务状态（每轮重置）"——复用 id 不阻塞新任务
4. **执行者记忆保留**：复用会话 → kimi 历史累积 → 大脑/小脑带跨轮记忆

### 什么不做（Out of Scope）

- **不做"忽略旧任务"注入**——那是 e2e 测试体系的目标（探索无先验知识自主探索能力，测试时注入控制变量），不是本架构的默认行为（用户 2026-08-08 明确：执行者带记忆是架构，忽略旧任务是测试）
- **不做会话历史清理原语**——kimi 协议无"空历史恢复"通道（调研已证：load_session 无 history 参数），复用即累积；历史管理靠执行者记忆 + goal_memory 外化状态，不在本 spec
- **不做 kimi 侧会话 id 管理**——agent-server bashe_state.json 自动持久化 acp_session_id，恢复时 load_session（agent-server 原生机制）
- **不删除已有 50 个历史会话的清理工具**——归档方式另行决定，本 spec 只保证不再新增

## 约束

- 复用会话 = kimi 历史累积（不可避，协议无清空通道）——**跨轮任务上下文会累积**，靠 workflow/指令语义区分任务边界
- 每轮任务干净性**不是**本 spec 目标（那是测试注入的）；架构默认执行者带记忆
- 本地 StateStore 是镜像（agent-server才是权威，坑 50 教训）——修复不能破坏"agent-server状态为准"原则
- 大脑/小脑的工具面/职责不变（e2e-mcp 观测 + brain-control 驱动）

## 核心决策（用户拍板记录）

| 决策 | 内容 | 理由（用户原话/讨论结论） | 落点 |
|------|------|--------------------------|------|
| 会话复用 | **角色级固定会话**——大脑/小脑各一个固定会话 id，跨轮复用（初次创建，之后 resume） | 用户观察到"反复创建 session 肯定有问题，初次使用创建但是后面就是 resume 了"；执行者是带记忆的有状态 agent（对用户 + 工作记忆），每轮新建 = 每次失忆 | §功能范围 + design 会话生命周期 |
| 记忆语义 | **执行者带记忆是架构**；"忽略旧任务"是测试注入的控制变量 | "a 忽略旧任务 是处于spawn执行者语境之下说的 执行者是带记忆的状态的...忽略旧任务是我端到端测试时想要探索现有架构能不能在agent没有先验知识的情况下自主探索完成任务的能力 是测试体系不是架构" | §Out of Scope |
| 堆积修复 | 不再每轮新建 → agent-server目录不膨胀；历史 50 个另归档 | 会话堆积 = 每轮新建的副作用，复用后根治 | §功能范围 |

## 决策过程（wayfinder：每轮新建 vs 复用的决策地图）

| # | 决策点 | 选项 | 选择 | 为什么（含排除理由） |
|---|--------|------|------|----------------------|
| 1 | 会话创建策略 | 每轮新建（现状）vs 角色级固定会话 | **角色级固定会话** | 每轮新建 = 执行者失忆 + 目录堆积 50 个（实测）；复用 = 保留记忆 + 不堆积。用户："反复创建 session 肯定有问题" |
| 2 | 复用形态 | 复用会话历史（A）vs 复用 id + 每轮清空（B） | **A 复用会话历史** | 用户选 A："忽略旧任务是测试注入，执行者带记忆是架构"——B（每轮清空）无现成原语（kimi 协议无空历史通道），且违背"执行者带记忆"定位 |
| 3 | 坑 50 矛盾 | 继续删 state（现状）vs 区分 id 与任务状态 | **区分 id 与任务状态** | 删 state = 丢会话 id = 无法复用；区分后：id 持久、任务状态每轮重置——复用不阻塞新任务 |
| 4 | 跨轮任务边界 | 依赖 workflow/指令语义 vs 历史清理 | **依赖 workflow/指令语义** | kimi 无历史清理原语（调研已证：load 无 history 参数、fork 共享 kimi 会话、navigate 只清agent-server 层）；任务边界靠执行者理解 + goal_memory 外化 |

## 测试接缝

- 单元：StateStore 区分 id/任务状态（id 持久、任务状态重置）
- 集成：连续两次 e2e_spawn/cu_run → 第二次复用同一会话 id（agent-server conversationversations 目录不新增）
- 端到端：两轮 goal → 大脑/小脑会话 id 不变 + agent-server目录数量稳定

## 验收标准（成功标准，可机检）

- [ ] 1. 连续两次 e2e（同一角色）→ 被管会话 id 复用（第二次不新建，`conversations/` 目录数量不增）
- [ ] 2. 小脑连续两次 cu_run → 复用同一会话 id（`conversations/` 不新增）
- [ ] 3. 复用后新任务不被旧 running 状态阻塞（坑 50 不复发：任务状态每轮重置，id 保留）
- [ ] 4. 大脑/小脑跨轮记忆保留（kimi 历史累积，第二次能引用第一次的上下文）
- [ ] 5. 全量测试通过 + check 通过

## 关联文档

- 上游架构决策：`specs/computer-use/architecture.md`（D8/D9：两级被管会话 + e2e 监督入口）
- 消费层模块：`specs/modules/openhands-client.md`（状态机/命令）
- 观测机制：`specs/computer-use/e2e-supervision.md`（e2e_spawn 建大脑）
- 坑 50 背景：`audits/postmortem-2026-08-06-d8-brain-acp-implementation.md`

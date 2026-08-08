# 调研：OpenHands / Agent Canvas — Agent 控制中心
> 场景: 调研 OpenHands/Agent Canvas Agent 控制中心

> 来源：https://github.com/OpenHands/agent-canvas（原 All-Hands-AI/OpenHands）
> 时间：2026-07-28

## 一、项目概览

OpenHands 经历了品牌演变：
- **原名 OpenHands**（All-Hands-AI）→ 开源的 AI 编码 agent
- **现名 Agent Canvas**（OpenHands 组织）→ **自托管开发者控制中心**，用于运行和编排多个编码 agent

它不是一个 agent，而是一个**管理多个 agent 的运维平台**。

## 二、核心定位

> "The self-hosted developer control center for coding agents and automations."

**不是造一个 agent，而是管一堆 agent。**

```
Agent Canvas（控制面板 UI）
    │ 连接多个后端
    ├── OpenHands Agent（自带）
    ├── Claude Code（ACP 协议）
    ├── Codex（ACP 协议）
    ├── Gemini（ACP 协议）
    └── 任何 ACP 兼容 agent
```

关键能力：
- **多后端切换** — 本地、Docker、VM、云之间无缝切换
- **Automations** — 定时/事件触发的自动化工作流（Slack、GitHub、Linear）
- **ACP 协议** — Agent-Client Protocol，标准化 agent 通信

## 三、架构

```
Agent Canvas UI（Web UI）
    │ HTTP/REST
    ▼
Agent Server（每台机器一个）
    │ 管理多个 agent 进程
    ├── 运行 agent（docker/本地/VM）
    ├── 隔离文件系统
    └── 失败恢复
    │
    ▼
Automation Server（可选）
    ├── 定时任务
    ├── Webhook 触发
    └── Slack/GitHub/Liner 集成
```

## 四、与 Overseer 的对比

| 维度 | OpenHands / Agent Canvas | Overseer |
|------|-------------------------|----------|
| 定位 | 管理多个 agent 的运维平台 | 单 agent 行为审计模块 |
| 目标用户 | 团队/DevOps | 个人开发者 |
| 架构 | Web UI + REST API + Docker | Shell Hook + MCP Server + CLI |
| agent 关系 | 管理多个 agent（父->子） | 审计单个 agent（旁观者） |
| 部署 | Docker / VM / Cloud | `node install.mjs` 一键装 |
| 规模 | 团队级、生产级 | 个人级、轻量级 |
| 自动化 | 定时/事件触发工作流 | Hook 事件触发检测 |
| 记忆 | 无专门的记忆系统 | 纠正记录 Skillpack |
| 审计 | 无（只管跑 agent，不审计行为） | 核心能力 |
| 注入 | 用户主动看 UI / Slack 通知 | Shell Hook 自动注入 |

## 五、关键发现

### 5.1 ACP 协议

Agent Canvas 推动的 Agent-Client Protocol（ACP）值得关注——它标准化了"怎么把一个 agent 作为后端跑"。

这和 Overseer 的 MCP 是互补关系：
- **MCP** = agent 怎么调工具、读记忆（工具层）
- **ACP** = 怎么启动/停止/管理 agent（运维层）

Overseer 目前用 Shell Hook 触发，不依赖 ACP。

### 5.2 Automation Server

Agent Canvas 的 Automation Server 和 Overseer 的审计子 Agent 有相似之处——都是常驻后台进程。区别：
- Automation Server 只管"定时跑任务"
- 审计子 Agent 需要的是"持续观察 + 跨调用推理"

### 5.3 不是 Overseer 的竞品

OpenHands 解决的是"怎么管一堆 agent"的问题，Overseer 解决的是"怎么让单个 agent 更靠谱"的问题。
两者可以共存——Overseer 作为 OpenHands 管理下的 agent 的一个增强模块。

## 六、结论

| 判断 | 说明 |
|------|------|
| **OpenHands 不是 Overseer 的替代品** | 它管 agent，Overseer 审 agent，解决不同问题 |
| **ACP 协议值得关注** | 如果未来要管理多个 agent，ACP 是标准方向 |
| **双脑构想不依赖 OpenHands** | 用户说的"影子分身"是 subconscious 概念，OpenHuman 的 subconscious 比 OpenHands 更接近 |
| **Overseer 的轻量路线不变** | OpenHands 需要 Docker/VM，Overseer `node install.mjs` 搞定 |

**一句话：OpenHands 证明了"多 agent 管理"的市场需求，但 Overseer 的差异化（轻量 + 审计 + Shell Hook 注入）不冲突。**

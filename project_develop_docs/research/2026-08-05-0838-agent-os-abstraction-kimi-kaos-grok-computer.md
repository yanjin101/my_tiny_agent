# 调研：Agent 操作系统抽象——Kimi KAOS / Grok Computer 与 mypi 启示

> 调研日期: 2026-08-05
> 来源:
> - Kimi Code 仓库: https://github.com/MoonshotAI/kimi-code（本地镜像 `D:/learn/agent/kimi-code`，`packages/kaos/`）
> - Grok Build 仓库: https://github.com/xai-org/grok-build（本地镜像 `D:/learn/agent/grok_build`，`crates/xai-grok-tools/src/computer/`）
> 场景: 用户观察"grok build 和 kimi code 都不约而同做了类似 agentic os 的模块，把系统抽象成 bash 和文件系统"——验证该观察并评估对 mypi 的架构启示

## 核心发现（一句话）

**Kimi Code（KAOS）与 Grok Build（Computer）独立地做了同一件事：把操作系统抽象成 agent 可编程的统一接口（路径/文件/进程 5 组能力，terminal+fs 两个 trait）——这不是"恰好有 bash 和文件工具"的拼凑，而是显式建模的"agent 操作系统抽象"。**

## 与 mypi 的相关性

**能借鉴**：mypi 的 Bash/Read/Edit 工具已在"工具直接操作系统"的方向，但缺 KAOS/Computer 这样的**统一抽象层**（本地/SSH/容器可插拔）——工具层重构时可直接参考两家的接口设计（Kimi 的 Kaos 5 组能力 + Grok 的 Computer 双 trait）。computer-use（屏幕 OCR）是**独立价值轨道**——AI+RPA 感知-决策-动作-确认闭环的"具身智能最小验证场"（2026-08-05 用户观点，见 §五 补充），不是"兼容层"也不是"主角/配角"之分。

**不能照搬**：两家都是大厂产品、抽象深度（SSH/容器后端、OS 级沙箱、shell 状态持久化）远超 mypi 需要；mypi 应取"接口形状"而非完整实现。

---

## 一、Kimi Code：KAOS（Kimi Agent Operating System）

### 证据

`packages/kaos/src/kaos.ts:5-11` 接口原文：

> "Kimi Agent Operating System (KAOS) interface. This is the core abstraction that allows the agent to interact with different execution environments (local, SSH, containers, etc.) through a unified API."

`packages/kaos/src/process.ts:5-9`：

> "The interface is intentionally minimal so it can be backed by local child processes, SSH sessions, or container runtimes."

### 接口设计（5 组能力）

```
Kaos 接口（packages/kaos/src/kaos.ts）
├── 路径操作   pathClass / normpath / gethome / getcwd
├── 目录操作   chdir / withCwd / iterdir / glob
├── 文件操作   readBytes / readText / readLines / writeBytes / writeText / mkdir
├── 进程执行   exec / execWithEnv → KaosProcess（完整生命周期：超时/信号/输出）
└── 环境探测   osEnv（OS/Shell 探测，environment.ts）
```

- `withCwd()` / `withEnv()` 返回**派生 Kaos**（函数式环境派生——环境不变性）
- 两个实现：`LocalKaos`（node child_process）+ `SSHKaos`（ssh2/SFTP，含 stat 奇偶性/符号链接/glob 一致性测试）

### 工具层接线（全部构建在 Kaos 之上）

- `packages/agent-core/src/agent/index.ts:79`：`readonly kaos: Kaos` 注入所有内置工具
- `packages/agent-core/src/tools/builtin/shell/bash.ts:13`：**"Execution goes through Kaos, never directly via node:child_process."**（强制约束）
- 文件工具（Read/Write/Edit/Glob/Grep）全部走 `this.kaos.readText/writeText`

### agent 特化设计（不只是"跑命令"）

| 设计 | 证据 |
|------|------|
| 工作目录管理 | `cd '<quoted>' && <command>` 包装，Windows 路径翻译 |
| 超时体系 | 前台 60s/5min、后台 10min/24h；**超时自动转后台不杀** |
| 两阶段 kill | SIGTERM → 5s grace → SIGKILL（background/index.ts:163） |
| 输出截断落盘 | 50k chars 截断 + 落盘 + 给 task_id/output_path 供 Read 分页 |
| 环境净化 | NO_COLOR=1 / TERM=dumb / GIT_TERMINAL_PROMPT=0 |
| 路径安全 | shared-prefix 逃逸阻断、workspace+additionalDirs 边界、敏感文件过滤 |

---

## 二、Grok Build：Computer（terminal + file_system 双 trait）

### 证据

`crates/xai-grok-tools/src/computer/types.rs:347`：

```rust
/// Contains the computer struct which provides access to both the terminal and the fs
pub struct Computer {
    pub terminal: Arc<dyn TerminalBackend>,
    pub file_system: Arc<dyn AsyncFileSystem>,
}
```

### 接口设计

```
TerminalBackend trait（types.rs:261）           AsyncFileSystem trait（types.rs:47）
├── run / run_background                        ├── read_file → Vec<u8>
├── get_task / kill_task                        ├── write_file
├── kill_foreground_by_owner                    └── delete_file
├── kill_all_background_by_owner                实现：LocalFs（Windows 瞬态写锁重试）
├── wait_for_completion                             / MockFs（测试）/ AcpSessionFs（远程）
├── list_tasks（上下文压缩用）
└── reparent_notifications
实现：LocalTerminalBackend / AcpTerminalBackend
```

- **可插拔**：本地 spawn + ACP 协议远程（两套后端同一 trait）
- **shell 状态持久化**（`local/shell_state.rs`）：交互式 shell 的环境变量/cwd/别名/函数**快照重放**到新进程——模拟"同一个持久 shell"（`ShellKind` 检测 + 加载用户 rc 文件）
- **OS 级沙箱**（`xai-grok-sandbox/`）：Landlock/Seatbelt/seccomp，启动时应用一次，覆盖 tokio::fs 与子进程
- **权限管线**：exec 风险检测 + shell 访问评估 + 记忆授权 + PreToolUse hooks

---

## 三、三方对比：agent 访问系统的三种范式

```mermaid
graph TD
    subgraph 范式1["接口化（Kimi KAOS / Grok Computer）"]
        A[agent] -->|统一接口调用| B[Kaos / Computer 抽象层]
        B --> C[本地进程]
        B --> D[SSH / 容器]
        B --> E[ACP 远程]
        C & D & E --> F[真实操作系统]
    end
    subgraph 范式2["网页化（用户设想 agentic web OS）"]
        G[agent] -->|DOM 直读| H[网页系统]
        H --> I[模拟环境]
    end
    subgraph 范式3["屏幕化（mypi computer-use 现状）"]
        J[agent] -->|OCR 猜| K[屏幕像素]
        K --> L[任意 GUI]
    end
```

| 范式 | 代表 | 速度 | 可靠性 | 通用性 | 本质 |
|------|------|------|--------|--------|------|
| **接口化** | KAOS / Computer | 毫秒级 | 确定性 | 本地/SSH/容器 | 系统以 agent 可读结构暴露 |
| **网页化** | 用户设想 | 毫秒级 | 确定性 | 仅网页内 | 重做交互层为网页 |
| **屏幕化** | mypi OCR | 秒级 | 概率性 | 任何 GUI | 让 agent 适应人类交互层（但闭环=具身智能最小验证场，见 §五） |

**核心判断**：Kimi 与 xAI 都选择了**接口化**（不是网页化）——不重做系统，而是把**真实系统**抽象成 agent 可编程接口。这比网页 OS 更轻、更通用，且是三家"AI-native"的共同落地形态：**让系统以结构化方式暴露自己，而不是让 agent 去"看"**。

---

## 四、对 mypi 的启示与 roadmap

### 现状定位

mypi 的 Bash/Read/Edit 工具已属"接口化"方向（工具直接操作系统），但缺**统一抽象层**：
- 无 Kaos/Computer 式接口（本地/远程/容器不可插拔）
- computer-use（屏幕 OCR）= 范式 3（屏幕化）——速度/可靠性受限，但**感知-决策-动作-确认闭环有独立范式价值**（见 §五）

### 借鉴点（按优先级）

1. **Kaos 接口形状**（最高价值）：5 组能力（路径/目录/文件/进程/环境）抽象成 `SystemInterface`——为将来 SSH/容器/远程后端留口
2. **Computer 双 trait 结构**：terminal + fs 分离，各自可插拔——与 mypi openhands-client 的 Transport 可插拔模式同构
3. **agent 特化语义**（已部分具备）：超时转后台、输出截断落盘、两阶段 kill、环境净化——mypi 可对照补齐
4. **shell 状态持久化**（远期）：交互式 shell 快照重放——mypi 单进程场景暂不需要，多会话后台任务时有用

### Roadmap 建议（写入 specs/product.md）

- **P1（近期）**：工具层抽 `SystemInterface` 抽象（对齐 Kaos 5 组能力），本地实现先行；computer-use 作为独立轨道持续打磨（P-CU，见 §五）
- **P2（中期）**：SystemInterface 增加远程后端（SSH/ACP，参考 Grok AcpTerminalBackend）——agent 可操作远程环境
- **P3（远期，方向验证）**：评估"网页化"作为 AI-native 环境的可选形态——但优先接口化（Kimi/xAI 已证实的路线），网页化仅作特定场景（如 e2e 验证目标渲染成网页 + DOM 通道）的补充

---

## 五、补充：OCR 闭环是"具身智能最小验证场"（2026-08-05 用户观点）

> 用户原话（2026-08-05）：「OCR 的方案也不是兼容旧系统这么 dirty work 的工作，因为把 AI+RPA 流程闭环清楚了，对未来多模态甚至现实世界的具身智能都有极其优秀的最佳实践典范」

**观点**：computer-use（屏幕 OCR）不是"过渡兼容层"——它把 **AI + RPA 的感知-决策-动作-确认闭环**完整跑通：

```
感知（OCR/窗口事实源）→ 判断（确定性信号 + 语义理解）→ 动作（白名单工具）→ 确认（content_changed 验证）
```

**为什么这是具身智能的最小验证场**：现实世界具身智能（机器人操作物理环境）的本质正是这个闭环——感知物理世界（传感器）→ 判断状态 → 动作（机械臂/移动）→ 确认效果（反馈校验）。屏幕操作与物理世界操作共享同一闭环骨架：

| 闭环环节 | 屏幕版（mypi computer-use） | 物理版（具身智能） |
|---------|---------------------------|-------------------|
| 感知 | OCR / window-facts / 区域聚焦 | 视觉传感器 / 触觉 / 位姿 |
| 判断 | 确定性信号（content_changed/no_progress/errHits）+ LLM 语义 | 状态估计 + 策略决策 |
| 动作 | screen_* 白名单工具 | 机械臂关节 / 移动指令 |
| 确认 | 动作后感知验证生效 | 力反馈 / 视觉伺服校验 |

**对 mypi 的定位意义**：computer-use 是 mypi 的"具身智能最小验证场"——在屏幕这个"可控的物理世界代理"上，把闭环的每一环（感知的可靠性、判断的约束强度、动作的确定性、确认的反馈回路）打磨到极致；这些经验直接迁移到未来多模态/物理世界场景。**与工具层接口化（§四）并行演进**：接口化解决"agent 如何结构化访问系统"，computer-use 解决"agent 如何在不可结构化访问时仍能闭环操作真实环境"——两条腿，不互相替代。

---

## 参考

- [Kimi Code GitHub](https://github.com/MoonshotAI/kimi-code)（`packages/kaos/` + `packages/agent-core/src/tools/builtin/`）
- [Grok Build GitHub](https://github.com/xai-org/grok-build)（`crates/xai-grok-tools/src/computer/` + `xai-grok-sandbox/`）
- 用户观察原话（2026-08-05）："grok build 和 kimi code 都不约而同做了类似 agentic os 的模块，把系统抽象成 bash 和文件系统"

# ACP 被管会话的文件可见性：协议无白名单配置，当前栈零代码约束（权限安全）

> 创建日期: 2026-08-07 06:50
> 场景: mypi 大脑/小脑（kimi acp 被管会话）文件可见性设计——发现"归档先验对大脑不可见"仅为文字约束，追查 ACP 协议/两端实现后确认**权限安全缺口**：协议无创建时读白名单，kimi 与 openhands-sdk 均未实现目录范围限制，被管 agent 可读任意文件。涉及被管 agent 权限边界，记为研究报告（高价值，防复发）

## 0. 结论先行（trivial）

**被管 agent（kimi acp 会话）的文件访问不受宿主（壳）控制**：ACP 协议没有"创建时文件可见性白名单"配置项；最接近的 `additionalDirectories`（附加目录）kimi 不处理、壳不传；fs 代理/权限审批两个控制点壳均未启用。**当前栈上文件可见性 = 100% 文字约束（指令模板告知），零代码约束**——被管 agent 技术上可读任意文件、可写任意路径。

## 1. 问题背景

mypi 的大脑（壳内被管会话，kimi acp）需要文件可见性控制：只读认知文档（goal_memory 本 goal）+ 观察日志 + 任务对象，其余（如归档先验 archive/）不可读。设计上依赖"无状态大脑 + goal_memory 外化状态"，但**可见性如何程序强制**未验证——本次审计发现：

1. 大脑经 `cu_review`（brain-control MCP 写通道）**可写任意路径**（无 path 校验）——已补白名单校验（2026-08-07，🔒）
2. 大脑经 kimi 工具面（bash/read）**可读任意文件**——**无法程序强制**（本报告核心）

## 2. 查证结论（协议层 + 两端实现）

### 2.1 ACP 协议（agentclientprotocol.com / @agentclientprotocol/sdk / acp.schema）

**NewSessionRequest（会话创建）全部参数**：

| 参数 | 语义 | 是否白名单 |
|------|------|-----------|
| `cwd` | 工作目录 | ❌ |
| `additionalDirectories` | **附加目录**（授权范围告知） | ⚠️ 语义是"告诉 agent 可访问哪些目录"，**非强制**（协议不要求 agent 只能在范围内读） |
| `mcpServers` | MCP 服务器列表 | ❌ |
| `_meta` | 扩展元数据 | ❌ |

**结论：协议无"拒绝白名单外路径"的创建时配置**。

**两个软控制点**（均未启用）：
1. `FileSystemCapabilities`（`readTextFile`/`writeTextFile`）：agent 公告文件能力，client 可据此**代理**文件操作（代理时能校验路径）——控制点存在
2. `request_permission`：agent 运行时请求权限，client 批准/拒绝——控制点存在

### 2.2 kimi acp（agent runtime 侧）

- 工具面 = kimi 内置工具（bash/read/write 等）**直接访问文件系统**——不经宿主代理
- `additionalDirectories` **不处理**（grep kimi-code 全仓无命中）——连"告知可访问范围"都没做
- 权限靠 kimi 自身配置（permission 规则），但**不限制读任意路径**（read 绝对路径即可）

### 2.3 openhands-sdk 壳（client 侧）

- `read_text_file` → **NotImplemented**（"ACP server handles file operations"）——fs 代理控制点未实现
- `request_permission` → **auto-approve**（"Auto-approve all permission requests"）——权限审批控制点未启用
- `supports_openhands_tools` → **False**（"ACP server manages its own toolset"）——壳**无法限制/注入 ACP 会话工具面

## 3. 安全影响（为什么重要）

| 风险 | 说明 |
|------|------|
| **被管 agent 越权读** | 大脑/小脑（kimi acp 会话）可读宿主任意文件（含敏感配置/密钥/未发布代码）——bash/read 直读，无人拦截 |
| **被管 agent 越权写** | `cu_review` 曾可写任意路径（已补白名单）；kimi write 工具仍可写任意路径——指令模板约束是唯一防线 |
| **先验/状态隔离失效** | "归档先验不可见"、"只读本 goal 状态"均为文字约束——agent 不遵守即失效 |
| **信任模型缺口** | ACP 是"agent 信任模型"（管通信不管本地权限）——被管 agent 与宿主共享文件系统时，权限边界实际不存在 |

**定性**：这不是 mypi 独有的问题，是 **ACP 生态通用缺口**——任何用 ACP 托管 agent（Zed/JetBrains/kimi acp）的文件可见性都依赖 agent 自觉（或 agent runtime 自身权限配置），宿主无法在协议层锁定。

## 4. 已做 / 可做 / 根源方向

### 已做（mypi 侧可强制的部分）
- ✅ `cu_review` 写白名单校验（path 必须 goal_memory 下，resolve 防逃逸，越界拒绝）——**设计通道写权限已程序强制**
- ✅ 先验归档（goal_memory 历史 → archive/）——配合指令模板文字约束

### 可做（依赖外部/壳演进）
- ⚠️ 壳实现 fs 代理（openhands-sdk 的 `read_text_file` 补实现 + 路径白名单）——依赖上游演进
- ⚠️ 壳实现 permission 审批（去 auto-approve，按策略审批）——依赖上游演进
- ⚠️ kimi acp 支持 additionalDirectories（作为范围约束）——依赖 kimi 实现

### 根源方向（mypi 可控）
- 🎯 **被管 agent（大脑/小脑）换 mypi-agent-core**：工具面由 mypi 实现（工具注册表 + 白名单）——文件读/写全经 mypi 控制的工具，**白名单程序强制**，不依赖 ACP/壳/kimi 的权限能力。这是"权限安全"的根治路径
- 🧩 **agentic OS 抽象（延伸方案，见 research/2026-08-05-0838-agent-os-abstraction-kimi-kaos-grok-computer.md）**：把操作系统抽象成 agent 可编程的统一接口层（Kimi KAOS 5 组能力 / Grok Computer terminal+fs 双 trait）——文件/进程操作**经宿主实现的抽象层**，宿主在抽象层做白名单/虚拟文件系统（agent 看到的 fs = 宿主映射视图，物理路径隔离）；更彻底可接 **OS 级沙箱**（Grok 的 Landlock/Seatbelt/seccomp——内核级强制）。这是比"工具面白名单"更彻底的权限控制形态：**接口层（KAOS 式）控路径 + 沙箱层（seccomp 式）控内核**。mypi 应取"接口形状"（工具面白名单 + 可选沙箱后端），不照搬大厂完整实现（报告结论）

## 5. 落点

| 去向 | 内容 |
|------|------|
| `test/README.md` §4 风险清单 | 第 8 条：读隔离无程序强制（已记录） |
| `devlogs/arch-refactor-pitfalls.md` 第 6 条 | ACP 栈无读白名单（已记录） |
| `specs/agent-core.md` 待办 | 大脑 mypi 化（工具面白名单）——**根源方向待评估**；agentic OS 抽象为延伸方案（research/2026-08-05-0838 交叉引用） |
| 本报告 | 协议级证据 + 安全定性——防"以为隔离了其实没有"的误判 |

## 6. 参考

- ACP 协议：https://agentclientprotocol.com/（NewSessionRequest / FileSystemCapabilities / request_permission）
- openhands-sdk `acp_agent.py`：`read_text_file`（NotImplemented）、`request_permission`（auto-approve）、`supports_openhands_tools`（False）
- kimi-code：`packages/acp-adapter/`（无 additionalDirectories 处理）
- mypi `brain-control.ts` `callReview`：写白名单校验（2026-08-07 补强）

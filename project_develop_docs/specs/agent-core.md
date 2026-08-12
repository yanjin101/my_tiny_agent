# mypi-agent-core 边界规格（Agent 核心 vs 消费层配套）

> 创建日期: 2026-08-07 05:16
> 场景: 项目演化偏离最初定位（最小可用 Agent → agent 核心 + 手眼子系统 + 工具体系），用户拍板重构叙事：**mypi 只做最小 agent，消费层配套全部外移，双宿主（kimi/mypi）复用**——本 spec 定边界，作为后续物理拆分与文档重构的依据

## 业务场景

mypi 从"一个 Agent 运行时"演化为"**Agent 核心 + 可插拔外设**"的平台：核心（mypi-agent-core）是自研 agent runtime，保持最小、独立、可复用；外设（交互层/手眼子系统/感知引擎/进程管理）与核心解耦，**kimi code 与 mypi 双宿主都能消费**。消除"核心与外设耦合导致 agent 本体被业务外设绑架"的结构债。

**痛点**：当前 `src/` 核心与 `openhand_service/`、`mcp_service/`、`infra/` 同仓平级，agent 核心边界不清晰；外设（尤其 screen-mcp 感知引擎）天然独立却未外部化，kimi 复用只能靠插件拷贝（`install.mjs --target kimi`），无双宿主共享的统一基础设施。

## 约束

- 核心保持"最小 agent"：不 import 任何外设（openhand_service / mcp_service / infra）
- 外设不依赖核心的运行时细节（只经标准协议：MCP / CLI / REST）
- 双宿主复用协议是**唯一事实源**（本 spec §双宿主复用协议），不复制到别处
- 现有 check 规则（root-directory-whitelist / module-boundaries）随拆分同步调整，不产生新违规

## 核心决策（必填，用户拍板记录）

| 决策 | 内容 | 理由（用户原话/讨论结论） | 落点 |
|------|------|--------------------------|------|
| 定位 | mypi = Agent 核心 + 可插拔外设，双宿主复用 | "mypi只做最小agent 或许应该改个名字叫mypi-agent-core 整个项目叫mypi" | §边界划分 |
| 外移范围 | **消费层配套全部外移**（含 infra/service-manager） | "service-manager（infra/）那就把消费层配套都外移"——service-manager 是消费层配套，一并外移 | §边界划分 |
| 核心命名 | 最小 agent 核心 = **mypi-agent-core**；整个项目 = **mypi** | "改个名字叫mypi-agent-core 整个项目叫mypi"（"或许"——定名待物理拆分时正式确认） | §边界划分 |
| 感知引擎 | screen-mcp 是天然外部基础设施（独立包 + 零 mypi 依赖 + MCP 标准协议），外移成本低 | 独立包 @mypi/screen-mcp、S11 一体化后双通道在引擎层、消费走 MCP 工具调用（screen_perceive）非源码 import | §边界划分 |
| 残留清理 | openhand_service/tools/win-ocr.* 是 S11 后**死代码**（生产零调用、`win-ocr.py` 路径引用已不存在的旧目录 `src/openhands-client/`），**已清理**；**nuphus.ts 不是残留**——它是活跃的 ScreenMcpBridge 兼容桥（保留类名/错误码，内部转发自研 screen_*，消费层零改动），**保留** | digest.ts 注释"S11 废弃：双通道在 screen-mcp 内"（2026-08-07 代码取证修正）；真正的 win OCR 通道在 screen-mcp/src/vision/win-ocr.ts | §待办 |
| 业务工具面边界 | brain_* / cu_* / screen_*（谁控制谁）属消费层职责；screen-mcp 是纯感知引擎不感知业务语义 | 坑 34：主 agent 不直接调 screen_*；外设"统一"的是基础设施，不是业务层 | §双宿主复用协议 |
| **物理形态** | **mypi-agent-core 独立 git 仓库**；mypi 仓库（外设 + 工具 + 文档）内平级保留消费层配套 | 用户 2026-08-07 拍板（开放问题 1、2 定稿） | §边界划分 |
| **核心命名** | 最小 agent 核心 = **mypi-agent-core**（正式定名） | 用户 2026-08-07 拍板（开放问题 3 定稿） | §边界划分 |

## 边界划分

### 判定标准（一条）

**去掉它，agent 还能作为 agent 运行（对话/用工具/记忆）吗？**
- 能 → **外设**（消费层配套）
- 不能 → **核心**（mypi-agent-core）

### Agent 核心（mypi-agent-core = src/）

| 模块 | 职责 | 判定 |
|------|------|------|
| `agent.ts` / `index.ts` | React Loop 主循环 / CLI 入口 | 核心本体 |
| `llm.ts` / `parser.ts` | LLM 通信 / 输出解析 | 无 LLM agent 不成立 |
| `tools/` | 工具系统（registry + builtins） | agent 能力基础 |
| `tui/` | 终端交互 | 交互本体 |
| `memory/` / `session.ts` / `compaction/` | 记忆 / 会话 / 压缩 | 状态管理 |
| `hooks/` / `trace/` | 事件订阅 / 可观测性 | 自省能力 |
| `cli-harness/` / ~~`subagent-runtime/`~~ / `agent-profiles/` / `helpers/` | CLI 标准 / ~~子 agent（已归档 2026-08-12，plan 36——归 kimi 原生 Agent 工具）~~ / 角色 / 工具函数 | 核心伴生 |
| `config.ts` / `types.ts` | 配置 / 共享类型 | 基础设施 |

### 消费层配套（外设，全部外移）

| 外设 | 位置 | 职责 | 宿主接入 |
|------|------|------|---------|
| **交互层** | `openhand_service/` | 消费壳（openhands agent-server）：命令 + 状态机 + 事件流 + 审批 | mypi：service 管理；kimi：ACP 会话 |
| **手眼子系统** | `mcp_service/mcp_tools/computer-use/` | 主 agent→大脑→小脑三级主体 + 大脑闭环 | mypi：MCP 工具面；kimi：`install.mjs --target kimi` |
| **感知引擎** | `mcp_service/mcp_tools/screen-mcp/` | 双通道 OCR（Paddle v6 + Win32 FFI + win OCR） | 双宿主经 MCP 标准协议 |
| **进程管理** | `infra/service-manager.mts` | App 级长驻进程管理（agent-server + http MCP） | mypi 侧（kimi 场景由 kimi 拉起） |

### 归属待定（工具与规范层，非外设）

| 资产 | 归属问题 |
|------|---------|
| `built-in-cli/`（check/trace/teach/memory/window-facts） | 开发工具，不是 agent 外设也不是核心——独立"工具与规范"层，不随外设外移 |
| `profiles/`（角色定义） | 开发角色，归工具与规范层 |
| `project_develop_docs/` / `coderead/` / `user_data/` | 文档/分析/数据资产，归工具与规范层 |
| `test/` | 测试随被测模块走（核心测试留核心，外设测试随外设） |

## 双宿主复用协议

| 维度 | 协议 |
|------|------|
| **外设接口形态** | MCP 标准协议（http 长驻 / stdio）+ CLI（computer-use.js）+ REST/WS（壳）——不依赖核心运行时 |
| **mypi 接入** | 交互层 `openhand_service/` 消费壳；感知引擎经 `screen_perceive`（MCP 工具调用） |
| **kimi 接入** | 插件安装 `install.mjs --target kimi`（拷 CLI + 装依赖 tsx）；被管会话（大脑/小脑）经壳 mcpServers 连 http MCP；**不依赖 mypi 核心** |
| **业务工具面边界** | `brain_*` / `cu_*` / `screen_*`（谁控制谁）在消费层定义；感知引擎不感知业务语义（坑 34 约束不变：kimi 主 agent 不直接调 screen_*） |
| **核心消费方式** | mypi-agent-core 独立可运行（npm 包 / CLI）；核心不反向依赖外设 |

### screen-mcp 双宿主链路（阶段 6 代码取证，2026-08-07）

screen-mcp = 独立包（`mcp_service/mcp_tools/screen-mcp/`，@mypi/screen-mcp），**物理留 mypi 内平级**（用户拍板"外设 mypi 内平级"），经 MCP 协议被双宿主消费，无重复实现：

| 宿主 | 链路 | 形态 |
|------|------|------|
| **mypi** | 小脑 → screen-tools MCP（http :8123）→ NuphusBridge（nuphus.ts 兼容桥，desktop_* → screen_* 映射）→ McpClient → spawn screen-mcp.js | stdio MCP（NuphusBridge 拉起） |
| **kimi** | kimi 用户 → computer-use 插件（install.mjs --target kimi，拷贝 + tsx 依赖）→ 建大脑会话 → 大脑/小脑（被管会话）经壳 mcpServers → screen-tools → NuphusBridge → screen-mcp | 间接复用（经壳的 openhands-client 架构） |

**依赖清理（2026-08-07）**：`computer-use/package.json` 移除 `@nuphus/nuphus-mcp`（已弃用，OCR 走自研 screen-mcp）；scripts 移除指向已归档 `src/engine.ts` 的 `engine` 命令；install.mjs 移除死常量 `ENGINE_URL` + 更新依赖注释。kimi 插件运行时仅需 tsx（computer-use.js / workflow-check.ts 零第三方 import，node 内置 + tsx 跑 .ts）。

## 成功标准

- [ ] 核心（mypi-agent-core）代码零 import 外设（module-boundaries 红线强制：`*` → `openhand_service` / `mcp_service` / `infra`）
- [ ] 核心单独可运行（`mypi` CLI 对话/工具/记忆正常），无外设依赖
- [ ] screen-mcp 外移为独立仓库/包，mypi 与 kimi 均经 MCP 协议消费（mypi 侧不改代码只改连接配置）
- [ ] win-ocr.* 死代码清理（✅ 2026-08-07 已清）；nuphus.ts = 活跃兼容桥保留（非残留）
- [ ] check 全绿（root-directory-whitelist / module-boundaries / tree-consistency 随拆分同步）

## 待办/开放问题

- **物理形态**（2026-08-07 拍板定稿）：mypi-agent-core **独立 git 仓库**；外设（openhand_service / mcp_service / infra）留在 mypi 仓库内平级——本 spec §边界划分已定稿，物理拆分进 design/plan
- **残留清理**（2026-08-07 完成）：win-ocr.* 死代码已清（digest/screen-tools.test 引用同步）；nuphus.ts 经取证为活跃兼容桥（ScreenMcpBridge），保留——后续 screen-mcp 外部化时随其迁移

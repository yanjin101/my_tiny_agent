<p align="center">
  <img src="assets/three-screens.jpg" alt="my_tiny_agent —— 无视觉大模型的端到端桌面操作 Agent（用户交互面 / agent 观测面 / agent 操作面）" width="92%"/>
</p>

# my_tiny_agent

> 规范驱动的 tiny agent——可运行的 agent 核心 + 完整开发规范体系，支持真实桌面操作的端到端闭环。

## 它到底能做什么（30 秒看懂）

**一个真正会"动手操作电脑"的 AI Agent**——你给它一个自然语言任务，它就自己完成，全程不需要人喂步骤，也不需要视觉大模型。

- ✅ **是实打实跑起来的系统，不是 demo 壳**：无视觉大模型，用「纯 LLM + OCR + YOLO + Win32 API」端到端地感知屏幕、点击、打字、按快捷键——自己打开文件、搭起多窗口、检查内容、交付结果。[▶ 看实机演示视频](https://www.bilibili.com/video/BV1ssbU6HEUN/)
- ✅ **自主决策，端到端跑通**：主 agent → 大脑（策略）→ 小脑（执行）三级主体，Agent **无需预设步骤**即可自主完成任务，并在执行中动态复盘、迭代决策（[实测端到端任务 6.10 分钟完成](#端到端效率实测连续-goal-口径)）
- ✅ **工程能力可视化**：8 态状态机管理会话、MCP 统一工具面 + 审批门控、25 项程序化规范检查、AI-native 并行开发机制——整套工程素养都在代码和文档里，可直接点开源码验证
- ✅ **数据不出本地**：OCR 采用 onnxruntime 本地推理，定位**个人本地办公自动化**——数据不上云、不依赖视觉大模型，用纯 LLM + OCR + Win32 API + YOLO 驱动真实桌面操作

> 这份 README 面向"评估者"快速建立信任；架构细节与开发过程沉淀见 [architecture.md](architecture.md) 与 [project_develop_docs/](project_develop_docs/)。

## 这是什么

一个「规范驱动、资产复用」的 agent 项目，承载四样东西：

| 资产 | 说明 |
|------|------|
| **可运行 agent 核心**（`src/`） | Agent React Loop / 工具系统 / 会话与记忆 / hooks / TUI + OpenHands 消费层 |
| **规范体系**（`AGENTS.md` + `built-in-cli/check/`） | 项目硬规则 + 规范检查引擎（`npm run check`，25 项程序强制） |
| **方法论**（`.agents/skills/`） | 按需加载的规范知识：开发流程 / 代码审查 / 研究 / 复盘 / check |
| **文档资产**（`project_develop_docs/`） | specs / designs / plans / research / audits / devlogs |

## 核心特性

- **三级主体架构**：主 agent → 大脑（策略层）→ 小脑（执行层），workflow 驱动**真实桌面操作**——**无视觉大模型**，纯大语言模型 + OCR + Win32 API + YOLO 实现端到端操作电脑（屏幕感知 + 鼠标键盘）
  - **agent-server = 统一 agent 抽象**：被管会话生命周期 + ACP 进程 + 8 态状态机 + 事件流 + 工具审批
  - **openhands-mcp = 统一工具面**：CLI Harness 标准，注册表分发，统一管控大脑/小脑会话（run / abort / finish + goal 控制）
  - **service-manager = 统一生命周期管理**：start / stop / status 托管全部长驻服务（screen-tools / openhands-mcp / brain-dashboard / e2e-mcp / brain-link / agent-server）+ 空闲回收
- **事件驱动闭环**：小脑完成信号经 hook 自动注入唤醒大脑决策，替代轮询（一步一停，大脑逐动作管控）
- **确定性工程 × Agent 混合驱动**：不能出错的环节（状态机 / 审批门控 / 验收诊断）由程序强制，动态决策交给 Agent
- **AI-native 开发机制**：模块级 agent.md 指南 + 子模块开发委托（subagent 并行实现）
- **大脑工具面极简设计**：向模型训练面收敛（SWE-bench 风格扁平命令 + 纯文本输出），实测端到端效率大幅提升

### 端到端效率（实测，连续 goal 口径）

**当前一个简单任务（三分屏搭设 + 打开文件 + 检查 mermaid 语法）约 6 分钟完成**——思考占 ~85% 耗时，工具面极简让每次决策更快（每轮思考 112s → 72s）。

**核心思想（逆向工程）**：deepseek-v4-flash 对 dsh（deepseek-harness）harness 工具做过大量 RL 训练（过拟合）——模型最熟悉的工具形状 = bash + str_replace_editor 双工具极简面。**工具面 = 训练面**：不发明新格式，工具输入输出向模型训练分布收敛（SWE-bench 风格扁平 JSON + bash 纯文本输出），模型调用零学习成本、解析负担小 → 决策快（实测每轮思考 ↓36%）。

| goal | 连续耗时 | weRatio（指纹） | 思考轮次 |
|------|---------|----------------|---------|
| 旧基线B（扁平 command 前旧工具面） | 11.33min | 3.8% | 6 轮 |
| **第5轮（坑 95 系列）** | **6.10min** | 0.3% | 5 轮 |

> 数据源：`.mypi/traces/events/*.jsonl` 事件时间线（goal 注入 → 结论定稿），详见 `project_develop_docs/research/2026-08-15-1640-dsh-anchored-standard.md`「分阶段拆解」节。

### 路线图

**当前瓶颈 = 大语言模型推理**（思考占 ~85% 耗时，工具执行仅 ~4-5%）——时间花在 LLM 生成，不是工具执行。未来方向：

- **LLM token 速率大幅提升 / 本地化部署** → 端到端延迟显著下降（瓶颈直接缓解）
- 目标：**个人本地化办公自动化**——数据不出本地、不依赖视觉大模型，以纯 LLM + OCR + Win32 API + YOLO 技术栈驱动真实桌面操作，办公生产效率大幅提升

## 功能演示

**端到端演示视频（B 站）**——纯 LLM 本地办公：打开本地文件并识别内容：

[▶ 观看演示视频：纯 LLM 本地办公（dsv4-f + OCR + YOLO + Win32 API 打开本地文件识别内容）](https://www.bilibili.com/video/BV1ssbU6HEUN/)

**三分屏运行形态**——端到端闭环的实机界面：用户交互面（kimi 终端）→ agent 观测面（brain-dashboard 观测页）→ agent 操作面（VS Code，小脑实际操作面）：

![三分屏实机](assets/three-screens.jpg)

**agent 对话（TUI 交互）**——任意目录启动 `mytiny`，自然语言对话、查资料、执行任务：

![agent 对话演示](assets/demo.png)

**规范检查引擎**——`npm run check` 程序强制项目规范（25 项检查）：硬编码用户/机器路径等违规直接 error 拦截，不靠自觉：

![规范检查机制](assets/check-no-user-path.png)

**test 防阻塞卡死机制**——`test-guard` hook 拦截「测试命令 + 管道缓冲」模式（如 `npm test | tail`）：实时输出被管道吞掉后，测试挂起时无法判断进度，agent 长程任务会卡死在运行该命令——强制改为直接运行，或重定向到文件留日志：

![test 防阻塞机制](assets/check-config.png)

## 快速开始

```bash
npm run setup   # ① 一条命令：装依赖 + 生成全局命令 mytiny
mytiny          # ② 任意目录启动 agent（TUI 交互；agent 数据存 {cwd}/.mypi/agents/）
npm run verify  # 可选：闭环自测（typecheck + test + check + 解耦/存储断言）
```

**前提**：Node.js ≥ 22。`npm run setup` = `npm install` + `npm link`（把 `mytiny` 注册为全局命令）。

## 文档导航

- `AGENTS.md` — 项目工作指南（硬规则 / 结构树 / 机制设计哲学）
- `architecture.md` — 架构文档（三级主体 / 工具接口 / 状态机 / 审批门控 / AI-native 机制）
- `project_develop_docs/` — 规格（specs）/ 设计（designs）/ 计划（plans）/ 调研（research）/ 复盘（devlogs）

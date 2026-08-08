# 产品核心定义与 Roadmap

> 创建日期: 2026-07-01 00:00
> 更新日期: 2026-08-05（增补 §八 Roadmap——agent 操作系统抽象方向，依据 research/2026-08-05-0838）
> 场景: 项目初始化时定义产品方向；2026-08-05 调研 Kimi KAOS / Grok Computer 后增补工具层"AI-native 接口化"路线

> **mypi** — 从零实现的最小可用 Agent 系统
>
> 核心目标：不依赖任何现有 Agent 框架（langgraph / openhands / openclaw），自行实现核心 Agent Runtime，完成基本的 LLM 驱动工具调用循环。

## 产品要求

完整原始需求详见 [PRODUCT_GOAL.md](./PRODUCT_GOAL.md)。

---

## 一、核心 Loop

Agent 运行的主循环：

```
Step 1: 接收用户输入
    │
    ▼
Step 2: 判断是直接回复，还是调用工具
    │
    ├── 直接回复 → 返回结果给用户，结束
    │
    └── 调用工具 → Step 3
    │
    ▼
Step 3: 调用工具
    │
    ▼
Step 4: 根据工具结果判断
    ├── 继续 loop（工具链/追问）→ 回到 Step 2
    └── 返回结果给用户 → 结束
```

## 二、工具系统

至少实现三个工具：

| 工具 | 说明 |
|------|------|
| `calculator` | 数学计算 |
| `search` | 搜索（可 mock） |
| `read_docs` / `todo` / `weather` | 自选，可自定义 |

**工具注册机制**：每个工具包含名称、描述、参数 Schema，LLM 基于 Schema 自主决策调用。

**LLM 输出解析**：提取思考过程、工具调用或最终答案。

## 三、Session 管理

- 用户 A 开窗口 1：查天气记待办 — 独立 session
- 用户 A 开窗口 2：写周报记待办 — 独立 session
- 两个窗口互不影响，可随时恢复上下文

## 四、Context 管理

| 需求 | 说明 |
|------|------|
| 最大轮次限制 | 防止无限循环 |
| 状态记忆 | 持续对话能记住之前的状态 |
| 追问支持 | 纯对话追问 + 带工具的追问 |
| 信息选入 | 用户输入、工具结果、Agent 思考过程等自行判断纳入 |
| 基础压缩 | context 过长要有基础压缩 |

## 五、额外要求

- 基本异常处理
- 工具调用 trace 或执行日志

## 六、测试

构建测试用例，覆盖以上所有功能。

## 七、提交物

- 使用真实的 LLM API
- 代码链接
- 终端或网页操作录屏
- README（运行方式、系统设计、memory 的召回时机与放置方式说明）
- AI Prompt 与问题解决记录

---

## 八、Roadmap（2026-08-05 增补，依据 research/2026-08-05-0838-agent-os-abstraction）

**方向**：mypi 作为 Agent 本身，工具层应向"AI-native 接口化"演进——把操作系统抽象成 agent 可编程的统一接口（对齐 Kimi KAOS / Grok Computer 已验证的路线）。

**computer-use（屏幕 OCR）的定位（2026-08-05 用户修正，不是"旧系统兼容层"）**：OCR 方案不是 dirty work——它把 **AI + RPA 的感知-决策-动作-确认闭环**完整跑通（先感知 → 再判断 → 后动作 → 再确认，每步带 content_changed/no_progress/errHits 确定性信号），这套闭环**对未来多模态、甚至现实世界具身智能都有最佳实践参考价值**（具身智能 = 同一闭环的物理世界版本）。因此 computer-use 不是过渡兼容层，而是 **mypi 的"具身智能最小验证场"**——工具层接口化（P1/P2）与 computer-use 闭环（本模块）并行演进，接口化解决"agent 如何结构化访问系统"，computer-use 解决"agent 如何在不可结构化访问时仍能闭环操作真实环境"。

| 阶段 | 内容 | 依据 |
|------|------|------|
| **P1 近期** | 工具层抽 `SystemInterface` 抽象（路径/目录/文件/进程/环境 5 组能力，对齐 Kaos 接口形状），本地实现先行；agent 特化语义对照补齐（超时转后台/输出截断落盘/两阶段 kill） | KAOS 接口设计（research §1） |
| **P2 中期** | `SystemInterface` 增加远程后端（SSH/ACP，参考 Grok AcpTerminalBackend + Computer 双 trait 可插拔）——agent 可操作远程环境 | Computer 双 trait（research §2） |
| **P3 远期** | 评估"网页化"作为 AI-native 环境的可选形态（e2e 验证目标渲染成网页 + DOM 通道）；优先接口化路线，网页化仅作特定场景补充 | 三方对比（research §3） |
| **P-CU 持续** | computer-use 闭环（OCR 感知-决策-动作-确认）作为独立轨道持续打磨——不因接口化而废弃，两者互补（接口化覆盖"可结构化"场景，computer-use 覆盖"不可结构化"场景） | 2026-08-05 用户观点（具身智能最佳实践） |

**决策记录**（2026-08-05 用户拍板）：
1. Kimi/xAI 不约而同做"系统接口化"验证了 AI-native 方向；mypi 不重做系统为网页，而是把**真实系统**抽象成 agent 可读接口（更轻、更通用）。
2. **OCR 方案不是 dirty work**：AI+RPA 感知-决策-动作-确认闭环是**具身智能的最佳实践典范**——对多模态、现实世界具身智能有直接参考价值；computer-use 定位为 mypi 的"具身智能最小验证场"，与接口化路线并行，不因接口化而废弃。

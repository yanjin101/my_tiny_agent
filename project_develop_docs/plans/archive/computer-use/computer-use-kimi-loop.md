# Plan: 引擎自包含 agent loop（kimi -p 驱动 computer_use）

> 创建日期: 2026-08-03 17:20
> 场景: 0154 mermaid 渲染验证需 computer_use 操作屏幕。coder 子 agent 工具惯性（Read/Grep）导致不用执行引擎（wire 证据）；改用 **kimi -p 作为 agent loop**——prompt 固化在引擎，kimi -p session 自驱动，主 agent 只与用户交互、查看完成情况，不发指令。
> 状态: 完成（2026-08-03，S0-S4 全部验证通过，0154 渲染正常）。**2026-08-03 修订**：发现架构偏离（反射弧退化为固定脚本 + 引擎无状态），完成闭环改造（design §2c/§2d）：workflow 重写为状态→动作决策规则、引擎加 content_changed/滚动感知分离信号，端到端闭环成功（存在报错，证据完整）。

## 1. 目标

- 引擎（`.mypi/temp/engine.ts`）升级为 **nuphus MCP adapter**：包装 nuphus 原始 MCP，暴露**消化后的工具**（screen_*），控制上下文消耗，保证**一步操作间隔 ≤5 秒**
- 任务 prompt 固化在引擎；kimi -p session 只配 `mcp__engine__*` 工具，自驱动 loop
- 主 agent **零指令**参与 loop：只启动任务、实时查看进度、转达用户确认、收尾汇报
- 端到端跑通 0154 mermaid 渲染验证

## 2. 为什么引擎不能退化（用户评审修正）

nuphus 的 raw 输出是给"人类看屏幕"设计的（OCR 全量元素表 + 噪声文本），对 coding 训练的模型**不友好**：
```
perceive 原始返回：{"text":"信日口"},{"text":"READMEmdC.<USER>X"}... 几百个元素
```
每次 perceive 进上下文几 KB，滚 3 屏撑爆 kimi -p session 上下文。**引擎必须做消化层**：
- 截断返回：只给元素数/关键文本/报错命中（`Parse error`/`Expecting`），不贴全量元素表
- OCR 噪声过滤：丢弃无意义碎片文本
- 上下文把控：每次感知只进上下文几百字节

## 3. 架构（相对 design `computer-use-layers.md` 演进）

| 层 | 原 design | 本 plan 演进 |
|----|-----------|-------------|
| L1 MCP 工具 | nuphus/windows | nuphus 原始 MCP（引擎内部连接，不直接暴露给 kimi -p） |
| L2 执行引擎 | 常驻 HTTP + 四原语 | **nuphus MCP adapter**：作为 MCP server 注册给 kimi code，暴露 `screen_perceive`/`screen_act`/`screen_scroll`/`screen_back`（消化结果 + 内部超时 + 常驻保活模型） |
| L3 子 agent | 自写 coder 子 agent（失败） | **kimi -p session**（screen-operator agent，tools 白名单：**仅 `mcp__engine__*`**） |
| L4 主 agent | 驱动循环 | **降级为观察者**：启动任务 → 查看 → 转达 → 收尾 |

**角色分工**：

| 角色 | 层级 | 职责 | 关键约束 |
|------|------|------|---------|
| **用户** | 顶层 | 最终决策、确认里程碑、判定工具可用性 | 5 秒操作间隔容忍临界点 |
| **主 agent（我）** | L4 观察者 | 与用户交互、启动任务（run）、实时查看进度、转达用户确认、续跑（resume）、收尾汇报 | **不发执行指令**（零指令参与 loop） |
| **kimi -p session** | L3 LLM 脑 | 思考"下一步做什么"、决定调用哪个 screen_* 工具、解读消化后的感知结果、输出结论 | tools 白名单仅 `mcp__engine__*`，无法 Read/Grep/Bash |
| **执行引擎** | L2 nuphus MCP adapter | ① **驱动 kimi -p**（run/resume 拉起进程/续跑 session）② **作为 MCP server** 暴露 screen_* 工具 ③ 内部连 nuphus、消化感知结果、超时、常驻保活模型 | 一步操作间隔 ≤5s |
| **nuphus MCP** | L1 物理操作 | 原子屏幕操作（desktop_perceive / desktop_mouse / desktop_window_activate / desktop_input） | 不编排、不消化（那是引擎职责） |

**kimi -p 在执行引擎中的角色**：它是执行引擎的 **LLM 思考脑（agent loop 的思考循环执行者）**。引擎通过 `run`/`resume` 拉起/续跑 kimi -p 进程（session wire 保证上下文连续）；kimi -p 收到任务后自己思考，通过 `mcp_call` 调引擎暴露的 screen_* 工具（此时引擎充当它的 MCP server）；引擎消化 nuphus 结果喂回给 kimi -p；kimi -p 基于消化结果继续思考，直到任务完成输出结论。即：**引擎 = kimi -p 的"手"（工具执行）+ "驱动器"（生命周期），kimi -p = 引擎的"脑"（思考决策）**。

**心智模型（类比：人体反射弧）**——帮助理解"谁思考、谁执行、谁决策"：

| 类比 | 组件 | 职责 | 不做的事 |
|------|------|------|---------|
| **大脑** | 用户 + 主 agent | 设定目标、判断里程碑、最终决策、确认 | **不逐动作干预**（不参与每个反射） |
| **小脑** | kimi -p session | 协调动作序列、保持执行上下文（wire = 程序性记忆：动作怎么编排、上一步结果） | 不做高级认知决策 |
| **神经反射弧** | kimi -p 机制（LLM 循环） | 感知刺激 → 快速判断 → 动作输出的**自动环路**：`screen_perceive` 收到刺激 → 决策 → `screen_act/scroll` 输出动作，**不经过大脑** | 不参与目标级推理（那是大脑的事） |
| **手眼** | nuphus MCP | 眼睛 = `desktop_perceive`（看屏幕）；手 = `desktop_mouse`/`desktop_input`/`desktop_window_activate`（操作窗口） | 只执行不决策、不编排 |

**对应到本架构的关键语义**：
- **反射弧保证快速**：感知→决策→动作是低层自动环路，不经过主 agent（大脑），所以一步 ≤5s 才可能达成——每次反射都过大脑就慢死了
- **小脑存执行记忆**：session wire 让反射弧"记住"上一步动作和结果（滚到哪了、看到什么），跨 `run`/`resume` 连续，不用大脑重复交代
- **大脑只在里程碑介入**：反射弧自主跑，遇到停止条件（如"打开预览后停"）才把状态汇报给大脑（主 agent 转达用户），用户确认后继续
- **手眼是末端执行器**：nuphus 只做原子操作，不编排不消化——编排是反射弧（kimi -p）的思考，消化是引擎的适配

```mermaid
flowchart TB
    U["用户（最终决策）"]
    A["L4 主 agent（观察者）<br/>与用户交互 · 启动/续跑 · 查看/转达"]
    K["L3 kimi -p session（LLM 脑）<br/>思考下一步 · 调 screen_* 工具"]
    E["L2 执行引擎（nuphus MCP adapter）<br/>驱动 kimi -p · 暴露 screen_* · 消化感知 · ≤5s"]
    N["L1 nuphus MCP（物理操作）<br/>感知/鼠标/激活/输入"]
    OS["操作系统 / 目标窗口"]

    U <--> A
    A --"run / resume 驱动"--> E
    E --"spawn / 续跑 session"--> K
    K --"mcp_call（mcp__engine__*）"--> E
    E --"MCP 调用"--> N
    N --"屏幕操作"--> OS
    E --"归还前台 + 里程碑状态"--> U
```

**关键机制**：
- **prompt 固化在引擎**：任务 prompt 是 engine.ts 常量（或 `task-prompt.md`），不散落主 agent 会话
- **tools 白名单 = 仅引擎 adapter 工具**：agent 文件 `tools: [mcp__engine__*]`——模型看到前过滤、执行前强制，无法 Read/Grep/Bash/全量 nuphus
- **工具超时**：引擎内部对 nuphus 调用超时（沿用已验证实现）；一步 ≤5s 是硬性能目标
- **agent 绑定 session**：首次 `kimi -p --agent-file` 创建并绑定；resume 自动恢复绑定 agent
- **确认语义（MVP）**：任务 prompt 内定义停止条件（如"打开预览后停止汇报"）；引擎每里程碑输出结构化状态；主 agent 实时转达用户；卡住/完成/异常 → screen_back 归还前台 → 用户决定继续/换任务

## 4. 实施步骤

### S0: 引擎实现为 nuphus MCP adapter

在 `.mypi/temp/engine.ts` 现有基础上：
- 保留 nuphus 连接逻辑（常驻，模型一次加载）
- 增加 MCP server 模式：`npx tsx .mypi/temp/engine.ts mcp` —— 作为 stdio MCP server 启动，暴露：
  - `screen_perceive`：调 nuphus desktop_perceive → 消化（元素数/关键文本/errHits/preview，丢弃噪声）→ 返回
  - `screen_act`（hwnd）：包装 desktop_window_activate + 前台校验
  - `screen_scroll`（x,y,amount）：包装 desktop_mouse scroll + 消化
  - `screen_back`（hwnd）：包装归还前台 + 校验
- 保持 `serve` 模式（HTTP）作为调试入口（可选）

验证：`npx tsx .mypi/temp/engine.ts mcp` 能被 kimi code 拉起（见 S1）。

### S1: 注册引擎 adapter 到 kimi code（`.kimi-code/mcp.json`）

```json
{
  "mcpServers": {
    "engine": {
      "command": "npx",
      "args": ["tsx", ".mypi/temp/engine.ts", "mcp"],
      "cwd": "D:/learn/mypi",
      "toolTimeoutMs": 5000,
      "enabled": true
    }
  }
}
```
> 说明：tools 白名单是 `mcp__engine__*`（引擎 adapter），不是 `mcp__nuphus__*`——子 agent 不直接碰 nuphus 原始工具，避免上下文爆炸。`toolTimeoutMs: 5000` 对齐一步 ≤5s 目标。

验证：`kimi -p "列出你有哪些 mcp__engine 工具"` 看到 screen_* 清单。

### S2: 写 screen-operator agent 文件（`.kimi-code/agents/screen-operator.md`）

frontmatter：
- `name: screen-operator`
- `tools: [mcp__engine__*]`（仅引擎 adapter 工具）
- body：操作纪律（用 `mcp_call` 调 `screen_perceive`/`screen_act`/`screen_scroll`/`screen_back`；闭环 act→perceive→打开预览→scroll 扫描→搜 Parse error→back 归还；超时不死等；确认阶段第一步 = back 归还前台；输出格式要求）

验证：`kimi -p --agent-file .kimi-code/agents/screen-operator.md "只回复OK"` 输出 OK 且只有 engine 工具。

### S3: 引擎加 `run` / `resume` 命令（驱动 kimi -p session）

- `npx tsx .mypi/temp/engine.ts run "<任务prompt>"`：调 `kimi -p --agent-file ... "<prompt>" --output-format stream-json` → 解析 `session.resume_hint` 存 `.mypi/temp/engine.session` → 透传关键事件
- `npx tsx .mypi/temp/engine.ts resume "<下一段指令>"`：读 session_id → `kimi -r <id> "<指令>"`

验证：`run "只回复OK"` 返回 OK + session_id 落盘；`resume "再回复OK"` 上下文延续。

### S4: 0154 端到端验证

任务 prompt 写死在引擎（或 `task-prompt.md`）：
```
验证 0154 mermaid 渲染：screen_act 460498 → screen_perceive 确认 0154 tab →
打开预览（ctrl+shift+v）→ screen_scroll 扫描 mermaid 块下方 → screen_perceive 搜 Parse error/Expecting
→ screen_back 133204 归还 → 输出结论（渲染正常 / 报错原文 + 证据）
```
主 agent 只：启动 `run` → 看输出转达 → 里程碑停 → 用户确认 → `resume` → 收尾。

### S5: 收尾

- `npm run check` / `npm test` 全绿
- 更新 SKILL.md（computer-use）：kimi -p loop 语义（agent 文件 + mcp.json + 引擎 adapter run/resume）
- 更新 design `computer-use-layers.md`：L2 演进为 adapter；L3 演进（coder 失败 → kimi -p loop）
- 清理：旧的 HTTP serve 四原语模式废弃（保留 mcp 模式为主）

## 5. 验收标准

1. **一步操作间隔 ≤5 秒**（引擎收到 screen_* 请求 → 返回结果；模型常驻后实测达标）
2. kimi -p session 只见 `mcp__engine__*` 工具（工具白名单生效）
3. 0154 端到端：主 agent 零执行指令，拿到渲染结论
4. check/test 全绿

## 6. 风险

| 风险 | 处理 |
|------|------|
| kimi -p 是 auto 权限，可能不遵守"一步一停" | tools 白名单（仅 engine adapter）限制只能操作屏幕；停止条件写进任务 prompt；MVP 接受段级确认 |
| `-r` 复用 session 误恢复主会话 | 只用 `-r <session_id>`，不用 `--continue` |
| 一步 >5s（模型未常驻/网络抖动） | 引擎常驻保活；perceive 消化减返回量；超时返回结构化错误不崩服务 |
| kimi -p 输出巨大 | 引擎只透传关键事件（think/text/tool 摘要/resume_hint） |
| engine.ts 被 kimi code 以 MCP server 拉起时的路径/cwd | S1 显式 `cwd: D:/learn/mypi` + 验证工具清单 |

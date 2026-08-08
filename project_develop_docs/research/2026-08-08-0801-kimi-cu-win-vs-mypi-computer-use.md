# kimi-cu-win（官方）vs computer-use（mypi）插件对比研究

> 创建日期: 2026-08-08 08:01
> 场景: 官方 Windows Computer Use 插件 `kimi-cu-win` 与 mypi 自研插件 `computer-use` 的优劣对比——评估官方插件的工程设计与能力边界，反哺 mypi computer-use 演进方向。对比对象为两插件在用户机器上的已安装副本：官方 `~/.kimi-code/plugins/managed/kimi-cu-win`（v0.2.14），mypi `~/.kimi-code/plugins/managed/computer-use`（v0.1.0，nuphus adapter 旧引擎；其源目录为 `built-in-cli/computer-use/`，新架构见 `mcp_service/mcp_tools/computer-use/`）。

## 一、定位一句话

| 插件 | 一句话 |
|------|--------|
| **kimi-cu-win**（官方） | **薄壳 + 原生 Windows runtime**：插件只是启动 `%LOCALAPPDATA%\KimiCU\kimi-cu.exe mcp` 的 wrapper，真正能力（截图/UIA/真实输入）全在已打包的 Rust 二进制里，走真实前台输入优先、UIA 观察辅助的路线 |
| **computer-use**（mypi） | **TS 引擎 + 第三方 MCP adapter**：node/tsx 引擎连 nuphus MCP（旧）做"手眼"，在引擎层做消化、超时、变化信号、确定性布局等工程化包装，并配套 workflow 编写规范（SKILL + check-workflow） |

## 二、架构对比

```mermaid
flowchart TB
    subgraph official["kimi-cu-win（官方，v0.2.14）"]
        A1["kimi.plugin.json<br/>mcpServers.win = cmd.exe /c bin\\kimi-cu-mcp.cmd"]
        A2["bin/kimi-cu-mcp.cmd<br/>定位 kimi-cu.exe（env → LocalAppData → ProgramFiles）"]
        A3["kimi-cu.exe（原生 Rust 二进制，签名+自动更新）<br/>截图 + UIA 树 + 真实鼠标键盘/剪贴板输入 + overlay"]
        A4["skills/kimi-cu/SKILL.md<br/>使用手册（workflow/后端语义/安全/排障）"]
        A1 --> A2 --> A3
        A1 --> A4
    end

    subgraph mypi["computer-use（mypi，v0.1.0 旧引擎）"]
        B1["kimi.plugin.json<br/>mcpServers.engine = node bin/computer-use.js engine stdio"]
        B2["bin/computer-use.js（CLI Harness）<br/>engine / check-workflow / verify"]
        B3["src/engine.ts（TS 引擎）<br/>nuphus MCP client + 消化感知 + 变化信号 + 超时 + 布局"]
        B4["nuphus MCP（第三方，OCR+输入）<br/>@nuphus/nuphus-mcp-win32-x64"]
        B5["workflow.md + agents/screen-operator.md + SKILL + examples"]
        B1 --> B2 --> B3 --> B4
        B2 --> B5
    end
```

**核心差异：能力所在层完全不同。**

- 官方把"观察 + 输入"做成本机原生 runtime，插件只负责找到并拉起 exe。runtime 独立安装、独立更新（`check-update` / `upgrade` / 控制面板，INSTALL.md:85-104）、有 `doctor` 自诊断（INSTALL.md:73）、有 Authenticode 签名校验与 SHA-256 校验（INSTALL.md:22,91-94）、失败自动回滚（INSTALL.md:94）。
- mypi 把引擎逻辑写在 TS 里，依赖 nuphus MCP 提供底层"手眼"。引擎层补了大量 nuphus 缺失的工程化能力（见第五节），但底层仍是第三方 adapter，且需要 `third_party/mcp/windows-mcp/venv` Python 环境（engine.ts:35-45）。

## 三、工具面对比

### 官方（13 个，kimi.plugin.json mcpServers.win.enabledTools）

```
list_apps / launch_app / activate_window / get_app_state / click / type_text
press_key / scroll / set_value / perform_secondary_action / select_text / drag / turn_ended
```

### mypi（12 个 screen_*，engine.ts MCP_TOOLS:222-331）

```
screen_perceive / screen_perceive_region / screen_window_title / screen_act
screen_scroll_page / screen_scroll / screen_click / screen_hotkey / screen_type
screen_layout_windows / screen_clear_obstacles / screen_back
```

### 关键能力差异点

| 维度 | kimi-cu-win（官方） | computer-use（mypi 旧引擎） |
|------|-------------------|---------------------------|
| **感知形态（多模态）** | **多模态**：`get_app_state` `full`/`image` 模式把截图图像返回给模型直接看图，`ax` 只给 UIA 树、`text` 只给轻量文本（SKILL.md 明说 `text` 模式"without screenshot image content"——反证其他模式带图像）；模型靠视觉理解 + UIA 索引双通道 | **非多模态**：引擎层 OCR 消化成文本摘要（`texts`/`errHits`/`targets`，engine.ts:87-99 extractPerceive），模型只看文本不看图；小字/图密集区域靠 `screen_perceive_region` 放大重 OCR 补偿。注意 mypi 的"双通道"（自研 screen-mcp：Paddle + win OCR，见 `mcp_service/mcp_tools/screen-mcp/package.json`）是**双 OCR 引擎并行合并**，两条通道都产出文本——与官方的"视觉+UIA"双通道不是一回事，没有视觉通道 |
| 观察模式 | `get_app_state` 四种模式：`full`（截图+UIA）/`image`（仅截图）/`ax`（仅 UIA 树）/`text`（轻量 visible_text，适合滚动后确认文本） | `screen_perceive`（窗口级/全屏 OCR 消化）+ `screen_perceive_region`（区域聚焦）+ `screen_window_title`（Win32 确定性标题） |
| 输入路径 | **真实前台输入优先**（`foreground_*` 后端：真实鼠标、剪贴板 Ctrl+V、Ctrl+A 全选），UIA 仅用于观察与原生控件语义；`click(index)` 用 UIA 定位矩形但实际仍走真实鼠标（README.md:73-74） | 走 nuphus `desktop_input` / `desktop_mouse`（第三方模拟），引擎层做 120ms 鼠标节流防驱动 bug（engine.ts:50-60） |
| 输入验证 | `type_text` 返回 `verification`（`matched`/`unavailable`），`submit:true` 仅在 matched 时发 Enter，否则返回 `submitted:false` + 跳过原因（README.md:75） | 无验证：`screen_type` 逐字符输入 + 回车（engine.ts:155-163），生效与否靠事后 `screen_perceive` 的 `content_changed` 判断 |
| 滚动 | `scroll` 返回 `movement_evidence` 判断滚动是否真生效（README.md:75） | `screen_scroll_page` 键盘翻页 + 提示"滚动后必须跟 screen_perceive 确认"（content_changed） |
| 窗口定位 | `snapshot_id`：截图坐标系快照，窗口移动/缩放/换进程后 mutation 工具拒绝陈旧 snapshot（README.md:111-116） | hwnd 直传；`screen_window_title` 做确定性确认（不靠 OCR 猜，坑 24） |
| 并发 | 真实输入 session 占用，占用时返回 `computer_use_busy` + `retryable=true`，只读观察仍可用（README.md:77） | 无并发保护（单引擎单连接） |
| 中止 | 用户按 Esc 停止当前 turn 真实输入；`turn_ended` 清理 overlay + Esc 状态（README.md:76-77） | 无（超时由引擎 5s 兜底） |
| 应用启动 | `launch_app` 按 exe/StartApps 名启动 | 无（依赖用户/主 agent 预启动） |
| 原生控件 | `set_value` / `perform_secondary_action` / `select_text` / `drag`（UIA 语义） | 无（纯截图+坐标点击/输入） |

## 四、可靠性工程对比

| 机制 | kimi-cu-win | computer-use（mypi） |
|------|------------|---------------------|
| 前台锁突破 | runtime 内部处理（真实输入会自动激活窗口） | 引擎层 `cmdAct`：API 激活 → 轮询校验 → 失败后模拟点击标题栏（engine.ts:121-153，坑 25） |
| 死循环防护 | 无明确机制（靠 SKILL 提示 re-observe） | **`content_changed` + `no_progress` 程序信号**：感知指纹比较，连续 3 次相同 → `no_progress:true` → workflow 硬规则要求立即放弃（engine.ts:354-372 + workflow.md:53） |
| 超时 | runtime 内部 | 引擎 5s/工具超时 + 客户端 35s 兜底（engine.ts:614,863） |
| 最小化窗口 | `get_app_state` 被动观察；需先 `activate_window`（README.md:70） | `screen_layout_windows` 用 win32-place 恢复最小化 + SetWindowPos（engine.ts:461-509，坑 26/27） |
| 遮挡清除 | 无 | `screen_clear_obstacles` 确定性移走覆盖目标的全屏窗口（engine.ts:513-538） |
| 错误码 | 结构化错误（`computer_use_busy` 等） | ERR_XXX 错误码 + 结构化 `{ok,error}`（CLI 层） |
| 权限/升级 | Authenticode 签名 + SHA-256 + 自动更新回滚（INSTALL.md:22,85-104） | 无（npm install 依赖） |

## 五、mypi 独有的工程化资产（官方没有的）

1. **workflow 编写规范**（`skills/computer-use-workflow/SKILL.md` + `examples/` + `workflow.md`）：给 screen-operator 的执行指引——强制章节（总则/顶层布局/放弃阈值/状态→动作决策/归还前台/纪律/已知边界）、任务粒度标准（一步 = 一个引擎原语）、工具名白名单。
2. **check-workflow 校验器**（`bin/computer-use.js check-workflow`，workflow-check.ts）：静态校验 workflow 结构合规、工具名是否在白名单——把"workflow 写对"变成程序可检查项，而非靠 agent 自觉。
3. **CLI Harness 标准**：`help --json` / JSON 输出 / ERR_XXX 错误码 / `verify` 自测试命令（bin/computer-use.js）。
4. **双目标安装器**（install.mjs）：`--target kimi`（装到用户插件目录 + installed.json 登记）vs `--target mypi`（只写项目 config.toml + .agents/skills/，不污染用户目录）。
5. **确定性工程 × Agent 混合驱动**（AGENTS.md 核心原则）：引擎给确定性信号（content_changed/no_progress/errHits），语义判断归 screen-operator（kimi -p 反射弧），主 agent 只观察。官方插件没有"主 agent - 反射弧 - 引擎"三层编排概念，SKILL 直接指导同一个 agent 用工具。
6. **屏幕操作经验沉淀**：引擎注释里大量坑编号（坑 21/23/24/25/26/27/28/29/32/33）——鼠标节流、双向滚动、窗口标题确认、前台锁、Electron 几何还原、toggle 感知前置等，这些是踩坑后固化成代码/workflow 规则的经验资产。

## 六、各自短板

### kimi-cu-win

- **闭源 Proprietary**（kimi.plugin.json license）——行为不可审查、不可改；runtime 是预编译二进制，出问题只能等官方修。
- **无测试/校验资产**：插件目录内无 test/verify/check——质量靠官方内部保证，用户不可自证。
- **UI 打扰**：真实前台输入期间会显示状态 pill + 蓝色边缘 glow + second cursor（README.md:17）——对"用户零操作"的演示/验证场景是可见干扰（虽可点击穿透）。
- **无 workflow 编排资产**：SKILL 是使用手册而非任务编排规范；多步任务的"放弃阈值/确认信号/进度追踪"依赖 agent 临场发挥，没有程序信号（如 no_progress）兜底。
- **对 Web/Electron 依赖真实前台**：执行时目标窗口会被短暂激活、鼠标会移动（README.md:193）——不适合后台静默操作场景。

### computer-use（mypi 旧引擎）

- **依赖第三方 nuphus**：底层手眼是 `@nuphus/nuphus-mcp`（engine.ts:20-21），nuphus 是社区项目，稳定性和维护持续性不受控；且需要 Python venv 环境（engine.ts:35-45），部署链长。
- **非多模态、感知受 OCR 质量上限**：模型只看 OCR 消化后的文本摘要，不看截图——识别质量完全押在 OCR 引擎上（自研双 OCR：Paddle + win OCR，见 `mcp_service/mcp_tools/screen-mcp/`），小字/图形/图标/颜色/布局视觉信息全部丢失；官方直接给图 + UIA 索引，模型能"看到"而不仅是"读到"（对比见第三节感知形态行）。
- **输入无验证**：`screen_type` 打完后不确认是否真输入成功（对比官方 `verification: matched`），只能靠事后感知推断。
- **hwnd 硬编码**：workflow.md 和 agents/screen-operator.md 里 VS Code hwnd 460498 / kimi 终端 hwnd 133204 是写死的（workflow.md:13）——换机器/换窗口就失效，非通用方案。
- **无真实输入/无 UIA 语义**：不做 `launch_app`、`set_value`、`drag` 等原生能力；无法处理需要 UIA 语义的控件（进度条/滑块/列表选择）。
- **旧引擎已归档**：mypi 侧 2026-08-05 架构重构后，nuphus adapter 引擎已归档到 `mcp_service/mcp_tools/computer-use/archive/`，新架构 = openhands-client（壳 agent-server → 大脑/小脑）+ 自研 screen-mcp（Paddle v6 双通道 + Win32 FFI + win OCR）——managed 插件里的旧引擎是历史版本（其 mcpServers 连的 nuphus 在当前项目 config.toml 中已无对应 server，见 `config.toml` 的 `[mcp.servers.screen-mcp]`）。

## 七、结论 / 与 mypi 的相关性

**官方强在"底座"（手眼能力 + 工程成熟度），mypi 强在"上层"（任务编排 + 经验固化 + 可审查性）。** 两者不是同一层级的对手——官方把底层做厚（真实输入、UIA、签名更新、并发保护），mypi 把上层做厚（workflow 规范、确定性信号、坑经验代码化）。

对 mypi 的启示：

1. **官方验证了"真实前台输入优先 + UIA 观察辅助"是 Windows 上 Electron/Web/飞书等前端应用的正确路线**（README.md:73）——mypi 自研 screen-mcp 应沿此方向：真实输入触发前端事件，UIA 只用于观察/定位，避免只改 UIA 值的假成功。这也是当前 mypi 已自研 Win32 FFI 输入通道的方向。
2. **mypi 的工作流编排资产（check-workflow/放弃阈值/状态→动作）是官方没有的护城河**——官方 SKILL 是线性使用手册，mypi 是"状态→动作"决策规则 + 程序校验。这符合 mypi "确定性工程 × Agent 混合驱动"方法论，值得继续保有并迁移到新架构（screen-mcp + openhands-client）。
3. **可借鉴的官方机制**：`snapshot_id` 坐标系校验（mypi 目前 hwnd 直传，窗口移动后陈旧坐标无防护）；`type_text verification:matched` 输入确认（mypi 靠事后感知推断）；`computer_use_busy` 并发占用（mypi 新架构多会话后需要）；`turn_ended`/Esc 停止语义。
4. **官方短板印证 mypi 判断**：闭源不可审查 + 无自证测试 + UI 打扰 → mypi 坚持开源自研引擎 + 自测试（self-test/verify）+ 可关 overlay 的方向是合理的差异化。
5. **多模态是官方的手眼差异化，mypi 需决策**：官方 `get_app_state` 把截图直接喂给多模态模型（视觉 + UIA 双通道），mypi 旧引擎与自研 screen-mcp 都是 OCR 文本消化（非多模态）。对 mypi 意味着：a) 自研引擎的确定性信号（content_changed/no_progress 指纹）建立在 OCR 文本上，换成看图后指纹比较需改设计；b) 若主模型不是多模态，OCR 消化仍是必要路径，但应保留"需要时给图"的通道（如 screen_shot 工具）弥补小字/图形/布局盲区；c) 渲染验证类任务（本项目主要场景）对"读文本 + 确认结构"够用，多模态红利有限——按任务类型选，不是越高越好。
6. **结论**：官方 kimi-cu-win 适合作为"通用 Windows GUI 操作"的即插即用底座；mypi computer-use 的定位应是"特定任务（如渲染验证）的编排化、可验证、可审查"方案。若 mypi 新架构想减少自研成本，可将官方插件作为底层手眼的备选（其 MCP 工具面已成熟），把 mypi 精力集中在 workflow/大脑-小脑编排层——但需接受闭源 + 无自证测试的风险。

## 附：来源索引

- 官方插件：`~/.kimi-code/plugins/managed/kimi-cu-win/`（README.md / INSTALL.md / kimi.plugin.json / bin/kimi-cu-mcp.cmd / skills/kimi-cu/SKILL.md）
- mypi 插件：`~/.kimi-code/plugins/managed/computer-use/`（kimi.plugin.json / bin/computer-use.js / src/engine.ts / src/mcp/config.ts / src/mcp/mcp-client.ts / workflow.md / agents/screen-operator.md / install.mjs / skills/computer-use-workflow/SKILL.md）
- mypi 新架构：`mcp_service/mcp_tools/computer-use/README.md`（2026-08-05 重构声明：旧 nuphus adapter 引擎归档 `archive/`）、`mcp_service/mcp_tools/screen-mcp/`（自研 screen MCP server，替代 nuphus-mcp 桌面层）、根 `config.toml`（`[mcp.servers.screen-mcp]` 为主通道，已无 nuphus server）
- 本机 runtime 状态：`%LOCALAPPDATA%\KimiCU\kimi-cu.exe doctor` → version=0.2.14, mcp=true, helper=embedded, agent running

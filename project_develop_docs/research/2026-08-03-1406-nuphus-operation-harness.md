# nuphus-mcp 操作 harness 研究报告（harness 内建在工具层，不是独立 loop）

> 创建日期: 2026-08-03 14:06
> 场景: computer_use 编排踩坑（devlogs 坑 10：MCP 提供原子操作工具但无 harness 逻辑，coding agent 直调工具动作太快触发 Windows bug——鼠标变慢、VS Code 抢回焦点、归还前台失败）后，研究 nuphus-mcp 如何解决"操作 harness"。结论：**harness 内建在工具层（InputEngine + AutomationLock），agent 不需要也不应该自建操作循环**。
> 前置: `2026-08-03-1155-nuphus-mcp.md`（nuphus 总研究，perceive 双通道）+ `built-in-cli/computer-use/computer_use_goal_runtime/archive/pitfalls.md`（坑 10）
> 方法: 本地源码取证（`D:/learn/agent/nuphus-mcp/crates/`）：`desktop-api/src/input/{mod.rs,mouse.rs,keyboard.rs,sendinput.rs}`（InputEngine 输入引擎）、`nuphus-mcp/src/automation_lock.rs`（互斥锁）、`nuphus-mcp/src/tools/desktop.rs`（工具薄封装）

## 核心结论（一句话）

**nuphus 把"符合 Windows 操作逻辑的 harness"内建在工具层：焦点管理（`ensure_active`：激活→校验→强制）、人类节奏（每个输入事件 10-200ms 间隔）、跨进程互斥（`automation_lock`）——agent 只需声明操作意图，工具自动处理"像人"的节奏与焦点。mypi 踩坑的根因不是缺 harness，而是在工具之上自造了一层错误编排（重复 activate、自写滚动循环、多余 sleep），破坏了内建 harness。**

## 1. 问题背景：为什么会有"harness"这个诉求

mypi computer_use 实测踩坑（devlogs 坑 10）：
- **VS Code 抢回焦点**：`desktop_window_activate` 返回 `activated:true` 但 3s 后前台被 VS Code 抢回，归还前台失败
- **鼠标变慢**：连续 `desktop_mouse scroll`×3 + `perceive`×4 后系统鼠标异常
- **动作太快不像人**：agent 直调底层工具，事件间隔 <300ms、无节奏、无校验间隙

用户洞察："MCP 提供了操作的工具，但操作的 harness 逻辑没有给你——需要一套符合 Windows 操作逻辑的 agent loop"。

## 2. nuphus 的 harness：内建在工具层（不是独立 loop）

```mermaid
flowchart TB
    subgraph "MCP 工具层（薄封装）"
        T1["desktop_mouse / desktop_input / desktop_window_activate"]
    end
    T1 --> E[InputEngine<br/>desktop-api/src/input/mod.rs]
    E --> F1["焦点层 ensure_active<br/>激活→校验→强制"]
    E --> F2["节奏层<br/>10-200ms/事件"]
    E --> F3["互斥层 AutomationLock<br/>跨进程独占机器资源"]
```

**关键设计**：MCP 工具是薄封装，全部 harness 逻辑在 `InputEngine`（Rust 库层）——任何调用方（MCP 客户端、未来其他通道）自动获得同样规则，**不依赖调用方自觉**。

### 2.1 焦点层：ensure_active（每个操作前自动调用）

```mermaid
flowchart TD
    A["输入操作（click/scroll/type/hotkey/drag）"] --> B{"target 已 verify?"}
    B -- "是（缓存）" --> Z["直接操作"]
    B -- "否" --> C["SetForegroundWindow(hwnd)"]
    C --> D["sleep 100ms"]
    D --> E{"GetForegroundWindow == hwnd?"}
    E -- "是" --> F["target.verify() 缓存"]
    E -- "否（被限制/被抢）" --> G["force_foreground:<br/>AttachThreadInput(当前线程→目标线程)<br/>+ SW_RESTORE + SetForegroundWindow<br/>+ AttachThreadInput(分离)"]
    G --> H["sleep 200ms"]
    H --> F
    F --> Z
```

- **`is_foreground` 校验**：activate 后立即 `GetForegroundWindow` 对比——**不信任 SetForegroundWindow 的返回值**（Windows 规则：只有当前前台进程能成功切换前台，后台进程调用常静默失败）
- **`force_foreground`（AttachThreadInput hack）**：把当前线程输入队列附加到目标窗口线程 → 绕过前台限制 → `SW_RESTORE`（还原最小化）→ 再次 `SetForegroundWindow` → 分离。**这是"VS Code 抢回焦点"的正解**——我裸调 activate 没有这层强制
- **`target.verify()` 缓存**：同一操作会话内只激活一次，后续操作直接复用——避免重复 activate 触发焦点竞争

### 2.2 节奏层：人类操作节奏内建（输入事件级）

| 操作 | 实现（源码证据） | 节奏 |
|------|----------------|------|
| 鼠标点击 | `move_to` → LEFT_DOWN → **sleep 50ms** → LEFT_UP | 按下-抬起 50ms（模拟按键时长） |
| 鼠标滚动 | `for _ in 0..amount { mouse_event(WHEEL); sleep 10ms }` | **逐格发**，每格 10ms（不是一次性大滚动） |
| 鼠标拖拽 | 20 步线性插值，每步 `move_to` + sleep 10ms | 平滑移动（模拟人手轨迹） |
| 键盘 | 键间 sleep 30-50ms | 按键间隔 |
| 打字 | `char_delay_ms` 字符延迟 + 提交后额外延迟 | 可配置打字速度 |
| 激活 | ensure_active：100ms + 200ms | 激活-校验间隙 |

**核心**：节奏在**输入事件层**（最细粒度），不是 agent 编排层——agent 编排层无法控制"按键间 50ms"，只有工具内建能做到。

### 2.3 互斥层：automation_lock（跨进程独占）

- 桌面/浏览器操作**独占机器资源**（鼠标/键盘/屏幕）——同一时刻最多一个 Agent 执行自动化操作
- **短持有**：锁只在单个工具调用期间持有（Drop guard 释放），不绑定 Agent 会话——空闲 server 不持锁
- **忙拒绝**：其他持有者存在时返回明确 "busy" 而非阻塞——调用方稍后重试
- **崩溃自愈**：过期锁 TTL 90s（> 最长工具超时 30s）自动回收
- 锁文件 `{data_dir}/Nuphus/nuphus-mcp/automation.lock`（跨进程共享，多个 nuphus 实例协调）

## 3. 为什么"内建工具层"是正确的 harness 设计（vs 自建独立 loop）

| 维度 | 内建工具层（nuphus） | 自建独立 loop（我之前的错误方向） |
|------|---------------------|----------------------------------|
| 覆盖 | 任何调用方自动获得（MCP 客户端/CLI/未来通道） | 每个调用方要自己实现一遍 |
| 节奏粒度 | 输入事件级（按键间 50ms）——编排层做不到 | agent 编排层只能加"步骤间 sleep"，控制不了事件级 |
| 焦点时机 | 操作前自动校验+强制（`GetForegroundWindow` 对比） | agent 事后校验太晚（VS Code 已抢回） |
| 互斥 | 跨进程锁（多 agent 不冲突） | 独立 loop 无互斥 |
| 心智负担 | agent 只声明意图 | agent 要自己管焦点/节奏/互斥 |

## 4. mypi 踩坑根因复盘：工具之上自造编排

| 我的错误 | nuphus 内建正确做法 |
|---------|-------------------|
| 每次操作都 `desktop_window_activate`（重复激活） | `target.verify()` 缓存——一次激活，会话内复用 |
| 自写滚动循环（scroll×3 + perceive×4，每步加 sleep） | `desktop_mouse scroll {amount: N}` 一次调用——内建逐格 10ms |
| activate 后加 1200-2500ms 多余 sleep | 内建 100+200ms 校验间隙，不加额外 sleep |
| activate 后不校验（信 `activated:true`） | 内建 `is_foreground` 校验 + `force_foreground` 强制 |
| 自己归还前台（裸 SetForegroundWindow） | 用 nuphus activate（内建 AttachThreadInput 强制） |

## 5. 对 mypi harness 的启示（设计结论）

### 5.1 完整视图：harness 是三层，不是一层

```mermaid
flowchart TB
    L3["L3 决策层（agent/SKILL）<br/>意图声明 · 结果校验 · 归还前台<br/>纪律（5s 时间窗口/禁止清单）"]
    L2["L2 场景层（CLI 单一接口）<br/>多步编排：打开→预览→滚动→感知→搜索<br/>mermaid-scan 是样板"]
    L1["L1 事件层（工具内建 harness）<br/>焦点 ensure_active · 节奏 10-200ms · 互斥锁<br/>nuphus InputEngine + AutomationLock"]
    L3 --> L2 --> L1
```

**踩坑根因的架构解读**：之前 agent 直接拿 L1 原子工具当 L2 用（自己编排打开→滚动→感知），跳过场景层又破坏事件层——三层职责全乱。**正确分工**：
- **L1 内建**（nuphus 已做）：事件级规则（焦点/节奏/互斥）——粒度细到工具层才能做，任何调用方自动获得
- **L2 外置**（CLI）：场景级编排——一个场景一个程序接口，agent 只传参数（mermaid-scan）
- **L3 决策**（SKILL）：纪律——何时用、怎么校验、用完归还（已写入 SKILL.md "agent 操作纪律"）

### 5.2 内建的边界：默认值内建 + 关键参数可覆盖

内建 ≠ 黑盒僵化。原则：**协议性规则内建（不可违反），场景性参数外露（可调优）**。
- 节奏默认内建（点击 50ms、滚轮 10ms）——但打字速度可配（`char_delay_ms`）
- 焦点强制内建（AttachThreadInput）——但保留 `is_foreground` 校验的透明结果
- 若把"业务规则"塞进工具层（如固定滚动 8 格），就过度内建了——滚动是场景参数，节奏是协议

### 5.3 推广启发：规则内建在正确的抽象层级（不止 computer_use）

判断标准：**一个规则如果"每个调用方都必须遵守否则出错"就该内建；"不同场景不同选择"就该外露**。

| mypi 模块 | 应内建的协议性规则 | 当前状态 |
|-----------|-------------------|---------|
| mcp_call | 重试/超时/幂等（工具调用是协议边界） | 已有超时（ERR_MCP_TIMEOUT），重试/幂等待评估 |
| hook | 失败隔离（observe-only 不阻断） | ✅ 已内建（事件级规则在 hook 层） |
| check | 规则引擎配置化（default-config.json） | ✅ 规则在配置层，不在调用方 |

### 5.4 agent 侧只做三层（设计结论）

1. **不建独立操作 loop**——nuphus 工具已内建焦点/节奏/互斥，mypi 通过 `mcp_call` 直用；自建 loop 是重复造轮子且无法达到事件级节奏
2. **agent 侧只做三层**：
   - **意图声明**：单一程序接口（如 mermaid-scan check，编排+校验全进程序）
   - **结果校验**：`window-facts active` 校验焦点（工具内已校验，agent 层做最终确认）
   - **归还前台**：操作完 activate 用户窗口（nuphus 内建强制），`window-facts` 校验
3. **归还前台正确实现**：直接 `desktop_window_activate`（内建 `force_foreground`/AttachThreadInput，能抢回 VS Code）——不自己 SetForegroundWindow；归还后校验，被抢不硬抢（≤2 次交回用户）
4. **节奏信任**：不加多余 sleep；nuphus 内建 10-200ms 节奏足够"像人"
5. **操作粒度**：一次 perceive → 批量动作（中间不重感知）；滚动一次 `amount` 大值（内建逐格）

## 6. 参考

- nuphus 源码: `D:/learn/agent/nuphus-mcp/crates/desktop-api/src/input/`（mod.rs ensure_active/force_foreground、mouse.rs 点击/滚动/拖拽、keyboard.rs、sendinput.rs char_delay）
- nuphus 源码: `D:/learn/agent/nuphus-mcp/crates/nuphus-mcp/src/automation_lock.rs`（跨进程互斥锁）
- 踩坑记录: `built-in-cli/computer-use/computer_use_goal_runtime/archive/pitfalls.md`（坑 10）

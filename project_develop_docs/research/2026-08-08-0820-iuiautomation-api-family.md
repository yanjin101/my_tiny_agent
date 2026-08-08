# UI Automation（IUIAutomation）API 家族研究

> 创建日期: 2026-08-08 08:20
> 场景: 官方 kimi-cu-win 插件把 UIA（UI Automation）作为"截图 + UIA 树"双通道之一（观察/定位），mypi 新旧引擎均无 UIA 通道——理解 IUIAutomation 这个 API 家族是什么、由哪些部分组成、与 MSAA 的关系，评估 mypi 引入 UIA 的价值与代价。

## 一、一句话定位

**UI Automation（UIA）是 Windows 的辅助功能框架（accessibility framework）**：让程序可以**读取和操作**桌面上的 UI 元素——按钮、菜单、列表、文本框等。它同时服务两类消费者：辅助技术产品（屏幕阅读器等，给残障用户用）和自动化测试脚本（给程序用）。官方定义为"assistive technology products, such as screen readers, to provide information about the UI to end users and to manipulate the UI by means other than standard input. UI Automation also allows automated test scripts to interact with the UI"（[UI Automation - Win32 apps](https://learn.microsoft.com/en-us/windows/win32/winauto/entry-uiauto-win32)）。

`IUIAutomation` 是它的**客户端 COM 接口族的根**（`IUIAutomation` → `CUIAutomation` 对象），因此常被用来指代整个家族。

## 二、家族构成：两个角色 + 一个核心

```mermaid
flowchart TB
    subgraph provider["Provider（提供方）— 暴露 UI"]
        P1["标准控件<br/>Win32 / Windows Forms / WPF 自带<br/>微软内置 provider，无需实现"]
        P2["自定义控件<br/>开发者实现 IRawElementProviderSimple<br/>+ 控件模式接口（IScrollProvider 等）"]
    end
    subgraph core["UIA Core（核心服务）"]
        C["跨进程代理 +<br/>运行时 ID 生成 + 默认窗口 provider + 事件路由"]
    end
    subgraph client["Client（客户端）— 消费 UI"]
        C1["IUIAutomation / CUIAutomation 对象<br/>（C/C++ COM）"]
        C2["托管 API<br/>（.NET / System.Windows.Automation）"]
        C3["辅助技术（屏幕阅读器）<br/>与自动化测试脚本"]
    end
    P1 --> C
    P2 --> C
    C --> C1
    C --> C2
    C --> C3
```

- **Provider（提供方）**：暴露 UI 元素。微软对标准控件（Win32/Windows Forms/WPF）**自带 provider，开发者无需实现**；只有自定义控件才需要实现 provider 接口（[UI Automation Providers Overview](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-providersoverview)）。
- **Client（客户端）**：消费 UI。通过创建 `CUIAutomation` 对象获得一组客户端接口（`IUIAutomation` 根 + 元素/属性条件/控件模式/事件处理接口），见 [UI Automation Clients - Win32 apps](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-entry-uiautoclientsforwin32apps)。
- **Core（核心服务）**：**位于 provider 与 client 之间**，跨进程调用 provider 接口、为元素生成唯一运行时 ID、提供默认窗口 provider、路由事件——client 不直接接触 provider，这是 UIA 相对 MSAA（client 直连 server）的关键架构差异（[UI Automation and Active Accessibility](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-msaa)）。

**为什么是"两个角色 + 一个核心"**：provider 实现 `I*Provider` 接口族（供 core 调），client 用 `IUIAutomation*Pattern` 接口族（core 转译）。例如滚动：provider 实现 `IScrollProvider`，client 看到的是 `IUIAutomationScrollPattern`——同一功能，两侧接口不同（[UI Automation Control Patterns Overview](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-controlpatternsoverview)）。

## 三、核心概念：树 / 控件模式 / 属性 / 事件

### 1. UIA 树（三视图）

UI 以树结构暴露：根 = 桌面（desktop），子 = 应用窗口，再往下 = 控件。树**不是固定结构**——按需构建、随元素增删变化，全量可能上千元素（[UI Automation Tree Overview](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-treeoverview)）。

| 视图 | 内容 | 用途 |
|------|------|------|
| Raw view（原始） | 全部元素，最接近原生结构 | 最详细；WPF 按钮与 Win32 按钮的 raw view 不同 |
| Control view（控件） | `IsControlElement=true` 的元素 | 自动化测试最关心：能交互/提供信息的控件 |
| Content view（内容） | 控件视图中 `IsContentElement=true` 的子集 | 屏幕阅读器最关心：真正传达信息的元素 |

### 2. 控件模式（Control Patterns）——"控件能做什么"的契约

UIA 把控件行为拆成**可组合的模式接口**，client 查询元素支持哪些模式，再通过对应接口操作（[Control Patterns Overview](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-controlpatternsoverview)）。

| 模式 | 做什么 | provider / client 接口示例 |
|------|--------|---------------------------|
| Invoke | 可被调用的控件（按钮） | `IInvokeProvider` / `IUIAutomationInvokePattern` |
| Toggle | 可切换状态（复选框/可勾选菜单项） | `IToggleProvider` / `IUIAutomationTogglePattern` |
| ExpandCollapse | 可展开/折叠（菜单、树节点） | `IExpandCollapseProvider` / `IUIAutomationExpandCollapsePattern` |
| Scroll | 可滚动（列表/视图/组合框） | `IScrollProvider` / `IUIAutomationScrollPattern` |
| ScrollItem | 滚动到指定项 | `IScrollItemProvider` / `IUIAutomationScrollItemPattern` |
| Selection / SelectionItem | 选择容器/容器中的项（列表、组合框） | `ISelectionProvider` / `IUIAutomationSelectionPattern` |
| Value / RangeValue | 有值控件（日期选择器 / 滑块） | `IValueProvider` / `IUIAutomationValuePattern` |
| Text / TextEdit | 编辑框/文档文本 | `ITextProvider` / `IUIAutomationTextPattern` |
| Grid / GridItem | 网格（表格、资源管理器大图标视图） | `IGridProvider` / `IUIAutomationGridPattern` |
| Table / TableItem | 带表头的网格 | `ITableProvider` / `IUIAutomationTablePattern` |
| Drag / DropTarget | 可拖拽 / 拖放目标 | `IDragProvider` / `IUIAutomationDragPattern` |
| Transform | 可移动/缩放/旋转 | `ITransformProvider` / `IUIAutomationTransformPattern` |
| Window | 顶层窗口/MDI 子窗/对话框 | `IWindowProvider` / `IUIAutomationWindowPattern` |
| Dock | 可停靠（工具栏/工具面板） | `IDockProvider` / `IUIAutomationDockPattern` |

> 全部模式共 28 种（上表为常用 14 种）。模式**可组合**：一个控件实现多个模式来描述完整能力；且是**动态的**——多行编辑框文本多时可滚动（支持 Scroll），删到一行以下滚动消失（不再支持）。

### 3. 属性与事件

- **属性**：元素有通用属性（Name、ControlType、BoundingRectangle 矩形、IsEnabled、IsOffscreen 等）+ 控件模式专属属性（Scroll 的滚动百分比、Value 的值等）。支持**缓存**（跨进程批量取属性，一次往返）——这是 MSAA 没有的能力（[UIA and MSAA](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-msaa)）。
- **事件**：结构变化（元素增删）、焦点变化、属性变化、窗口开关等。订阅可按**树局部**精确限定（不只按事件类型），事件回调直接携带元素对象——比 MSAA 依赖 WinEvent hook 更精确（[UIA and MSAA](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-msaa)）。

## 四、UIA vs MSAA（前身）：为什么 UIA 是替代品

MSAA（Microsoft Active Accessibility）是 Win95 引入的**旧辅助功能 API**，UIA 是它的继承者（[UIA and Active Accessibility](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-msaa)）。

| 维度 | MSAA（旧） | UIA（新） |
|------|-----------|----------|
| 通信架构 | server（IAccessible）与 client **直接通信** | **core 服务居中**，provider 与 client 分离 |
| 元素表示 | `IAccessible` 接口 + 子 ID 配对，难以比较 | 每个元素是 `IUIAutomationElement`，有唯一运行时 ID，可比较 |
| 树视图 | 暴露所有元素，client 自己过滤 | 三种预设视图（raw/control/content）+ 自定义过滤 |
| 能力描述 | 靠角色（accRole）+ 固定方法（accDoDefaultAction） | 控件类型（ControlType）**与功能解耦**，功能由控件模式描述，模式可组合 |
| 属性 | 所有 server 必须实现所有方法；属性少 | 属性多、provider 可不支持的返回 null、core 用默认窗口 provider 补全、支持缓存 |
| 事件 | 依赖 Windows 事件路由 + 客户端设 hook | 订阅树局部精确限定、事件回调直接给元素、可配合缓存预取 |
| 编程语言 | C/C++ + 脚本 | C/C++（COM，Win7 起）+ 托管（.NET） |

**关键差异一句话**：MSAA 把"元素是什么"（角色）当唯一线索去猜功能；UIA 把**控件类型与功能解耦**——功能由可组合的控件模式显式声明（checkbox 必须支持 Toggle，button 必须支持 Toggle 或 Invoke），client 查询模式就知道能做什么，不用猜。

**双向兼容**：UIA provider 可服务 MSAA client，MSAA server 也可被 UIA client 读取（通过 `IUIAutomationLegacyIAccessiblePattern`）；但 MSAA 信息少，两模型**不完全兼容**（[UIA and MSAA](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-msaa)）。

## 五、UIA 在 computer use 场景的定位（官方 kimi-cu-win 怎么用）

官方插件把 UIA 作为"观察 + 定位"通道，**不用 UIA 做主输入路径**（`used_backend` 后端语义，见 `~/.kimi-code/plugins/managed/kimi-cu-win/skills/kimi-cu/SKILL.md:120-137`）：

| 后端 | 能力 | 对应 UIA 模式 |
|------|------|--------------|
| `uia_value` / `uia_legacy_value` / `uia_range_value` | 原生 UIA 值 pattern 写值 | Value / RangeValue / LegacyIAccessible |
| `uia_invoke` / `uia_toggle` / `uia_expand` / `uia_collapse` | 原生 UIA 语义动作 | Invoke / Toggle / ExpandCollapse |
| `uia_selection_select` / `uia_scroll_pattern` / `uia_scroll_item` | 选择 / 滚动 | Selection / Scroll / ScrollItem |
| `foreground_*`（click/wheel/paste/ctrl_a） | **真实鼠标/剪贴板输入**（Electron/Web 优先） | 不用 UIA——真实输入 |

**官方路线**：Web/Electron/飞书等前端应用**优先真实前台输入**（`foreground_*`），UIA 主要用于：观察（读名字/值/角色/矩形）、元素定位（`click(index)` 用 UIA 解析目标矩形，实际点击仍走真实鼠标）、以及**显式原生控件语义**（滑块/进度条/原生列表用 `set_value`/`perform_secondary_action`/`select_text`/`drag`）。原因是前端应用"只改 UIA 值"是假成功（不触发前端事件），必须真实输入（SKILL.md:136-137）。

## 六、结论 / 与 mypi 的相关性

**IUIAutomation 是一个成熟的、微软长期维护的 Windows 原生能力库**（COM 双接口 + .NET 托管，WinXP 至今），提供：树（三视图）+ 控件模式（28 种，可组合）+ 属性（带缓存）+ 事件（树局部订阅）。相对 MSAA 是架构级替代（core 居中、类型与功能解耦、可缓存属性）。

对 mypi 的启示：

1. **mypi 目前零 UIA 是真实的缺口，但方向要选对**：mypi 旧引擎（nuphus adapter）和自研 screen-mcp 都只有 OCR 文本通道，无 UIA 树。官方已验证 UIA 的**正确用途是观察/定位/原生控件语义**，不是主输入路径（Web/Electron 必须真实输入）。mypi 若要引入，应沿官方路线：UIA 做观察/定位的补充通道，真实输入为主。
2. **UIA 对 mypi 的确定性工程是强补强**：mypi 的 OCR 是概率性的（识别错 → 决策错，需重试兜底）；UIA 树是**确定性结构**（元素名/类型/矩形/状态可精确读取，不受字体/分辨率/OCR 噪声影响）。引入 UIA 后，"确认哪个 tab 打开了""某个控件状态如何"这类判断可走确定性通道，正好契合 mypi "确定性工程 × Agent 混合驱动"方法论——确定性信号给引擎，语义判断归 Agent。
3. **引入代价**：UIA 无 TS 原生绑定，需要 Win32 FFI（koffi，screen-mcp 已有此基建）或 Python 子进程（win-ocr 已有此模式）绑定 COM 接口——**工程可行，且 screen-mcp 的 koffi 通道可复用**；但"读 UIA 树"是 COM 跨进程调用，实现 provider-agnostic 的树遍历 + 三视图过滤 + 模式查询需要中等工作量。
4. **最低成本切入点**：不是全量实现树遍历，而是**按需定点查询**——`GetClickablePoint`/`BoundingRectangle`/`Name`/`ControlType`/`IsOffscreen`（元素属性）即可覆盖大部分"确定性确认"需求（窗口/控件是否存在、在哪、什么类型）；控件模式（Value/Scroll/Invoke）做二期。这符合 YAGNI，且与官方"UIA 观察辅助"定位一致。
5. **注意 UIA 的边界**：UIA 树不是万能的——自定义控件无 provider 时只有 HWND 级信息（位置，见 Providers Overview 的 proxy 说明）；前端框架（Web/Electron）的 UIA 树质量取决于 Chromium 的 accessibility 暴露（通常有但深度浅）。所以 UIA 是**补 OCR 的确定性通道**，不能替代 OCR/截图。

## 附：来源索引

- [UI Automation - Win32 apps](https://learn.microsoft.com/en-us/windows/win32/winauto/entry-uiauto-win32) — 家族定义/适用场景/系统要求
- [UI Automation Tree Overview](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-treeoverview) — 三视图/片段/宿主
- [UI Automation Control Patterns Overview](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-controlpatternsoverview) — 28 种控件模式表（provider/client 接口）
- [UI Automation Providers Overview](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-providersoverview) — provider 类型/元素/框架/片段/宿主
- [UI Automation Clients - Win32 apps](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-entry-uiautoclientsforwin32apps) — 客户端接口族
- [UI Automation and Active Accessibility](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-msaa) — UIA vs MSAA 对比（架构/树/角色/属性/事件）
- 官方 kimi-cu-win 插件：`~/.kimi-code/plugins/managed/kimi-cu-win/skills/kimi-cu/SKILL.md:120-137`（`used_backend`：`uia_*` 与 `foreground_*` 分工）
- mypi 现状：`mcp_service/mcp_tools/screen-mcp/`（双 OCR 通道，无 UIA）、`built-in-cli/computer-use/`（旧引擎，nuphus adapter）

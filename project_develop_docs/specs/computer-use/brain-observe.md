# brain-observe — 大脑只读观察工具（眼睛）：brain-link 加只读感知通道

> 创建日期: 2026-08-15 04:30
> 场景: 端到端复测（plan 55 渐进式验证）暴露——大脑决策是"盲操作后靠结果反推"：输入法没切英文不先确认、输入路径不先确认、切了不确认是否成功又切回中文（反复踩坑）。根因 = 大脑没有"眼睛"（同步观察通道）：当前观察只能经 `cu_act screen_perceive` → brain-link 执行 → hook 注入返回（**异步，等小脑动作+注入**），无法边看边做。用户拍板：**给大脑装和小脑一样的眼睛——小脑能看的大脑也能看**。

## 业务场景

大脑（被管会话）决策需要实时环境信息（输入法状态/屏幕内容/窗口状态），但当前只能"下发 cu_act 让小脑感知 → 等执行结果注入返回"——异步链路导致：决策前看不了状态（盲操作）、感知结果滞后（等一轮注入）。本任务给大脑加**只读观察通道**（同步直接查），大脑边看边做：决策前确认输入法、输入后确认路径、小脑行动时同步观察。

## 功能范围

### 什么要做

1. **brain-link 加只读观察通道**（大脑直接查 screen-tools，不经 cu_act→注入异步链路）——同步观察小脑行动
2. **感知类工具全集给大脑**（用户拍板"小脑能看的大脑也能看"）：`screen_perceive` / `screen_perceive_region` / `screen_window_title` / `screen_windows_list` / `screen_screen_size` / `screen_input_method`——大脑可见的只读感知与 cu_act 小脑执行同源（同一 screen-tools 引擎）
3. **输入法检测**：大脑自己看前台窗口输入法状态（`GetWindowThreadProcessId` + `GetKeyboardLayout`，毫秒级零 OCR）——输入前查状态，根治"盲切输入法"
4. **操作类仍只走 cu_act 小脑执行**（用户确认边界）：click/type/hotkey/act/scroll/layout 大脑不直接调——大脑只决策不下手

### 什么不做（Out of Scope）

- **不给大脑操作类工具**（click/type/hotkey/act/scroll/layout）——小脑纯执行器职责不破（用户确认边界）
- **不做 OCR 错别字 LLM 纠偏**（原项目 S10 裁决：字符级信号到天花板，LLM 后校验成本高不做——走词表/一致性/拆字合并确定性路线，S10 已覆盖）
- **不改小脑工具面操作类语义**——EXPOSED_TOOL_NAMES 13→14（+screen_input_method 输入法检测，感知类新增；操作类 8 个不变）——input_method 必须进暴露面才能被 cu_input_method 经 screen-tools 路由（http-mcp 只对注册工具分发）
- **不改 e2e-mcp / brain-save / cu_status / cu_get_events / cu_trace / cu_act**（仅新增只读观察）

## 约束

- **确定性工程**：只读观察全部是确定性查询（screen-tools 本地 OCR + Win32 FFI），不引入 LLM 依赖（screen-mcp 已验证不依赖 LLM）
- **模块边界**：brain-link 复用已有 `callScreenToolHttp`（http JSON-RPC 连 screen-tools 8123）——不新增 import，不静态镜像 schema（与 plan 55 同源）
- **只读保证**：观察工具只调感知类（读），不碰操作类（写）——工具面白名单约束
- **零新依赖**：koffi 已装（ffi.ts 用），无新增

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 大脑眼睛 | **给大脑装和小脑一样的眼睛（只读感知）** | 用户拍板"先给大脑装上和小脑一样的眼睛 这样就能边看边做了"——盲操作根因 = 大脑没同步观察通道 | §业务场景 + §功能范围 |
| 感知范围 | **小脑能看的大脑也能看**——感知类工具全集给大脑（perceive/region/title/list/size） | 用户原话"小脑能看的大脑也能看"——大脑眼睛 = 完整感知能力，不只环境状态 | §功能范围 2 |
| 操作边界 | **操作类仍只走 cu_act 小脑执行**（click/type/hotkey/act/scroll/layout 大脑不直接调） | 用户确认边界"对的"——大脑只决策不下手，小脑纯执行器职责不破 | §功能范围 4 + §Out of Scope |
| 输入法检测 | **大脑自己看**（GetKeyboardLayout 确定性检测，挂大脑工具面，不绕小脑） | 用户原话"什么叫输入法检测放哪 大脑自己看啊"——输入前查状态根治盲切 | §功能范围 3 |
| 观察形态 | **只读通道 + 感知类白名单**（复用 screen-tools 工具，大脑直接调，不经 cu_act→注入异步链路） | 决策讨论定——大脑同步观察，不等小脑动作+注入返回 | §功能范围 1 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **主接缝 = brain-link.test.ts**（现有 mock screenTools 调用器）：mock 感知类工具返回 → cu_observe 只读通道断言（同步直接返回，不经 cu_act→注入）；操作类工具不可达断言（白名单约束）
- **输入法检测单测**：mock Win32（GetKeyboardLayout 返回值）→ cu_input_method 断言（en/zh 判定）
- 最高接缝 = 端到端复测（e2e_spawn computer_use goal → 大脑输入前 cu_observe 查输入法 → 不再盲切）

## 接口定义

### cu_observe（只读观察通道——大脑眼睛）

```typescript
// 大脑直接调 screen-tools 感知类工具（不经 cu_act→注入异步链路——同步返回）
cu_observe {tool: "screen_perceive" | "screen_perceive_region" | "screen_window_title" | "screen_windows_list" | "screen_screen_size", args?}
  → screen-tools 感知类工具直接返回（同源引擎，与 cu_act 小脑执行一致）
  // 白名单：仅感知类（读）；操作类（click/type/hotkey/act/scroll/layout）→ 拒绝（工具面约束）
  // 失败降级：screen-tools 不可达 → {ok:false, error} 不阻断
```

### cu_input_method（输入法检测——大脑自己看）

```typescript
cu_input_method {}  // 无参数
  → { ok: true, input_method: "en" | "zh", hwnd: <前台窗口 hwnd>, window_title: <前台窗口标题> }
  // GetWindowThreadProcessId(GetForegroundWindow) + GetKeyboardLayout → 高位字 LCID 判断中/英
  // 毫秒级零 OCR（Win32 确定性）；前台窗口无 → { ok: true, input_method: null }
```

## 成功标准

- [ ] cu_observe 只读通道工作：大脑直接查 screen-tools 感知类工具（同步返回，不经 cu_act→注入）
- [ ] 感知类 6 工具大脑可见（perceive/region/title/list/size/input_method）——与 cu_act 同源引擎
- [ ] 操作类工具经 cu_observe 不可达（白名单拒绝）——大脑只决策不下手
- [ ] cu_input_method 返回输入法状态（en/zh + 前台窗口）——毫秒级零 OCR
- [ ] brain-link.test.ts / screen-tools 单测全绿；npm run check --strict / npm test / npm run verify 全绿
- [ ] 无新依赖、无 screen-mcp import（module-boundaries 通过）

## 待办/开放问题

- （2026-08-15）cu_observe 工具形态：单工具 + tool 参数分流（复用 plan 55 cu_schema 模式）——design 阶段定
- （2026-08-15）输入法检测的具体实现：koffi 加 GetWindowThreadProcessId/GetKeyboardLayout——design 阶段确认 LCID 判定

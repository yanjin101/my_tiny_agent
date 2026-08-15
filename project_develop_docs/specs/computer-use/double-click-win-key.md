# Spec: double-click-win-key — 双击原语 + Win 键注入修复

> 创建日期: 2026-08-15 08:52
> 场景: VS Code 启动能力缺口（plan 61 postmortem 遗留）——大脑 8+ 方式启动 VS Code 全受阻：keybd_event Win 键系统层面无效（Win 打开开始菜单 / Win+R 运行对话框都失效）+ screen_click 无双击（文件关联/双击文件图标打开不可行）。补工具能力：双击原语 + Win 键 SendInput 扫描码路径。

## 业务场景

大脑（被管会话）驱动小脑启动未运行应用（如 VS Code）需要两条确定性路径：
1. **双击文件/图标**（文件关联打开）：资源管理器里双击目标文件 → 系统按文件关联打开应用。当前 screen_click 只有单击（move + 一次 down/up），无双击 → 文件关联路径不可行
2. **Win+R 运行对话框 / Win 开始菜单**：当前 `win` 作为修饰键走 keybd_event（无扫描码）→ 系统快捷键（Win/Win+R）不识别（大脑实证 keybd_event Win 键系统层面无效）

## 功能范围

### 什么要做

1. **screen_click 双击原语**：加可选 `double: true` 参数 → 鼠标事件序列 = move + left down/up + 间隔（~80ms）+ left down/up（双击语义，文件关联/启动应用用）——**并打通消费层透传**（dispatch.ts + screen-bridge.ts adaptArgs 保留 double——审查 🔴#2：参数在分发层被硬编码丢弃）
2. **Win 键修复**：`keyPress` 的修饰键（含 win/VK_LWIN）全部改走 **SendInput + KEYEVENTF_SCANCODE** 路径（与 plan 57 纯修饰键 sendModifierChord 同机制）——带扫描码的修饰键才被 Windows 识别为系统快捷键（Win / Win+R / Ctrl+Shift 切输入法统一覆盖）
3. **修复 INPUT 缓冲布局（审查 🔴#1，前置）**：`Buffer.alloc(28)` + wVk@4/wScan@6 是 x86 布局——x64 下 `sizeof(INPUT)=40`、union 从 offset 8 开始（wVk@8/wScan@10/dwFlags@12）；cbSize=28 导致 `ERROR_INVALID_PARAMETER` 静默失败（SendInput 返回 0 不检查）。**当前全部 SendInput 路径（keyPress 修饰键/typeUnicodeChar）在 x64 上都是死路**——需按真实 ABI 修（koffi.sizeof 或 process.arch 分支 + 构造 helper 统一）
4. **schema 同步**：screen-mcp types.ts（screen_click 加 double）+ screen-tools types.ts（SCREEN_TOOL_REQUIRED_ARGS 镜像可选 double）——白名单校验/描述透传一致

> **坑 102 归因修正（审查证据）**：plan 57 实机"Ctrl+Shift 切换失败（zh→zh）"归因为"Windows 模拟输入对系统快捷键限制"——实机数据表明**真正原因是 SendInput 从一开始在 x64 上失败**（cbSize=28 → ERROR_INVALID_PARAMETER）。修复缓冲后需重估坑 102 结论是否仍成立。

### 什么不做（Out of Scope）

- **不做 hover 原语**（鼠标悬停读 tooltip）——本次只补双击 + Win 键；hover 依赖 OCR 读 tooltip，独立议题（候选 plan 63）
- **不改工具面枚举**（EXPOSED_TOOL_NAMES 15 不变，screen_click 参数扩展非新工具）
- **不改 brain-link / e2e-mcp / cu_* 工具集**（参数透传自动生效）
- **不做 VS Code 固定任务栏**（环境侧，用户可选做非必做）

## 约束

- **零新依赖**（koffi/SendInput 已用）
- **不破坏现有行为**：`double` 缺省 = 单击（现状不变）；修饰键路径改造后 Ctrl+Shift 切输入法必须仍有效（plan 57 回归）
- **单一事实源**：screen-mcp types.ts 是工具 schema 权威；screen-tools 镜像只同步必填字段（double 可选不入 required）
- **坑 102 教训**：SendInput 模拟输入对系统级快捷键可能部分无效（实机限制）——验收以"事件序列正确 + 单测绿"为准，实机效果记录不阻塞

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 问题定性 | **工具能力缺口**（无双击 + Win 键注入无效）——非大脑能力/非环境必然 | 用户："补工具能力（Recommended）——给 screen_click 加双击语义 + 修复 keybd_event Win 键注入" | §业务场景 + §功能范围 |
| 双击实现 | **screen_click 加可选 `double: true`**（move + 两次 down/up + ~80ms 间隔） | 不新增工具（少工具面原则）；参数扩展自动透传（cu_act args 原样传） | §功能范围 1 + §接口定义 |
| Win 键修复 | **修饰键全部走 SendInput 扫描码**（与 plan 57 sendModifierChord 同机制，统一修饰键路径） | 带扫描码的修饰键才被 Windows 识别为系统快捷键（plan 57 实机验证 Ctrl+Shift 切输入法需扫描码）；keybd_event 纯 VK 无扫描码对系统快捷键无效（大脑实证 Win 键） | §功能范围 2 + §接口定义 |
| 回归基准 | **不破坏 plan 57**（Ctrl+Shift 切输入法仍有效） | 同一路径改造，回归必测 | §约束 + 测试接缝 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 接口定义

### screen_click（screen-mcp types.ts）

```typescript
{
  name: "screen_click",
  description: "在屏幕坐标 (x, y) 处单击左键（用于点击 tab/文件树条目）；double:true 双击（启动应用/打开文件夹——文件关联）。坐标来自 screen_perceive 返回的 targets（取元素中心 x+w/2, y+h/2）。",
  inputSchema: {
    type: "object",
    properties: {
      x: { type: "number" },
      y: { type: "number" },
      double: { type: "boolean", description: "可选：true = 双击左键（启动应用/文件关联），缺省 = 单击" },
    },
    required: ["x", "y"],
  },
}
```

### ffi.ts

```typescript
/** 鼠标双击（SendInput：move + left down/up ×2，间隔 ~80ms——双击语义，文件关联/启动应用） */
export function mouseDoubleClick(x: number, y: number): void {
  const f = ffi();
  f.setCursorPos(x, y);
  f.mouseEvent(0x0002, 0, 0, 0, 0); // LEFTDOWN
  f.mouseEvent(0x0004, 0, 0, 0, 0); // LEFTUP
  sleepSync(80); // 双击间隔（Windows 双击速度阈值内）
  f.mouseEvent(0x0002, 0, 0, 0, 0);
  f.mouseEvent(0x0004, 0, 0, 0, 0);
}

/** keyPress：修饰键（含 win）统一走 SendInput 扫描码（系统快捷键识别——Win/Win+R/Ctrl+Shift） */
export function keyPress(vkCode: number | null, modifiers: number[] = []): void {
  const f = ffi();
  // 修饰键发送（带扫描码——系统快捷键识别；无主键纯修饰也走此路径）
  sendModifierDown(modifiers); // 全按下（SendInput + KEYEVENTF_SCANCODE）
  if (vkCode !== null) {
    f.keybdEvent(vkCode, 0, 0, 0); // 主键按下
    f.keybdEvent(vkCode, 0, 0x0002, 0); // KEYEVENTF_KEYUP
  }
  sendModifierUp(modifiers); // 全抬起（SendInput + SCANCODE + KEYUP）
}
```

### mcp-server.ts click handler

```typescript
function click(args: Record<string, unknown>): CmdResult {
  const x = Number(args.x ?? 0);
  const y = Number(args.y ?? 0);
  const double = args.double === true;
  if (double) mouseDoubleClick(x, y);
  else mouseClick(x, y);
  return { cmd: double ? "double_click" : "click", ok: true, x, y };
}
```

## 测试接缝（Seam）

- **screen-mcp 单测**：click handler 传 double:true → mouseDoubleClick 调用断言（mock 注入）；缺省 → mouseClick
- **ffi 单测**（如有 mock 机制）：keyPress 修饰键 → SendInput 路径断言（vs keybd_event）；win 键含扫描码
- **screen-tools types 单测**：SCREEN_TOOL_REQUIRED_ARGS screen_click 含可选 double（不入 required）
- **最高接缝 = 端到端回归**：大脑启动 VS Code（双击文件 / Win+R）成功 → 三分屏完整闭环

## 成功标准

- [ ] screen_click `double: true` → 双击（事件序列断言）
- [ ] 修饰键（含 win）keyPress 走 SendInput 扫描码（Win/Win+R 系统识别；Ctrl+Shift 切输入法回归不破）
- [ ] screen-tools 白名单 schema 镜像同步（double 可选）
- [ ] npm run verify 全绿
- [ ] 端到端回归：大脑启动 VS Code 成功（三分屏完整闭环）

## 待办/开放问题

- （2026-08-15）spec 初版——Win 键实机效果待端到端验证（坑 102 教训：SendInput 对系统快捷键可能部分无效）

# hotkey-modifier-only — screen_hotkey 支持纯修饰键（Ctrl+Shift 切输入法）

> 创建日期: 2026-08-15 05:35
> 场景: plan 56 端到端复测（大脑切输入法）实证——`screen_hotkey {keys: "ctrl,shift"}`（Windows 切换输入法默认组合）报 `ERR_SCREEN_MCP_KEY: 无法解析按键`。根因 = hotkey 解析要求主键（main）非 null，纯修饰键（ctrl/shift 无主键）被拒。大脑因此无法用 Ctrl+Shift 切换输入法（坑 98）。修复 = hotkey 支持纯修饰键组合。

## 业务场景

大脑（被管会话）需要切换输入法（中文→英文）时，Windows 默认快捷键是 Ctrl+Shift。当前 `screen_hotkey` 只支持"修饰键 + 主键"（如 ctrl,shift,v），纯修饰键（ctrl,shift）被拒——大脑无法切输入法，只能点击任务栏图标（有鼠标遮挡误判问题，坑 99）。修复后大脑可用 Ctrl+Shift 确定性切换输入法（不依赖鼠标位置）。

## 功能范围

### 什么要做

1. **screen_hotkey 支持纯修饰键**：`{keys: "ctrl,shift"}`（只含修饰键无主键）→ 合法，执行"修饰键按下+抬起"（keyPress 纯修饰路径）
2. **keyPress 支持纯修饰键**：ffi.ts keyPress 增加"无主键只发修饰键"路径（修饰键按下 → 修饰键抬起）
3. **工具描述同步**：screen_hotkey 的 description 注明支持纯修饰键（Ctrl+Shift 切输入法用例）

### 什么不做（Out of Scope）

- **不做 screen_input_switch 专用工具**（WM_INPUTLANGCHANGEREQUEST）——hotkey 放宽即可覆盖 Ctrl+Shift 场景，少加工具
- **不改其他工具**（cu_act/cu_observe 等不动）
- **不做输入法状态写入**（cu_input_method 只读不变）

## 约束

- **确定性工程**：keyPress 用 keybd_event（已有），纯修饰键 = 修饰键按下+抬起（无主键）
- **零新依赖**：无新增
- **兼容**：现有 hotkey（有主键）行为不变——只放宽"main null 但 modifiers 非空"的情况

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 修复方式 | **hotkey 支持纯修饰键**（main null 且 modifiers 非空 → keyPress 纯修饰路径） | 用户拍板"写个 plan 直接做"——坑 98 实证 Ctrl+Shift 被拒；放宽 hotkey 覆盖切输入法场景，少加专用工具 | §功能范围 1 + §Out of Scope |
| 纯修饰语义 | **修饰键按下 → 修饰键抬起**（无主键）——模拟"按一下 Ctrl+Shift" | keybd_event 可发纯修饰键（按下+抬起），Windows 识别为切换输入法组合 | §功能范围 2 |
| 兼容保证 | 现有 hotkey（有主键）行为**不变**——仅放宽 main null 场景 | 防回归：ctrl,shift,v 等既有用法不受影响 | §约束 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **主接缝 = screen-mcp 引擎单测**（hotkey 解析）：`{keys: "ctrl,shift"}` → ok（不再报无法解析）；`{keys: "ctrl,shift,v"}` → ok（主键路径不变）；`{keys: "foo"}`（未知键）→ 仍报无法解析（非法键不放宽）
- **ffi keyPress 纯修饰单测**：mock keybdEvent 调用序列断言（修饰键按下 → 修饰键抬起，无主键）

## 接口定义

### screen_hotkey（放宽后）

```typescript
// 现状：main null → ERR_SCREEN_MCP_KEY（纯修饰键被拒）
// 目标：main null 但 modifiers 非空 → keyPress 纯修饰路径（修饰键按下+抬起）
screen_hotkey {keys: "ctrl,shift"}  // 纯修饰键——OK（切输入法）
screen_hotkey {keys: "ctrl,shift,v"} // 主键路径——不变（预览等）
screen_hotkey {keys: "foo"}          // 未知键——仍报错（非法键不放宽）
```

### ffi.keyPress（增加纯修饰路径）

```typescript
// 现状：keyPress(vkCode, modifiers)——主键必传
// 目标：keyPress(vkCode: number | null, modifiers)——vkCode null 时只发修饰键（按下+抬起）
export function keyPress(vkCode: number | null, modifiers: number[] = []): void {
  for (const m of modifiers) f.keybdEvent(m, 0, 0, 0); // 修饰键按下
  if (vkCode !== null) { f.keybdEvent(vkCode, 0, 0, 0); f.keybdEvent(vkCode, 0, 0x0002, 0); } // 主键按下+抬起（可选）
  for (const m of [...modifiers].reverse()) f.keybdEvent(m, 0, 0x0002, 0); // 修饰键抬起
}
```

## 成功标准

- [ ] `screen_hotkey {keys: "ctrl,shift"}` → ok（不再报无法解析）——切输入法用例可用
- [ ] `screen_hotkey {keys: "ctrl,shift,v"}` → ok（主键路径不变，无回归）
- [ ] `screen_hotkey {keys: "foo"}` → 仍报无法解析（未知键不放宽）
- [ ] keyPress 纯修饰路径：mock keybdEvent 断言修饰键按下+抬起（无主键）
- [ ] screen-mcp 单测全绿；npm run check --strict / npm test / npm run verify 全绿
- [ ] 工具描述注明支持纯修饰键（Ctrl+Shift 切输入法）

## 待办/开放问题

- （2026-08-15）确认 Ctrl+Shift 实际能触发输入法切换（Windows 语言栏默认组合）——实施后实机验证

# Design: double-click-win-key — 双击原语 + Win 键注入修复设计

> 创建日期: 2026-08-15 08:55
> 场景: 落地 spec `double-click-win-key`——给大脑两条确定性启动应用的路径：双击文件（文件关联）+ Win 键系统快捷键。VS Code 启动能力缺口根治。
> 关联 spec: `project_develop_docs/specs/computer-use/double-click-win-key.md`
> 关联 plan: `project_develop_docs/plans/62-double-click-win-key.md`

## 设计目标

1. screen_click 支持双击（启动应用/文件关联）
2. 修饰键（含 win）SendInput 扫描码路径（Win/Win+R 系统识别）
3. 不破坏 plan 57（Ctrl+Shift 切输入法）

## 双击事件时序（mermaid）

```mermaid
sequenceDiagram
    participant Brain as 大脑
    participant Link as brain-link
    participant MCP as screen-tools
    participant Win as Windows
    Brain->>Link: cu_act {tool: screen_click, args: {x, y, double: true}}
    Link->>MCP: tools/call screen_click
    MCP->>Win: SetCursorPos(x,y)
    MCP->>Win: mouse_event LEFTDOWN
    MCP->>Win: mouse_event LEFTUP
    MCP->>Win: sleep 80ms
    MCP->>Win: mouse_event LEFTDOWN
    MCP->>Win: mouse_event LEFTUP
    MCP-->>Link: {cmd: double_click, ok: true, x, y}
    Link-->>Brain: 注入「小脑第 N 步完成」（双击已执行）
    Brain->>Brain: 感知确认（文件打开？窗口出现？）
```

## Win 键修复设计（mermaid）

```mermaid
flowchart TD
    A[keyPress(vkCode, modifiers)] --> B{modifiers 非空?}
    B -->|是| C[sendModifierDown 全按下<br/>SendInput + KEYEVENTF_SCANCODE]
    C --> D{vkCode 非空?}
    D -->|是| E[keybd_event 主键按下/抬起]
    D -->|否| F[纯修饰键——仅按下/抬起]
    E --> G[sendModifierUp 全抬起<br/>SendInput + SCANCODE + KEYUP]
    F --> G
    G --> H[完成——带扫描码修饰键<br/>Windows 识别系统快捷键]
    B -->|否| I[keybd_event 单键按下/抬起]
```

## 关键实现点

### ffi.ts mouseDoubleClick

```typescript
export function mouseDoubleClick(x: number, y: number): void {
  const f = ffi();
  f.setCursorPos(x, y);
  f.mouseEvent(0x0002, 0, 0, 0, 0); // LEFTDOWN
  f.mouseEvent(0x0004, 0, 0, 0, 0); // LEFTUP
  sleepSync(80); // 双击间隔（Windows GetDoubleClickTime 默认 500ms 内）
  f.mouseEvent(0x0002, 0, 0, 0, 0);
  f.mouseEvent(0x0004, 0, 0, 0, 0);
}
```

> sleepSync：ffi.ts 现有 sleep 是 async（Promise）——双击间隔需要同步阻塞（mouseDoubleClick 是同步函数）。方案：`Atomics.wait` 或 busy-wait 80ms（同步短延迟，无依赖）。

### keyPress 修饰键路径重构

现状：纯修饰键（无主键）走 sendModifierChord；修饰键+主键（如 win+r）走 keybd_event（无扫描码 → 系统快捷键无效）。

改造：**所有修饰键统一走 SendInput 扫描码**（按下/抬起），主键仍 keybd_event（主键无需扫描码——系统快捷键由修饰键识别）。

```typescript
export function keyPress(vkCode: number | null, modifiers: number[] = []): void {
  const f = ffi();
  // 修饰键全按下（SendInput + KEYEVENTF_SCANCODE——带扫描码才被 Windows 识别为系统快捷键）
  const scancodes = modifiers.map((vk) => f.mapVirtualKey(vk, 0));
  const input = Buffer.alloc(28);
  input.writeUInt32LE(1, 0); // INPUT_KEYBOARD
  for (const [i, vk] of modifiers.entries()) {
    input.writeUInt16LE(vk, 4);
    input.writeUInt16LE(scancodes[i]! & 0xffff, 6);
    input.writeUInt32LE(0x0008, 12); // KEYEVENTF_SCANCODE
    f.sendInput(1, input, 28);
  }
  // 主键（keybd_event——主键无需扫描码）
  if (vkCode !== null) {
    f.keybdEvent(vkCode, 0, 0, 0);
    f.keybdEvent(vkCode, 0, 0x0002, 0);
  }
  // 修饰键全抬起（+ KEYUP）
  for (const [i, vk] of modifiers.entries()) {
    input.writeUInt16LE(vk, 4);
    input.writeUInt16LE(scancodes[i]! & 0xffff, 6);
    input.writeUInt32LE(0x0008 | 0x0002, 12);
    f.sendInput(1, input, 28);
  }
}
```

> sendModifierChord（纯修饰键专用）可保留或合并——合并后 keyPress 统一路径，纯修饰（vkCode null + modifiers 非空）自然覆盖（无主键段）。设计：**统一进 keyPress，sendModifierChord 移除或保留为内部函数**（决定：合并，删除 sendModifierChord——keyPress 已覆盖纯修饰场景）。

### types.ts screen_click

schema 加 `double: { type: "boolean", description: "可选：true = 双击左键（启动应用/文件关联），缺省 = 单击" }`（required 不变 x/y）。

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

### screen-tools types.ts 镜像

SCREEN_TOOL_REQUIRED_ARGS screen_click：`{ x: "number", y: "number" }` 不变（double 可选不入 required）——但描述透传已由运行时 tools/list 完成，无需镜像 double（可选参数不入表）。

## 风险与对策

- **sleepSync 无依赖实现**：Atomics.wait（sharedArrayBuffer 需 flag）或 busy-wait。最简单：`const end = Date.now() + 80; while (Date.now() < end);`（80ms busy-wait 可接受——点击间隔极小）
- **Win 键实机可能仍无效**（坑 102：SendInput 对系统快捷键可能部分无效）：对策 = 验收以事件序列 + 单测为准；实机记录不阻塞；备选路径 = 双击文件（文件关联）作为主启动方式
- **修饰键改造回归**：Ctrl+Shift 切输入法必须仍有效（plan 57）——单测断言 sendInput 路径 + 实机回归
- **描述透传**：double 参数描述在引擎（screen-mcp types.ts），cu_act/cu_schema 经 tools/list 运行时透传零改动

## 实施落点

- `src/screen-mcp/src/win32/ffi.ts`：mouseDoubleClick + keyPress 修饰键重构（+ sleepSync）
- `src/screen-mcp/src/mcp-server.ts`：click handler 加 double
- `src/screen-mcp/src/types.ts`：screen_click schema 加 double
- `src/screen-tools/types.ts`：SCREEN_TOOL_REQUIRED_ARGS 确认（double 可选不入 required，无需改或注释确认）
- 测试：screen-mcp 相关测试（double click + win 键路径）

## Red lines

1. 不新增工具（screen_click 参数扩展）；不改工具面枚举 / cu_* / brain-link / e2e-mcp
2. 零新依赖；module-boundaries 通过
3. 不破坏 plan 57（Ctrl+Shift 切输入法回归）
4. schema 单一事实源 screen-mcp types.ts；消费层零静态镜像新增

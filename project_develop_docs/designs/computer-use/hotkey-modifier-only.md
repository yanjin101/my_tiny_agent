# Design: hotkey-modifier-only — screen_hotkey 支持纯修饰键

> 创建日期: 2026-08-15 05:40
> 场景: spec `project_develop_docs/specs/computer-use/hotkey-modifier-only.md` 的终态设计——大脑用 Ctrl+Shift 切输入法被拒（hotkey 要求主键）。本设计定义终态：**screen_hotkey 支持纯修饰键（main null 但 modifiers 非空 → keyPress 纯修饰路径）**。
> 关联 spec: `project_develop_docs/specs/computer-use/hotkey-modifier-only.md`

## 目标终态

`screen_hotkey {keys: "ctrl,shift"}`（纯修饰键）→ 合法执行（修饰键按下+抬起），大脑可用 Ctrl+Shift 切换输入法（不依赖鼠标位置，规避坑 99 鼠标遮挡）。现有有主键用法（ctrl,shift,v 等）行为不变。

## 架构

```mermaid
flowchart LR
    B[大脑 cu_act] -->|screen_hotkey {keys: ctrl,shift}| M[mcp-server hotkey]
    M -->|解析：仅修饰键无主键| K[keyPress main=null<br/>modifiers=[CTRL,SHIFT]]
    K -->|keybd_event 修饰按下+抬起| W[user32.dll]
    W -->|Windows 识别 Ctrl+Shift| I[输入法切换]
```

**关键**：hotkey 解析从"main 必填"放宽为"main 或 modifiers 至少一个"——纯修饰键（main null + modifiers 非空）走 keyPress 纯修饰路径；未知键（既非修饰键也非主键）仍报错。

## 类型定义（先类型后实现）

### ffi.keyPress（签名放宽）

```typescript
/** 键盘按键（keybd_event：按下+抬起；vkCode null = 纯修饰键——修饰按下+抬起，无主键） */
export function keyPress(vkCode: number | null, modifiers: number[] = []): void {
  const f = ffi();
  for (const m of modifiers) f.keybdEvent(m, 0, 0, 0); // 修饰键按下
  if (vkCode !== null) {
    f.keybdEvent(vkCode, 0, 0, 0); // 主键按下
    f.keybdEvent(vkCode, 0, 0x0002, 0); // KEYEVENTF_KEYUP
  }
  for (const m of [...modifiers].reverse()) f.keybdEvent(m, 0, 0x0002, 0); // 修饰键抬起
}
```

### mcp-server.ts hotkey（放宽解析）

```typescript
function hotkey(args: Record<string, unknown>): CmdResult {
  // ... 解析 keys → modifiers[] + main（现状不变）
  // 放宽：main null 但 modifiers 非空（纯修饰键如 ctrl,shift）→ 合法（切输入法）
  if (main === null && modifiers.length === 0) {
    return { cmd: "hotkey", ok: false, error: "ERR_SCREEN_MCP_KEY: 无法解析按键" };
  }
  keyPress(main, modifiers); // main null → keyPress 纯修饰路径
  return { cmd: "hotkey", ok: true, keys: String(args.keys) };
}
```

## 边界与依赖

- **依赖方向**：mcp-server hotkey → ffi.keyPress（已有）——零新依赖
- **兼容**：有主键 hotkey（main 非 null）行为不变；纯修饰键是新增路径
- **确定性**：keybd_event 已有，纯修饰 = 修饰按下+抬起（无主键）

## 实施边界（plan 落地范围）

| 文件 | 改动 |
|------|------|
| `src/screen-mcp/src/win32/ffi.ts` | keyPress 签名放宽（vkCode: number \| null）+ 纯修饰路径（null 时跳过主键） |
| `src/screen-mcp/src/mcp-server.ts` | hotkey 放宽（main null + modifiers 非空 → keyPress 纯修饰）；unknown 键仍报错 |
| `src/screen-mcp/src/types.ts` | screen_hotkey description 注明支持纯修饰键（Ctrl+Shift 切输入法） |
| `src/screen-mcp/src/win32/ffi.test.ts`（或新测试） | keyPress 纯修饰 mock 断言（修饰按下+抬起，无主键） |
| `src/screen-mcp/src/mcp-server.test.ts`（或引擎测试） | hotkey 纯修饰 ok + 主键不变 + 未知键报错 |

> 不改：cu_act/cu_observe/cu_input_method、screen-tools 白名单、EXPOSED_TOOL_NAMES、其他工具。

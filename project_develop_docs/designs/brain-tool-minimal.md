# 大脑工具面极简重构 设计（兼容 dsh 极简模式）

> 创建日期: 2026-08-15 15:30
> 场景: 大脑（被管 agent）执行 e2e 任务过慢（每步 LLM 推理 30-100s）+ 嵌套 JSON 增加模型解析负担。复用 dsh 极简模式（bash + str_replace_editor 双工具）重构大脑工具面——输入输出形状向模型训练面收敛（deepseek-v4-flash 对 harness 工具过拟合，用户拍板大计划）。
> 关联 spec: `project_develop_docs/specs/modules/brain-tool-minimal.md`（7 决策已确认）
> 关联 research: `project_develop_docs/research/2026-08-15-1320-dsh-minimal-dual-tool.md`（dsh 双工具编码调研）

## 目标终态

大脑工具面收敛为 **4 工具**（cu_act / cu_observe / cu_memory / cu_status），对齐 SWE-bench 调用形状：

- **输入**：每个工具 `{command, ...扁平参数}`——`command` 是第一个 key 标识操作（对齐 Bash `{command:"npm test"}` / StrReplaceEditor `{command:"str_replace", path, old_str, new_str}`），其余参数**平铺无嵌套**（无 `args` 包裹层）
- **输出**：纯文本 body + 行尾状态——成功零开销（不附加标记）、失败行尾 `[error: 描述]`（**数据非 isError**）、截断/超时归一化标记
- **工具描述**：bash 原语风格（环境事实 + 用法指引，陈述句，**不含"失败会怎样"元描述**）——定稿后逐字固定（prompt 一致性）
- **command 分发器（映射层）**：brain-link / brain-save-mcp 内部把"简短 command + 扁平参数"重组为 screen-tools 引擎工具调用——**引擎（screen-tools/screen-mcp）零改动**
- **去 step**：小脑无状态，动作计数移除；stalled 检测基于注入摘要 noProgress
- **cu_status.status 承担任务状态**：`phase: 环境准备|执行|复盘` + 环境就绪标志 + last_action + stalled——phase 由**确定性工程**惰性验证维护（非大脑自报）

## 架构

```mermaid
graph TD
    B[大脑<br/>kimi acp 会话] -->|tools/list + tools/call| BL[brain-link<br/>http 8125 长驻]
    B -->|tools/list + tools/call| BS[brain-save-mcp<br/>stdio 随会话 spawn]
    BL -->|cu_act/cu_observe 分发| ST[screen-tools 消费层<br/>8123 http JSON-RPC]
    BS -->|cu_memory 写| GM[goal_memory<br/>.mypi/goal_memory]
    BL -->|phase 状态文件| SS[brain-session.json<br/>sessionId+phase+ready]
    ST --> SM[screen-mcp 引擎<br/>GDI/Win32/OCR/YOLO]
    SM --> WIN[Windows 桌面]
```

**工具面分布**：

| 工具 | 所属 server | 分工 | command |
|------|-------------|------|---------|
| cu_act | brain-link | 动作（大脑的手） | click/type/hotkey/act/back/scroll/layout/clear |
| cu_observe | brain-link | 观察（大脑的眼睛） | perceive/region/title/list/size/input_method/icons |
| cu_status | brain-link | 状态/回溯 | status/trace |
| cu_memory | brain-save-mcp | 记忆（读写） | recall/save_workflow/save_pitfall/save_audit |

- **brain-link（8125 http 长驻）**：cu_act + cu_observe + cu_status——控制/观察/状态全在进程内共享 ctx（lastAction/hook/stalled/phase）
- **brain-save-mcp（stdio 随大脑会话 spawn）**：cu_memory——记忆读写独立进程，命令内写死路径零逃逸（plan 40 职责域分离保持）
- 旧 11 工具（cu_get_events/cu_trace/cu_schema/cu_input_method/cu_save_workflow/cu_save_pitfall/cu_save_audit/cu_recall）**一次性删除**，无新旧双轨（迁移策略 C）

## 类型定义（先于实现）

```ts
// types.ts 新增（对齐 SWE-bench 扁平 JSON 形状）

/** 统一调用形状：command 标识操作 + 扁平参数（无嵌套 args 包裹层） */
export interface CuCommandArgs {
  command: string;
  [k: string]: unknown;
}

/** cu_act command → 引擎工具映射（brain-link 内部，command 分发器） */
export const ACT_COMMAND_MAP: Readonly<Record<string, { tool: string; remap?: (args: Record<string, unknown>) => Record<string, unknown> }>> = {
  click:  { tool: "screen_click" },                    // {x, y, double?}
  type:   { tool: "screen_type" },                     // {hwnd, text, enter?, humanize?}
  hotkey: { tool: "screen_hotkey" },                   // {hwnd, keys}
  act:    { tool: "screen_act" },                      // {hwnd}（激活前台）
  back:   { tool: "screen_back" },                     // {hwnd}
  scroll: { tool: "screen_scroll_page" },              // {x, y, hwnd, direction?}
  layout: { tool: "screen_layout_windows" },           // {left_hwnd, mid_hwnd?, right_hwnd, norm_left?, norm_mid?}
  clear:  { tool: "screen_clear_obstacles" },          // {target_hwnd, target_keyword}
};

/** cu_observe command → 引擎工具映射（感知白名单——与 OBSERVE_TOOL_NAMES 同源） */
export const OBSERVE_COMMAND_MAP: Readonly<Record<string, { tool: string }>> = {
  perceive:     { tool: "screen_perceive" },           // {target_hwnd?, roi?}
  region:       { tool: "screen_perceive_region" },    // {x, y, width, height}
  title:        { tool: "screen_window_title" },       // {hwnd}
  list:         { tool: "screen_windows_list" },       // {}
  size:         { tool: "screen_screen_size" },        // {}
  input_method: { tool: "screen_input_method" },       // {}
  icons:        { tool: "screen_icons" },              // {x?, y?, width?, height?}
};

/** cu_status 任务状态（phase 确定性维护，非大脑自报） */
export type TaskPhase = "环境准备" | "执行" | "复盘";

export interface CuStatusResult {
  ok: boolean;
  phase: TaskPhase;
  /** 环境就绪标志（phase=执行 时 true；三分屏 win API 验证通过） */
  ready: boolean;
  last_action: { tool: string; ok: boolean; error?: string; at: string } | null;
  stalled: boolean;
}

/** cu_status.trace 参数（原 cu_trace 语义，command= trace） */
export interface CuTraceArgs {
  after?: number;
  limit?: number;
  type?: "tool_call" | "agent_message" | "state_update" | "all";
}

/** 返回纯文本化约定（决策 1）：
 *  成功零开销（body 直接返回，无附加标记）；
 *  失败/超时 → 行尾 `[error: 描述]`（数据非 isError，MCP 层不置 error 位）；
 *  截断 → 尾部 `<clipped>` + 引导。 */
```

## 工具描述全文（bash 原语风格，自包含——定稿后逐字固定，实施时按此填）

**cu_act（brain-link）**：

```
执行屏幕动作。命令 = 简短动作名，参数扁平平铺（无嵌套）。
命令：
- click {x, y} —— 左键点击；x/y 是绝对像素（非归一化），取 screen_perceive targets 中心（x+w/2, y+h/2）（double: true = 双击）
- type {hwnd, text} —— 向窗口输入文本（enter: true = 输入后回车）；输入前查 input_method——zh 态下先 shift 切英文再输入（中文输入法拦截逐字符 SendInput → 吞字符/不上屏，pit84 实测）；输入后感知确认上屏
- hotkey {hwnd, keys} —— 发送组合快捷键（如 "ctrl,p"，逗号分隔小写）；keys 必须含主键（纯修饰键组合如 "ctrl,shift" 不支持）
- act {hwnd} —— 激活窗口至前台
- back {hwnd} —— 窗口后退
- scroll {x, y, hwnd} —— 滚动（direction: "up"|"down"）；x/y 是绝对像素（同 click）
- layout {left_hwnd, mid_hwnd, right_hwnd, norm_left, norm_mid} —— 窗口平铺：三列 = 传 mid_hwnd（左|中|右，norm_left/norm_mid 为 0-1 归一化宽度占比，右列 = 剩余）；不传 mid_hwnd = 二列近似（左|右）
- clear {target_hwnd, target_keyword} —— 移开遮挡窗口
操作前先观察确认目标窗口（cu_observe）。坐标用绝对像素（如 click x=100 y=200）。状态跨调用持久。避免产生大量输出。
```

**cu_observe（brain-link）**：

```
只读观察（不产生动作）。命令 = 简短感知名，参数扁平平铺。
命令：
- list —— 枚举窗口（布局/几何判定首选：win API 精确，谁在哪/多大/重叠）
- title {hwnd} —— 窗口标题
- size —— 屏幕尺寸（归一化→绝对像素换算基准）
- perceive {target_hwnd?} —— 全屏 OCR 文本感知；特殊字符/短行可能读不出（OCR 盲区，返回空）——需交叉验证
- region {x, y, width, height} —— 区域 OCR；x/y/width/height 是屏幕绝对坐标；返回 targets 是 region 相对坐标（屏幕绝对 = region 起点 + target）
- icons {x?, y?, width?, height?} —— YOLO 图标/图形定位
- input_method —— 输入法状态（en/zh；输入文本前必查）
操作类命令（click/type/hotkey/act/scroll/layout）不在此工具——经 cu_act 执行。布局/几何判断用 list（确定性 win API），勿用视觉通道猜布局。
```

**cu_status（brain-link）**：

```
查询任务状态。命令 = status | trace。
- status —— 返回 {phase: 环境准备|执行|复盘, ready, last_action, stalled}；phase=环境准备 时先搭三分屏，就位后自动转执行
- trace {after?, limit?, type?} —— 回溯小脑历史事件（游标增量 + 类型过滤 tool_call/agent_message/state_update）
```

**cu_memory（brain-save-mcp）**：

```
读写任务记忆。命令 = recall | save_workflow | save_pitfall | save_audit。
- recall {goalKey?, keywords?} —— 读自己的坑记录/工作流（keywords 子串筛选；决策前按需召回）
- save_workflow {goalKey, content} —— 保存 workflow 修订（版本递增）
- save_pitfall {goalKey, content} —— 保存坑记录（追加）
- save_audit {goalKey, content} —— 保存复盘审计（postmortem）
目标路径命令内固定，不传 path。
```

**brain-session.json 扩展**（phase 状态文件——e2e-mcp spawn 写，brain-link 读 + 惰性推进）：

```json
{ "sessionId": "139998f3-...", "at": "2026-08-15T...", "phase": "环境准备", "ready": false }
```

- e2e_spawn 写 `{sessionId, at, phase: "环境准备", ready: false}`（默认初始态）
- brain-link `cu_status.status` 调用时惰性验证：phase=环境准备 → `screen_windows_list`（win API 毫秒级）检查三分屏（终端 x0/w640、观测 640/w640、操作面 1280/w1280，标题匹配）→ 就位则写 `phase: "执行", ready: true`；phase=执行 后零开销直接返回
- 执行 → 复盘：大脑输出结论 JSON（errHits）→ e2e_result 检测（现有机制，不动）

## 边界与依赖

| 模块职责 | 不属于本模块的 |
|---------|---------------|
| cu_act/cu_observe command 分发（简短名 → 引擎工具） | screen-tools/screen-mcp 引擎**零改动**（引擎不认识 command，只认 screen_* 全名） |
| 返回纯文本化组装（brain-link.ts dispatch* + brain-save-mcp.ts handleSave/handleRecall 返回层） | 程序面（e2e-mcp/CLI/观测页）保留 JSON——双层分离，只改工具返回，不动引擎 |
| cu_status 任务状态 phase 维护（惰性确定性验证） | phase 不进大脑自报（自报漂移坑）；大脑每轮查 cu_status 获得任务阶段 |
| cu_memory 记忆读写（命令内写死路径零逃逸） | 不暴露 path 参数；不引 RAG（recall 子串筛选） |
| 注入模板/测试/文档/观测页同步更新 | 旧工具名不得残留（一次性替换） |

## 关键流程

**大脑决策循环（一步一停，替代旧 7 工具面）**：

```mermaid
sequenceDiagram
    participant B as 大脑
    participant BL as brain-link
    participant ST as screen-tools
    participant SS as brain-session.json
    B->>BL: cu_status {command:"status"}
    BL->>SS: 读 phase（惰性验证：phase=环境准备 → 三分屏检查）
    SS-->>BL: phase=执行 ready=true
    BL-->>B: "ok phase=执行 ready=true stalled=false"
    B->>BL: cu_observe {command:"list"}
    BL->>ST: screen_windows_list
    ST-->>BL: 窗口数组（JSON 内部）
    BL-->>B: 纯文本窗口列表
    B->>BL: cu_act {command:"click", x:100, y:200}
    BL->>ST: screen_click {x:100, y:200}
    ST-->>BL: 执行结果
    BL-->>B: "click ok x=100 y=200"
    B-->>B: 判断输出 → 结束本轮（等注入唤醒）
    BL->>B: hook 注入"小脑执行完成 请决策下一步"
    B->>BL: cu_act {command:"type", hwnd:123, text:"..."}
```

**command 分发器（映射层）内部**：

```mermaid
graph LR
    B[B] -->|cu_act {command: click, x, y}| D[dispatchSingleAction]
    D -->|ACT_COMMAND_MAP[command]| M{tool 映射命中?}
    M -->|是| V[参数重组<br/>扁平 args → screen-tools args]
    V --> S[screen-tools tools/call<br/>screen_click {x, y}]
    M -->|否| E[纯文本 error<br/>未知 command]
```

**cu_status phase 惰性推进**：

```mermaid
stateDiagram-v2
    [*] --> 环境准备: e2e_spawn 初始
    环境准备 --> 执行: cu_status 调用时 screen_windows_list 验证三分屏就位（win API 确定性，非 OCR）
    执行 --> 复盘: 大脑输出结论 JSON（errHits）→ e2e_result 检测
    复盘 --> [*]: e2e_intervene finish / 会话终止
```

## 设计原则

- **工具即分工强制**（dsh 映射）：动作归 cu_act、观察归 cu_observe、记忆归 cu_memory、状态归 cu_status——互补性由契约保证（cu_observe 只读白名单，操作类不可达），不由模型自觉
- **防盲改靠工具自约束**（str_replace 精神）：cu_act 操作目标须来自 cu_observe 结果（契约强制"先观察再操作"）；输入文本前确认输入法为英文（描述原语，不挂策略门）
- **prompt 一致性**：工具描述定稿后**逐字固定**（KV cache 前缀稳定），换模型/换环境不重写
- **工具描述自包含**（每个 command 的参数都在描述里，扁平一行一个——模型读描述即可正确调用，不依赖训练见过、不靠失败反馈试错、不需要独立 schema 查询工具）：cu_act/cu_observe 共 15 个 command，每个 command 一行参数说明 ≈ 20 行描述，体积可控（远小于旧 cu_act 把 16 个 screen 全名 + 嵌套 schema 全量内联）——screen_* 是自定义工具非模型训练面，不能赌"常用参数训练见过"
- **"扁平 JSON 比嵌套更熟"为推断**（research 已标注）：实施后可 A/B 实测验证（同任务扁平 vs 嵌套比耗时/成功率）
- **程序面双层分离**：引擎（screen_*）与程序面（e2e/CLI/观测页）保留 JSON；只工具返回面纯文本化——最小改动面
- **坑 → 描述预防分流（逆向工程，2026-08-15）**：大脑沉淀的 pitfalls/workflow 中，**工具通用语义类坑直接并入工具描述**（click/scroll 绝对像素、region 返回相对坐标、hotkey 需主键、zh 不阻塞 type、layout 三列传 mid_hwnd、OCR 盲区）——描述写清参数语义 = 模型第一次就用对，不靠失败反馈试错；**应用域知识类坑（VS Code 助记键/对话框流程）进注入模板**（screen 工具非 VS Code 专用，污染描述）；已由机制解决的（stalled/phase）不进描述。实证：坑记录"layout 只有 2col"实为描述缺失——引擎支持 3col（mid_hwnd），大脑因描述没写而用 2col 近似。

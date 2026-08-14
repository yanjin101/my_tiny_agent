# Design: brain-tool-schema-description — cu_act 工具语义注入

> 创建日期: 2026-08-15 14:30
> 场景: spec `project_develop_docs/specs/computer-use/brain-tool-schema-description.md` 的终态设计——大脑决策时 cu_act 的 tool 参数只有枚举名，看不到引擎 schema 参数语义 → 猜参数 → 反复感知烧 token。本设计定义终态：**cu_act 工具描述 = screen-tools tools/list 运行时拉取的完整 schema（惰性缓存），大脑 tools/list 直接可见**。
> 关联 spec: `project_develop_docs/specs/computer-use/brain-tool-schema-description.md`
> 关联 README: `src/openhands-tools/README.md` + `src/screen-tools/README.md`（本设计落点）

## 目标终态

大脑经 brain-link MCP 的 tools/list 看到的 `cu_act` 工具描述中，`tool` 参数携带**全部 13 个 screen_* 工具的完整语义**（名称 + 一句话语义 + 参数 + 坐标基准/坑提示）——数据来自 screen-tools（8123）tools/list 运行时拉取（引擎 SCREEN_TOOLS 是单一事实源），惰性缓存，拉取失败降级纯枚举名。大脑决策"用哪个工具 + 传什么参数"不再靠猜。

## 架构

```mermaid
flowchart LR
    B[大脑会话<br/>kimi acp] -->|tools/list 可见 cu_act 描述| L[brain-link 8125]
    L -->|首次调用惰性拉取<br/>initialize + tools/list| T[screen-tools 8123]
    T -->|运行时过滤白名单 13 工具<br/>（bridge.listTools → EXPOSED_TOOL_NAMES）| E[引擎 SCREEN_TOOLS<br/>src/screen-mcp/src/types.ts]
    L -->|缓存 ScreenToolSchema[]<br/>模块级惰性| C[(schema 缓存)]
    C -->|拼装 cu_act tool 描述| L
    B -->|cu_act {tool, args}| L
    L -->|参数校验 getScreenToolSchema| L
    L -->|tools/call 确定性执行| T
```

**关键链路**：大脑 tools/list（拿 cu_act 描述含全量工具语义）→ 决策 tool+args → cu_act → brain-link 校验（getScreenToolSchema）→ 直调 screen-tools 执行（Step 15）。描述与校验同源（都来自 screen-tools schema），无第二份副本。

## 数据流（cu_act 描述生成，时序）

```mermaid
sequenceDiagram
    participant B as 大脑（kimi acp 会话）
    participant L as brain-link 8125
    participant T as screen-tools 8123

    B->>L: MCP initialize + tools/list（会话启动）
    L->>L: cu_act 描述需要 schema → 查缓存
    alt 缓存未命中（首次）
        L->>T: JSON-RPC initialize + tools/list
        T-->>L: { tools: ScreenToolSchema[13] }（白名单过滤后，含完整 description）
        L->>L: 模块级缓存 schema[]（后续复用）
        L-->>B: tools/list 响应：cu_act.tool.description = 内联 13 工具语义
    else 缓存命中
        L-->>B: tools/list 响应：同缓存拼装描述
    else 拉取失败（screen-tools 不可达）
        L->>L: 降级纯枚举名 + stderr 日志（功能不阻断）
        L-->>B: tools/list 响应：cu_act.tool = enum（现状）
    end
```

## 类型定义（先类型后实现——types.ts 落点）

### screen-tools/types.ts：getScreenToolSchema 补全

```typescript
// 现状：只镜像必填字段名+类型，description 为模板文案
export function getScreenToolSchema(name: string): ScreenToolSchema | null {
  // 只返回 required 字段投影，description 恒为 "screen 工具（{name}）——必填字段镜像"
}

// 目标：返回完整 schema（含完整 description + 各参数 description）——
//   数据源仍是引擎 SCREEN_TOOLS（运行时拉取），本函数改为从运行时缓存投影：
export function getScreenToolSchema(name: string): ScreenToolSchema | null {
  // 从运行时拉取的完整 schema 表（模块级缓存，listTools 时填充）按 name 查
  // 未缓存 → 回退到必填字段镜像（当前行为，保证校验不依赖拉取成功）
}
```

### openhands-tools/brain-link.ts：schema 拉取 + 描述拼装

```typescript
// 新增：工具 schema 缓存（模块级惰性——首次 tools/list 时拉取，失败 null 降级）
let screenToolSchemas: ScreenToolSchema[] | null = null;

/** 拉取 screen-tools tools/list（复用 callScreenToolHttp 的 http JSON-RPC client——
 *   initialize → tools/list，返回白名单 13 工具完整 schema；失败 → null + stderr） */
async function fetchScreenToolSchemas(): Promise<ScreenToolSchema[] | null> { ... }

/** 拼装 cu_act 的 tool 参数描述（内联 13 工具语义；失败 → 纯枚举名） */
function buildCuActToolDescription(schemas: ScreenToolSchema[] | null): string { ... }
```

### cu_act inputSchema（终态）

```typescript
tool: {
  type: "string",
  // description = buildCuActToolDescription(缓存 schema)：
  //   每工具一行 "name：description"（含参数/坐标基准/坑），失败降级为
  //   "白名单 screen_* 工具（screen-tools 不可达，描述缺失）"
  description: "...",
}
```

## 边界与依赖

- **依赖方向**：brain-link → screen-tools（http JSON-RPC，已有 callScreenToolHttp）；screen-tools → 引擎（运行时 spawn + listTools，已有）——**无新 import**（module-boundaries 红线：不 import src/screen-mcp/）
- **缓存生命周期**：模块级（App 进程）——schema 运行时固定（引擎工具面启动即定），无需刷新；失败后下次 tools/list 重试拉取（不永久降级）
- **幂等**：多次 tools/list 拉取结果一致（引擎无动态工具）；缓存命中避免重复拉取
- **零新依赖**：复用 callScreenToolHttp（httpPostJson + parseJsonRpc）——加一个 tools/list 调用
- **描述体积**：13 工具 × 引擎 description（100-300 字符/工具）≈ 2-4KB 中文——作为 cu_act 单参数 description 注入大脑上下文，远小于大脑反复感知烧的 token（e2e-mst740nu 实证 29 步中多次重复感知）

## 实施边界（plan 落地范围）

| 文件 | 改动 |
|------|------|
| `src/openhands-tools/brain-link.ts` | 新增 fetchScreenToolSchemas + buildCuActToolDescription + 模块级缓存；cu_act inputSchema.tool 描述接入 |
| `src/openhands-tools/brain-link.test.ts` | mock screenTools（含 listTools）→ 描述断言 + 失败降级断言 |
| `src/screen-tools/types.ts` | getScreenToolSchema 补全 description 投影（运行时缓存优先） |
| `src/screen-tools/types.test.ts`（或现有测试） | getScreenToolSchema 完整 schema 断言 |
| `src/openhands-tools/README.md` | cu_act 工具描述节更新（含 schema 来源说明） |
| `src/screen-tools/README.md` | getScreenToolSchema 语义更新 |

> 不改：EXPOSED_TOOL_NAMES（13 不变）、cu_act 参数校验逻辑（必填字段仍强制）、screen-tools 8123 服务、引擎 SCREEN_TOOLS、e2e-mcp/brain-save/cu_status/cu_get_events/cu_trace。

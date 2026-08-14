# Design: brain-tool-schema-description — cu_act 工具语义注入

> 创建日期: 2026-08-15 14:30
> 场景: spec `project_develop_docs/specs/computer-use/brain-tool-schema-description.md` 的终态设计——大脑决策时 cu_act 的 tool 参数只有枚举名，看不到引擎 schema 参数语义 → 猜参数 → 反复感知烧 token。本设计定义终态：**cu_act 工具描述 = screen-tools tools/list 运行时拉取的完整 schema（惰性缓存），大脑 tools/list 直接可见**。
> 关联 spec: `project_develop_docs/specs/computer-use/brain-tool-schema-description.md`
> 关联 README: `src/openhands-tools/README.md` + `src/screen-tools/README.md`（本设计落点）

## 目标终态

大脑经 brain-link MCP 的工具面看到**渐进式两层工具描述**（plan 55 v2，用户拍板替代全量内联）：
- **索引层**（cu_act.tool 描述）：13 个 screen_* 工具名 + 首句一句话语义（≈500 字符）
- **详情层**（cu_schema {tool}）：单工具完整 schema（参数名/必填/坐标基准/坑提示）——大脑决定用哪个工具后按需查，避免猜参数（类似 CLI `subcommand --help`）

数据来自 screen-tools（8123）tools/list 运行时拉取（引擎 SCREEN_TOOLS 是单一事实源），惰性缓存，拉取失败降级。大脑决策"用哪个工具 + 传什么参数"：cu_act 索引看到工具 → cu_schema 查详情 → cu_act 下发，不再靠猜/报错试错。

## 架构

```mermaid
flowchart LR
    B[大脑会话<br/>kimi acp] -->|tools/list 可见 cu_act 索引<br/>+ cu_schema 工具| L[brain-link 8125]
    B -->|cu_schema {tool} 查详情| L
    L -->|首次调用惰性拉取<br/>initialize + tools/list| T[screen-tools 8123]
    T -->|运行时过滤白名单 13 工具<br/>（bridge.listTools → EXPOSED_TOOL_NAMES）| E[引擎 SCREEN_TOOLS<br/>src/screen-mcp/src/types.ts]
    L -->|缓存 ScreenToolSchema[]<br/>实例级惰性| C[(schema 缓存)]
    C -->|拼装 cu_act 索引<br/>+ cu_schema 详情| L
    B -->|cu_act {tool, args}| L
    L -->|参数校验 getScreenToolSchema| L
    L -->|tools/call 确定性执行| T
```

**关键链路**：大脑 tools/list（cu_act 索引：知道有哪些工具）→ 决策用 screen_click → cu_schema {screen_click}（拿完整参数/坐标/坑）→ cu_act {screen_click, {x,y}} → brain-link 校验 → 直调 screen-tools 执行。描述与校验同源（都来自 screen-tools schema），无第二份副本。

## 数据流（schema 拉取 + 渐进式查询，时序）

```mermaid
sequenceDiagram
    participant B as 大脑（kimi acp 会话）
    participant L as brain-link 8125
    participant T as screen-tools 8123

    B->>L: MCP initialize + tools/list（会话启动）
    L->>L: 查缓存 → 首次拉取
    L->>T: JSON-RPC initialize + tools/list
    T-->>L: { tools: ScreenToolSchema[13] }（白名单过滤后，含完整 description）
    L->>L: 实例级缓存 schema[]（后续复用）
    L-->>B: tools/list：cu_act.tool.description = 索引层（工具名+首句）<br/>+ cu_schema 工具可用
    B->>L: cu_schema {tool: "screen_click"}（决定用哪个工具后查详情）
    L->>L: 从缓存取该工具 schema → 拼详情（参数/必填/坐标/坑）
    L-->>B: { ok, tool, schema: "screen_click：…\n参数：x（必填）…" }
    B->>L: cu_act {tool: "screen_click", args: {x, y}}（用正确参数下发）
    L->>T: tools/call（确定性执行）
```

**降级**：拉取失败 → cu_act 索引降级纯枚举名 + cu_schema 返回 {ok:false, available:[13 工具名]}（工具存在性可知，详情不可用）——不阻断 cu_act。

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

### openhands-tools/brain-link.ts：schema 拉取 + 索引/详情拼装

```typescript
// 新增：工具 schema 缓存（实例级惰性——首次 tools/list 或 cu_schema 时拉取，失败 null 降级）
private screenToolSchemas: ScreenToolSchema[] | null | undefined;
private screenToolSchemasInflight: Promise<ScreenToolSchema[] | null> | null;

/** 拉取 screen-tools tools/list（复用 callScreenToolHttp 的 http JSON-RPC client——
 *   initialize → tools/list，返回白名单 13 工具完整 schema；失败 → null + stderr） */
async function fetchScreenToolSchemas(): Promise<ScreenToolSchema[] | null> { ... }

/** 拼装 cu_act 的 tool 参数描述 = 索引层（工具名 + 首句语义；失败 → 纯枚举名） */
function buildCuActToolDescription(schemas: ScreenToolSchema[] | null): string { ... }

/** 拼装单工具完整 schema 详情（cu_schema 返回——参数名/必填/坐标/坑提示全量） */
function buildToolSchemaDetail(schema: ScreenToolSchema): string { ... }
```

### cu_act inputSchema（索引层，终态）

```typescript
tool: {
  type: "string",
  // description = buildCuActToolDescription(缓存 schema)：索引层 ≈500 字符
  //   每工具一行 "name：首句语义"；失败降级为纯枚举名
  description: "...",
}
```

### cu_schema（详情层，终态）

```typescript
cu_schema {tool: "screen_click"}
  → { ok: true, tool, schema: buildToolSchemaDetail(schema) }
  // 降级（拉取失败）：{ ok: false, tool, available: [...EXPOSED_TOOL_NAMES] }
  // 未知工具：抛 ERR_OPENHANDS_TOOLS_CU_SCHEMA（合法枚举提示）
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
| `src/openhands-tools/brain-link.ts` | 新增 fetchScreenToolSchemas + buildCuActToolDescription（索引层）+ buildToolSchemaDetail + buildCuSchemaResult（详情层）+ 实例级缓存；cu_act inputSchema.tool 描述接入索引；新增 cu_schema 工具（call 分发 + buildToolsList） |
| `src/openhands-tools/brain-link.test.ts` | mock screenTools（含 listTools）→ 索引描述断言 + cu_schema 详情断言 + 失败降级断言（索引/详情双降级） |
| `src/screen-tools/types.ts` | getScreenToolSchema 补全 description 投影（运行时缓存优先） |
| `src/screen-tools/types.test.ts`（或现有测试） | getScreenToolSchema 完整 schema 断言 |
| `src/openhands-tools/README.md` | cu_act 工具描述节更新（索引层 + cu_schema 详情层说明） |
| `src/screen-tools/README.md` | getScreenToolSchema 语义更新 |

> 不改：EXPOSED_TOOL_NAMES（13 不变）、cu_act 参数校验逻辑（必填字段仍强制）、screen-tools 8123 服务、引擎 SCREEN_TOOLS、e2e-mcp/brain-save/cu_status/cu_get_events/cu_trace。

# brain-tool-schema-description — 大脑工具面 schema 描述注入（cu_act 工具语义透传）

> 创建日期: 2026-08-15 14:20
> 场景: e2e-mst740nu 复测踩坑（pitfalls 实证：`screen_click {x:0.84,y:0.036}` 按任务书「归一化坐标」传参实际是绝对像素点到 (0,0)、`screen_perceive_region` 返回 targets 是 region 相对坐标需 + 起点、`screen_hotkey ctrl,p` 焦点敏感不可靠）——大脑决策时 cu_act 的 `tool` 参数**只有枚举名**，看不到引擎 schema 里的参数语义/坐标基准/坑 → 大脑靠任务书提示猜 → 传错参 → 反复感知确认 → 烧 token。根因 = **工具描述不清晰**（引擎 `SCREEN_TOOLS` 已含完整 description，但未透传到大脑可见的 cu_act 工具面）。

## 业务场景

大脑（被管会话）经 brain-link `cu_act {tool, args}` 驱动小脑执行原子 screen_* 动作（Step 15 确定性执行）。大脑决策"用哪个工具 + 传什么参数"的依据应是**引擎工具 schema**（参数语义/坐标基准/坑提示）——但当前 cu_act 的 `tool` 参数枚举只有工具名，schema 细节只存在于引擎 `SCREEN_TOOLS`（src/screen-mcp/src/types.ts），大脑不可见 → 大脑只能凭任务书/经验猜，猜错即浪费多步 + 反复感知（e2e-mst740nu 实证：坐标语义坑浪费 2+ 步、Quick Open 链路 3 次确认失败）。

## 功能范围

### 什么要做

1. **cu_act 的 `tool` 参数描述 = 渐进式索引层**（plan 55 v2）：工具名 + 首句一句话语义（≈500 字符）——大脑 tools/list 直接看到工具清单，知道有哪些工具可用
2. **新增 `cu_schema {tool}` 工具 = 渐进式详情层**：返回指定工具**完整 schema**（参数名/必填/坐标基准/坑提示）——大脑决定用哪个工具后按需查详情，避免猜参数（类似 CLI `subcommand --help`）
3. **数据源 = 运行时从 screen-tools（8123）`tools/list` 拉取**：对齐「消费层不维护第二份 SCREEN_TOOLS」红线（screen-tools/agent.md:33 禁 import 引擎；screen-bridge.ts:163 运行时拉取 = 唯一事实源）——brain-link 首次 tools/list 时实时拉 screen-tools 工具面，拼装索引/详情后缓存（惰性加载，无启动时序依赖）
4. **`src/screen-tools/types.ts` `getScreenToolSchema` 补全 description 透传**：当前只镜像必填字段名+类型（无 description）——补全为完整 schema（含各参数 description），brain-link 校验与描述拼装共用
5. **失败降级**：screen-tools 不可达 → 索引层返回纯枚举名、cu_schema 返回工具名合法但详情不可用（降级）——不阻断 cu_act 功能（描述是增强，非必需）

### 什么不做（Out of Scope）

- **不禁大脑内置工具（Read/Grep/Glob）**：kimi ACP `session/new` 无 tools 白名单参数（官方文档确认），agent 文件 disallowedTools 对 ACP 会话不生效（plan 35 已验证）——物理禁不可行，属「认知边界」文档级软约束，另议
- **不做感知小脑化**（OCR 错别字纠偏/感知质量提升）：screen-mcp 引擎侧优化，独立议题（pit91 承接清单）
- **不新增查询工具**（如 cu_tools）：工具描述直接内联 tools/list，不引入"大脑主动查 schema"的新工具面（少工具面原则）
- **不改小脑工具面**（EXPOSED_TOOL_NAMES 13 个不变）
- **不改 e2e-mcp / brain-save / cu_status / cu_get_events / cu_trace**（仅 cu_act 描述增强）

## 约束

- **模块边界红线**：openhands-tools / screen-tools 均不得 import `src/screen-mcp/`（module-boundaries check 强制）——schema 数据只能经运行时 JSON-RPC（tools/list）获取
- **单一事实源**：引擎 `SCREEN_TOOLS`（src/screen-mcp/src/types.ts）是工具 schema 唯一权威；消费层不静态镜像副本
- **零新依赖**：brain-link 已内置 http JSON-RPC client（callScreenToolHttp，Step 15）——复用同端点拉 tools/list，不新增依赖
- **错误码**：拉取失败不抛（降级），日志 `[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS]` 前缀沿用

## 核心决策（必填，防决策走偏）

| 决策 | 内容 | 理由（用户原话 / 决策过程） | 落点 |
|------|------|--------------------------|------|
| 问题定性 | **工具描述不清晰**（非工具面限制/非感知质量） | 用户："我刚刚踩坑的到底是什么问题 不是大脑工具面描述不清晰的问题吗"——e2e-mst740nu pitfalls 实证：坐标语义/返回基准/hotkey 坑全在引擎 schema 写着但大脑看不到 | §业务场景 + §功能范围 |
| 注入方式 | **渐进式两层（plan 55 v2，2026-08-15 用户拍板）**：① cu_act tool 参数 = **索引层**（工具名 + 首句一句话语义，≈500 字符）；② 新增 **cu_schema {tool}** 工具 = **详情层**（单工具完整 schema：参数名/必填/坐标基准/坑提示，按需查询）——**不塞全量 4.4KB description 进 cu_act**（全量内联 = 每次工具面加载 13 工具描述常驻上下文，大脑用 1 个工具也要看全部） | 用户："cu_act的描述注入是不是太大了 是不是要细化工具描述 渐进式加载 对每个细化工具的schema都要描述清楚 渐进式加载就是不要把所有工具schema信息塞到cu_act里面 思想类似cli的 subcommand -help"——`git --help`（索引）→ `git commit --help`（详情）心智；大脑决定用哪个工具后 cu_schema 查详情再 cu_act 下发 | §接口定义 |
| 数据源 | **运行时从 screen-tools（8123）tools/list 拉取 + 惰性缓存**（首次 tools/list 时拉，失败降级纯枚举名） | 对齐「消费层不维护第二份 SCREEN_TOOLS」红线（screen-bridge.ts:163 运行时拉取 = 唯一事实源）；不静态镜像 = 引擎改 schema 自动生效，零漂移 | §功能范围 2 + §约束 |
| 降级语义 | **screen-tools 不可达 → 纯枚举名（现状）+ stderr 日志，不阻断 cu_act** | 描述是决策增强非必需；确定性工程 fail-open（降级可用）而非 fail-closed（阻断执行）——拉取失败不应让大脑失去唯一执行通道 | §功能范围 4 |
| 校验共用 | **`getScreenToolSchema` 补全 description**（当前只镜像必填字段名+类型）——校验 + 描述拼装共用同一函数 | 单一事实源延伸：brain-link 参数校验（缺必填拒绝）与描述生成（大脑可见语义）同源，不维护两份 schema 投影 | §功能范围 3 |

> 铁律：后续任何改动不得与已登记决策冲突——改动需先经讨论推翻决策本身，不能悄悄改。

## 测试接缝（Seam）

- **主接缝 = brain-link.test.ts**（现有 mock screenTools 调用器）：注入 mock `screenTools.listTools()` → cu_act 工具描述含引擎 schema 语义断言（screen_click 含"绝对像素"、perceive_region 含"region 相对坐标"）；拉取失败 → 降级纯枚举名断言
- **screen-tools types 单测**：`getScreenToolSchema` 返回完整 schema（含参数 description）断言
- 最高接缝 = 端到端复测（e2e_spawn computer_use goal → 大脑 cu_act 决策不再猜坐标语义——回归 e2e-mst740nu 场景）

## 接口定义

### cu_act（渐进式索引层——plan 55 v2）

```typescript
// 目标：tool 描述 = 索引层（工具名 + 首句语义，≈500 字符）——不塞全量 4.4KB
tool: {
  type: "string",
  description: [
    "小脑执行的 screen_* 工具（白名单——直接调 screen-tools 执行）。",
    "工具索引（渐进式：详细参数/坐标/坑提示用 cu_schema {tool} 按需查询——类似 CLI subcommand --help）：",
    "- screen_perceive：感知当前前台窗口，返回消化后的摘要……",
    "- screen_click：在屏幕坐标 (x, y) 处单击左键……",
    // ... 每工具一行（从 screen-tools tools/list description 提取首句）
  ].join("\n"),
  // 参数仍按 getScreenToolSchema 校验必填字段（描述与校验同源）
}
```

### cu_schema（渐进式详情层——plan 55 v2 新增）

```typescript
// 大脑决定用哪个工具后，cu_schema {tool} 查该工具完整 schema（参数名/必填/坐标基准/坑提示）
cu_schema {tool: "screen_click"}
  → { ok: true, tool, schema: "工具 screen_click：...\n参数：\n  - x（必填）：屏幕绝对像素 x\n  - y（必填）：屏幕绝对像素 y" }
  // 降级：screen-tools 不可达 → { ok: false, tool, available: [...13 工具名] }
```

### getScreenToolSchema（screen-tools/types.ts 改造）

```typescript
// 现状：只镜像必填字段名+类型，description 恒为模板文案
// 目标：返回完整 schema（name + 完整 description + 各参数 description + required）——
//   从引擎 SCREEN_TOOLS 运行时拉取后投影（或静态镜像完整表，取舍在 design）
```

### tools/list 拉取（brain-link 新增）

```typescript
// 复用 callScreenToolHttp（Step 15 已有 http JSON-RPC client）：
//   initialize → tools/list → { tools: ScreenToolSchema[] }
// 惰性：首次 cu_act 描述/cu_schema 查询时拉取 → 实例级缓存；失败 → null（降级）+ stderr 日志
```

## 成功标准

- [x] cu_act 的 tool 参数 description = 索引层（工具名 + 首句语义，≈500 字符——不塞全量 4.4KB）
- [x] `cu_schema {tool}` 返回单工具完整 schema（参数名/必填/坐标基准/坑提示）——渐进式详情层
- [x] 数据源 = screen-tools tools/list 运行时拉取（mock 断言：描述内容来自 mock listTools 返回，非静态写死）
- [x] screen-tools 不可达 → 索引降级纯枚举名 + cu_schema 降级（工具名合法但详情不可用）——功能不阻断
- [x] `getScreenToolSchema` 返回完整 schema（含参数 description）——校验 + 描述同源
- [x] brain-link.test.ts / screen-tools 单测全绿；npm run check --strict / npm test / npm run verify 全绿
- [x] 无新依赖、无 screen-mcp import（module-boundaries 通过）
- [ ] 端到端复测（可选，回归 e2e-mst740nu 坐标语义场景）：大脑 cu_schema 查详情后 cu_act 不再猜参数

## 待办/开放问题

- （2026-08-15 v2）渐进式两层已落地：索引层 ≈500 字符（cu_act）+ 详情层（cu_schema 按需查）——全量内联 4.4KB 已弃（用户拍板渐进式，替代全量内联）
- （2026-08-15）端到端复测待跑：验证大脑实际决策流程 = cu_schema 查详情 → cu_act 正确参数（不再"先试/看报错"试错）

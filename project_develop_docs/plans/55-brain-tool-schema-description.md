# Plan: 55-brain-tool-schema-description — cu_act 工具语义注入（大脑工具面 schema 描述）

> 创建日期: 2026-08-15 14:40
> 场景: e2e-mst740nu 复测踩坑——大脑 cu_act 时 tool 参数只有枚举名，看不到引擎 schema 参数语义/坐标基准/坑 → 猜参数 → 反复感知烧 token（pitfalls 实证：screen_click 归一化/绝对像素混淆、perceive_region 返回坐标基准、hotkey 焦点敏感）。修复 = cu_act 工具描述注入引擎完整 schema（screen-tools tools/list 运行时拉取，惰性缓存，失败降级）。
> 状态：已完成（2026-08-15 收尾——实施 + 审查（2🔴2🟡 修复）+ postmortem + verify 全绿；**v2 渐进式修订 2026-08-15 追加**——cu_act 全量内联 4.4KB → 渐进式两层（索引 + cu_schema 详情），用户拍板）
> 关联 spec: `project_develop_docs/specs/computer-use/brain-tool-schema-description.md`
> 关联 design: `project_develop_docs/designs/computer-use/brain-tool-schema-description.md`
> Blocked by: 无——可立即开工（53/54 已完成，本 plan 独立于文档腐化修复批次）

## 变更范围

- **新增/修改文件**：
  - `src/openhands-tools/brain-link.ts`——cu_act inputSchema.tool 描述接入引擎 schema（新增 fetchScreenToolSchemas + buildCuActToolDescription + 模块级惰性缓存）
  - `src/openhands-tools/brain-link.test.ts`——mock screenTools listTools → 描述断言 + 失败降级断言
  - `src/screen-tools/types.ts`——getScreenToolSchema 补全 description 投影（运行时缓存优先）
  - `src/screen-tools/types.test.ts`（或现有测试文件）——getScreenToolSchema 完整 schema 断言
  - `src/openhands-tools/README.md` + `src/screen-tools/README.md`——工具描述节同步
- **不改动**：EXPOSED_TOOL_NAMES（13 不变）、cu_act 参数校验逻辑（必填字段仍强制）、screen-tools 8123 服务、引擎 SCREEN_TOOLS、e2e-mcp/brain-save/cu_status/cu_get_events/cu_trace、.md 文档（spec/design/plan 由主 agent 维护）

## 验收标准（必填，可验证）

- [x] cu_act 的 tool 参数 description 含引擎完整工具语义（brain-link.test.ts 断言：mock listTools 返回 screen_click 含"绝对像素"、perceive_region 含"region 相对坐标"等）
- [x] 数据源 = screen-tools tools/list 运行时拉取（mock 断言描述内容来自 listTools 返回，非静态写死）
- [x] screen-tools 不可达 → 降级纯枚举名（功能不阻断）+ stderr 日志
- [x] `getScreenToolSchema` 返回完整 schema（含参数 description）——校验 + 描述同源（🔴-1 修复：brain-link 拉取成功喂 cacheScreenToolSchemas）
- [x] npm run check --strict / npm test / npm run verify 全绿（check --strict EXIT=0 + npm test EXIT=0）
- [x] 无新依赖、无 screen-mcp import（module-boundaries 通过）

## v2 渐进式修订（2026-08-15，用户拍板——替代 v1 全量内联）

**背景**：v1 全量内联 13 工具 description（实测 4.4KB）塞进 cu_act.tool 描述——每次工具面加载 13 工具描述常驻上下文，大脑用 1 个工具也要看全部。用户拍板渐进式加载（思想类似 CLI `subcommand --help`）。

**变更**：
- cu_act.tool 描述 = **索引层**（工具名 + 首句一句话语义，≈500 字符）——不塞全量
- 新增 **cu_schema {tool}** = **详情层**（单工具完整 schema：参数名/必填/坐标基准/坑提示，按需查询）
- 大脑流程：cu_act 索引看工具 → cu_schema 查详情 → cu_act 下发（不再猜参数/报错试错）

**文件改动**（v2 增量）：
- `src/openhands-tools/brain-link.ts`：buildCuActToolDescription 改索引层（firstSentence 首句提取）+ 新增 buildToolSchemaDetail/buildCuSchemaResult + CU_SCHEMA_TOOL + call 分发加 cu_schema + buildToolsList 加 cu_schema
- `src/openhands-tools/brain-link.test.ts`：索引断言更新 + 新增 3 用例（cu_schema 详情/未知工具/降级）+ 工具面 4→5 断言更新
- spec/design/plan：决策「注入方式」改渐进式两层

**验证**：brain-link 29 用例全绿（原 26 + 新增 3）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策表/成功标准——http 惰性 provider 决策落地后 spec 决策 3 成立，无文档腐化）
- [x] 对抗式审查已执行（审查报告落盘 `audits/2026-08-15-brain-tool-schema-review.md`——2🔴2🟡 已修 + 结论回填）
- [x] postmortem 已落盘 audits/（`audits/2026-08-15-brain-tool-schema-postmortem.md` + 坑 `devlogs/2026-08-15-pit94-95-plan55-review-two-reds.md`——先审查后复盘成对）
- [x] 文档三件套一致 / 模块 README 同步（openhands-tools README cu_act 节 + screen-tools README getScreenToolSchema 节 + agent.md plan 55 注记）/ AGENTS.md 结构树+移植节奏同步（本 plan 不新增模块，无结构树改动）

## 前置条件

- [x] spec 已确认（2026-08-15 用户拍板方向 + 实例文件登记）
- [x] design 已确认（2026-08-15 check --strict EXIT=0）

## 分步执行

### Step 1: screen-tools types — getScreenToolSchema 补全 description
- 文件：`src/screen-tools/types.ts` + 测试
- 改动：getScreenToolSchema 从"必填字段镜像"改为"完整 schema 投影"——数据源 = 运行时拉取的引擎 schema（模块级缓存，ScreenMcpBridge.listTools 时填充）；未缓存回退当前必填字段镜像（校验不依赖拉取成功）。**注意模块边界：screen-tools 不 import src/screen-mcp/（红线）——schema 经运行时 JSON-RPC 获取，本函数只消费缓存投影**
- 验证：单测断言 getScreenToolSchema("screen_click") 返回 description 含"绝对像素"/参数描述
- 回滚：git revert

### Step 2: brain-link — fetchScreenToolSchemas + buildCuActToolDescription
- 文件：`src/openhands-tools/brain-link.ts`
- 改动：① 新增 `fetchScreenToolSchemas()`——复用 callScreenToolHttp（httpPostJson + parseJsonRpc）调 screen-tools `initialize` + `tools/list`，返回白名单 13 工具完整 schema（含 description）；失败 → null + stderr 日志（`[ERR_OPENHANDS_TOOLS_SCREEN_TOOLS]` 前缀沿用）；② 新增 `buildCuActToolDescription(schemas)`——拼装"每工具一行：name：description"内联文本，schemas null → 降级纯枚举名表述；③ cu_act inputSchema.tool 的 description 接入；④ 模块级惰性缓存（首次 tools/list 时拉取，失败下次重试）
- 验证：brain-link.test.ts mock screenTools 调用器（listTools 注入）→ tools/list 响应断言 cu_act.tool.description 含引擎语义；listTools 失败 → 降级断言
- 回滚：git revert

### Step 3: 测试补全（brain-link.test.ts + screen-tools 测试）
- 文件：`src/openhands-tools/brain-link.test.ts` + `src/screen-tools/` 测试
- 改动：① brain-link.test.ts 新增 mock listTools 用例（成功/失败两分支，描述断言 + 降级断言）；② screen-tools 测试补 getScreenToolSchema 完整 schema 断言
- 验证：`npm test` 相关用例全绿
- 回滚：git revert

### Step 4: README 同步 + 验证
- 文件：`src/openhands-tools/README.md`（cu_act 工具描述节——schema 来源说明）+ `src/screen-tools/README.md`（getScreenToolSchema 语义）
- 改动：README 工具描述节同步终态（cu_act tool 描述 = 运行时拉取引擎 schema，惰性缓存，失败降级）
- 验证：`npm run check -- --strict` + `npm test` + `npm run verify` 全绿
- 回滚：git revert

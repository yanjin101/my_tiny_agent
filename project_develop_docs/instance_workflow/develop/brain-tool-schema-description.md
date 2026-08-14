# 任务实例：大脑工具面 schema 描述注入（cu_act 工具语义透传）

> 创建日期: 2026-08-15 14:10
> 场景: e2e-mst740nu 复测踩坑（pitfalls：screen_click 绝对像素 vs 归一化、perceive_region 返回坐标基准、hotkey 焦点敏感）——大脑决策时 cu_act 的 tool 参数只有枚举名，看不到引擎 schema 里的参数语义/坐标基准/坑 → 大脑靠任务书/猜 → 反复感知烧 token。根因 = **工具描述不清晰**（引擎 `SCREEN_TOOLS` 有完整 description，但未注入大脑可见的 cu_act 描述）。

## 当前阶段

- **全部完成**：Spec ✅ → Design ✅ → Plan ✅（55 已完成）→ Implement ✅（coder 委托）→ 审查 ✅（2🔴2🟡 修复）→ Verify ✅（npm run verify EXIT=0 + check --strict EXIT=0）
- 验收达成：cu_act 工具描述注入引擎完整 schema（tools/list 运行时拉取 + 惰性缓存 + 失败降级 + 校验同源）——大脑决策不再猜参数（回归 e2e-mst740nu 坐标语义场景的修复基础）

## 本任务判据/验收要点

1. **cu_act 的 tool 参数描述注入引擎完整 schema**——大脑在 tools/list 直接看到每个 screen_* 工具的参数语义/坐标基准/坑提示（screen_click 绝对像素、perceive_region 返回 region 相对坐标、hotkey 焦点敏感等）
2. **数据源 = 运行时从 screen-tools（8123）`tools/list` 拉取**（对齐「消费层不维护第二份 SCREEN_TOOLS」红线——screen-bridge.ts:163 运行时拉取 = 唯一事实源；不静态镜像）
3. **tool 参数从纯 enum 改为 string + 内联全量工具描述**（每个：名称 + 语义 + 参数 + 坑提示）
4. **`src/screen-tools/types.ts` getScreenToolSchema 补全 description 透传**（当前只镜像必填字段名+类型，无 description——brain-link 校验 + 描述共用）
5. **check --strict / npm test / npm run verify 全绿**

## 关键决策/上下文（防压缩丢失）

- 大脑工具面现状（brain-link.ts:214）：cu_act inputSchema 的 tool 是 `enum: [...EXPOSED_TOOL_NAMES]`——**只有名字，无描述**
- 引擎 schema 单一事实源：`src/screen-mcp/src/types.ts` `SCREEN_TOOLS`（14 个含内部原语；13 暴露）——**已含完整 description**（坐标基准/防跳帧/OCR 概率性/blank_region 语义）
- 模块边界红线：`screen-tools/agent.md:33` **禁 import 引擎（src/screen-mcp/）**——只经 ScreenMcpBridge spawn + JSON-RPC；`screen-bridge.ts:163` 运行时 `listTools()` 拉取引擎工具面
- 大脑当前可见工具面：brain-link（cu_act/cu_status/cu_get_events/cu_trace）+ brain-save（cu_save_* 3）+ **kimi 内置全量（Read/Grep 等——ACP 协议层无法物理禁用，非本任务范围）**
- 用户拍板方向（2026-08-15）：踩坑核心 = 工具描述不清晰；方案 = 引擎 schema 注入 cu_act 描述；"以现在代码事实修改文档，文档腐化问题解决"（已完成：根 README/模块 README/spec 更新 + 沙箱 design 归档，check 11→9 warning）

## 待确认项

- 工具描述内联到 cu_act 单个参数 description（tools/list 单条可见）——若描述超长导致上下文过大，评估拆分方案（后续 plan 阶段确认）

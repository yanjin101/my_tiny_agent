# Stage 2 — Design（Spec + Design 写作：结论、契约、终态）

> 本阶段回答：怎么把讨论消化成 spec/design 文档？——spec 是结论（WHAT & WHY），design 是终态（无噪音），都过 check。
> **推进（workflow 强制）**：本阶段干完跑 `workflow run --file develop --step design --instance <实例文件路径>`——self 门禁判据（cmd: npm run check -- --strict），不绿不前进。本文件是知识细则（怎么写），推进走 workflow。

## 文档顶部必须有（doc-completeness check 强制）

```markdown
> 创建日期: 2026-07-31 14:30
> 场景: 为什么做这个
```
创建日期格式严格 `YYYY-MM-DD HH:MM`（24 小时制，精确到分钟；不可考用 `00:00`）。

## Spec — 结论，不是讨论

- **Do**：把讨论消化成确定性结论再写；写功能范围（什么要做 / 什么不做）；核心决策必须登记（决策内容 + 用户原话/决策过程理由 + 落点）；画测试接缝（在哪测）；大块工作输出决策地图（决策过程）；一个 spec 只回答一个主题；跨主题引用而非复制
- **Don't**：不 interview 用户（直接综合已知讨论）；不写具体文件路径（会很快过时，写模块/接口）；不贴讨论流水账、实时状态（"待拍板/暂存此处"）——**但"为什么排除 A 选 B"的决策 reasoning 必须写**，那是给 AI 的上下文
- 细则：`specs/README.md`（状态铁律 / 核心决策登记 / 什么不做 / 测试接缝 / 决策过程 / 单一主题 / 结论性文档 / 引用而非复制）

## Design — 目标终态，无噪音

- **Do**：描述系统最终形态（目标终态）；必须含 mermaid 图（架构图 + 流程/时序图）；类型先行（先写 types.ts）；写边界与依赖
- **Don't**：不写过程标记（`已定案`/`待定`/`MVP 先做 X`）、实施顺序（Phase/步骤——属于 plan）、演进说明（roadmap）、背景讨论（属于 research/devlog）
- 细则：`designs/README.md`（终态优先 / 流程图硬性要求 / 内容归属表）

## Plan — 可执行的分步（ticket 机制）

- **Do**：顶部有状态 + 关联 spec/design 路径 + **Blocked by**（依赖的 plan）；变更范围（含明确"不改动"）；**验收标准**（可验证 checkbox）；每步有文件/改动/验证/回滚
- **Don't**：前置条件（spec/design 未确认）不满足就开写；步骤里写无法验证的模糊动作
- **Plan 推进（认领/frontier/blocking，仿 mattpocock ticket）**：开工前先认领（frontier 第一个 → 状态改"进行中"）；一次只认领一个；解阻判定 = Blocked by 全已完成
- 细则：`plans/README.md`（模板 / 归档约定 / Plan 推进）

## 模块 README — 领域设计/端点/接线必写

> **背景（坑 86）**：只改 plan 不写 README → 集成测试反复小修小补（coder 读 README 改不对）。**模块 README 是 coder/集成测试的领域知识源**——领域设计、暴露端点、模块间接线必须写在 README，让读 README 就能改对。

- **Do（模块 README 必含三节，参考 kimi-code agent-core-dev 三规范映射）**：
  1. **领域设计（placement tree）**：`domain: 名（owning scope）` + `serves（谁用我 + 接入方式 MCP/CLI/WS）` + `exposes（接口/端点按 scope）` + `depends（依赖谁 + calling style）`——只列真实接口，不为对称补空
  2. **暴露端点白名单**：工具面/API = 白名单——列出全部可调端点（工具名/端口/参数），未知 → 拒绝；**裸能力必须 wrap**（如大脑文件写不暴露 path 参数 → cu_save_* 命令内固定路径）
  3. **模块间接线（谁连谁）**：文字/ascii 图描述跨模块调用链——集成测试前必读，避免"不知道谁连谁"反复试错
- **Scope 归属表**（状态身份 keyed by + 生命周期）继续保留（既有规范）
- **触发时机**：新增/修改模块功能（工具/端点/接线变化）→ 同步 README 对应节；改完代码后 README 不留过时描述（硬规则）
- 细则：参考 `src/openhands-tools/README.md`（placement tree + 端点白名单 + 接线实例）+ `src/openhands-client/README.md`

## Red lines (this stage)

1. spec 必须含用户拍板引用（决策内容 + 原话/理由 + 落点）；一个 spec 只回答一个主题
2. design 必须含 mermaid 图；只写目标终态，无过程标记/实施顺序
3. 写完文档**立即** `npm run check -- --strict`（不是写完代码）
4. 模块 README 必含三节（placement tree / 端点白名单 / 模块间接线）；改代码后不留过时描述
5. 三件套对照代码写——写接口定义/验收标准时先 grep 实际签名（types.ts）再写文档，不凭记忆

# Review: e2e-supervision v2 + 工具修复 + 方案反复横跳清理（2026-08-08）

> 创建日期: 2026-08-08 21:40
> 场景: 用户指出"经常小修小补就急着端到端测试，设计未定稿就写代码（短期有利、长期架构不利）"——对当前全部未提交改动做架构级 review，重点排查方案反复横跳（brain-home 方案 → SessionStart hook 方案）是否留下矛盾/残留
> 方法: 5 支柱（正确性/安全性/可维护性/性能/测试）+ Spec 对照；范围 = e2e-mcp v2、brain-control 删 brain_*、screen-mcp 工具修复（blank_region/typeText）、commands/transport goal 端点、文档矛盾

## 审查结论汇总

| 支柱 | 结论 |
|------|------|
| 正确性 | ✅ goal 端点薄封装、工具修复逻辑正确（见分项） |
| 安全性 | ✅ 无新漏洞；cu_review 白名单保留；e2e 工具面无越权外露 |
| 可维护性 | ⚠️ 方案反复横跳留 1 处文档残留（SKILL.md，已修）；brain-home 代码残留已回退干净 |
| 性能 | ✅ 无新增瓶颈（typeText 40ms 间隔是故意限速防丢字符，非缺陷） |
| 测试 | ✅ 75 用例全过；新行为（workDir 默认、goal 端点）有测试 |

## 分项发现

### 1. 反复横跳残留（用户批评的核心）

- **背景**：环境准备约束力不足 → 先做 brain-home workDir 方案（design/spec/代码/测试全做完）→ 用户纠正"创建时注入任务开始机制" → 全回退 → 改 SessionStart hook 方案（实证 + 重写 design/spec）
- **残留 1（已修）**：`SKILL.md:153` 仍引用"身份认知在 brain-home/AGENTS.md"——brain-home 已删、方案已改 → 修为 SessionStart hook 机制说明
- **残留 2（已清）**：e2e-mcp.ts/test 的 BRAIN_HOME 常量、workDir 默认、断言 → 全部回退（grep 无残留，测试 75 过）
- **残留 3（无）**：spec/design 已是 hook 方案；brain-home 仅作"排除理由"出现（语义正确）
- **教训**：方案未定稿前不要写代码。用户原话："出发点就错了"——应先对齐"任务开始机制"（hook 原生机制）而非"身份注入"（workDir hack）。后续：**先落 design 确认方案，再实现**

### 2. e2e-mcp v2（观测者 + 裁判抽离）✅

- `e2e_intervene` 收窄为 stop_goal/abort/finish（无 resume/自主介入）——工具面语义即约束，符合 v2 spec
- `e2e_result` 返回 errHits + completed + err_hits_parsed——**err_hits_parsed 区分"解析为空"与"未解析"**，堵住"结论非 JSON → 误判未命中"漏洞 ✓
- 工具面只含 e2e_*（无 cu_*/screen_* 外露），测试断言 ✓

### 3. brain-control 删 brain_*（职责分离）✅

- 删除 brain_spawn/observe/intervene/get_events + brain target + BRAIN_MCP_CONFIG——主 agent 监督入口统一 e2e
- 删除干净：`callBrain` 整体删、`createTarget` 简化，无残留引用
- **架构合理**：brain-control 只保留大脑专属工具面（cerebellum 控制 + review），职责单一

### 4. screen-mcp 工具修复 ✅

- **blank_region 信号**（digest.ts/types.ts/mcp-server.ts）：元素<3 且无文本 = 空白——修复"渲染失败空白但 errHits 空 → 误判渲染正常"的假阴性漏洞 ✓
  - 💭 小改进：错误路径（窗口 rect 失败/非法区域）也置 blank_region:true——语义"获取失败"≠"空白区域"，但都表示"无内容可判定"，可接受
- **typeText 40ms 间隔**（ffi.ts/mcp-server.ts）：逐字符 sleep 防丢字符（工具设计不合理非描述问题）✓
  - 调用链 `screen_type: async (args) => typeTextCmd(args)` → MCP 分发 await，Promise 正确处理 ✓

### 5. commands/transport goal 端点 ✅

- goalStart/goalStop/goalResume/list/result 薄封装官方 API（无重复造轮子），状态机转换（IDLE→RUNNING→PAUSED）校验、孤儿清理、facts/events 记录齐全
- transport 字段映射带类型保护（typeof 判断），注释取证完备
- 💭 小改进：goalStop 只允许 RUNNING→PAUSED（STUCK/PAUSED 状态再 stop 拒绝）——与"用户叫停"语义基本兼容（运行中才需要停），可接受

## Spec 对照（第 6 维度）

对照 `specs/computer-use/e2e-supervision.md` v2：

| 检查项 | 结果 |
|--------|------|
| spec 要求但缺失 | 无——4 工具 v2 语义全部实现 |
| scope creep | 无——未做 Out of Scope（不判停滞、不改造大脑工具面、不实现新裁判逻辑） |
| 实现与决策冲突 | 无——intervene 收窄、errHits 程序判定、观测者定位全部符合决策表 |

## 未决项（待后续）

1. **SessionStart hook 机制未实现**（本轮只完成实证 + design/spec 定稿）——下一步：环境文件 + hook 脚本 + 会话身份过滤
2. 主 agent 会话也会触发 SessionStart hook（用户级 config.toml）——需按会话身份过滤（用户已选），区分机制待设计
3. e2e 端到端重跑未执行（本轮停做，等 hook 机制落地后一起验证）

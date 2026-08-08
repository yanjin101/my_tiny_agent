# Postmortem 2026-08-06 nuphus 弃用清理 + 文档体系重构

> 创建日期: 2026-08-06 03:52
> 场景: 2026-08-06 凌晨批次——① e2e 从 0 闭环验收成功（无状态大脑实证）② nuphus 彻底弃用（S11 后残留清理）③ openhands-shell 代码事实重写 + brain-dashboard 三分文档 ④ 主 agent 判断失误纠正。

## 1. 本轮内容

### 1.1 e2e 从 0 闭环验收成功（无状态大脑机制实证）

- 用户要求"清空坑记录，从 0 开始完成 goal"——大脑子 agent（agent-37）**零先验踩坑知识**（pitfalls 清空，禁读历史坑库）
- 结果：**一次 run 达成**（25 工具调用 ~3 分钟，无介入无重跑无 STUCK）——小脑结论 `errHits 非空`（检测到 mermaid 语法错误）
- 沉淀：坑 1-3（errHits OCR 变体盲区 / shape 枚举误判 / 壳事件解析）+ workflow v4→v5 + 复盘审计
- **关键实证**：引擎 errHits 字段全程空（OCR 变体），小脑靠感知文本行发现报错——"防假阴性靠小脑侧感知质量"契约成立
- 意义：goal_doc 无状态大脑机制（状态按 goal 隔离）首次完整验证

### 1.2 nuphus 彻底弃用（残留清理）

- **事实澄清**：`nuphus.ts` 文件名/类名保留，但内容 2026-08-05 S11 已是 **ScreenMcpBridge**（spawn 自研 screen-mcp：Paddle v6 + Win32 FFI + win OCR 双通道）——运行时早已弃用 nuphus
- 本提交清残留：package.json 依赖（省 29M 平台包）、config.toml `[mcp.servers.nuphus]` → `[mcp.servers.screen-mcp]`、smoke 脚本删、注释提法对齐、AGENTS.md 同步
- 验证：全量 72 通过 + check 18 全绿 + screen-mcp 冒烟

### 1.3 文档体系重构

- openhands-shell.md **代码事实重写**（旧版 2026-08-04 设计稿归档）——锚定 `src/openhands-client/` 19 文件/状态机表/11 命令/transport 映射/serve 通道/tools 层，补 3 mermaid 图
- brain-dashboard 三分（spec 决策 D1-D5 + design 5 图 + plan 4 阶段）
- designs/README 补"流程图要求（硬性）"规范

## 2. Code Review 结论（本轮代码变更 = nuphus 清理）

| 级别 | 项 | 处置 |
|------|-----|------|
| 🔴 阻塞 | 无 | — |
| 🟡 建议 | 保留 `NuphusBridge` 类名/`ERR_NUPHUS_*`/`NUPHUS_BIN` 兼容 | **有意决策**（消费层零改动原则，S11 拍板）——`nuphus.ts` 头注释已说明"ScreenMcpBridge 兼容" |
| 🟡 建议 | `nuphus.ts` 文件名易误导（内容已是 ScreenMcpBridge） | 暂不改名（改名会动消费层导入，违背零改动原则）；已在 design §9 标注"兼容名" |
| 💭 小改进 | config.toml screen-mcp 段是否被主 agent 真实使用 | 待 brain-dashboard/e2e 验证（主 agent 直接调 screen-mcp 场景） |

## 3. 教训（主 agent 判断失误）

**只看文件名断言实现状态**：我多次断言"dispatch 仍走 nuphus 旧 Paddle / D7 未实现"——实际只看了 `nuphus.ts` 文件名和 grep 的 NuphusBridge 字样，**没读文件头注释**（S11 已替换声明）。导致向用户误报"e2e 用了旧 Paddle"，用户纠正后才读文件发现真相。

**预防**：① 断言"某依赖/组件是否在用"前，读**实现文件头**（注释声明）+ 验证运行时证据（grep spawn 调用），不只看名字/引用面 ② 代码事实查询以"文件内容"为准，不以"文件名/符号名"为准（兼容名会误导）——写入 design 文档时同理（我重写 openhands-shell 时也犯了同样错误，已修正）。

## 4. 剩余风险 / 待办

- **brain-dashboard 归属 A/B 待用户评审**（壳加端点 vs mypi 服务管）——评审后实施
- config.toml screen-mcp 段实际效用待验证
- `nuphus.ts` 改名（远期可选，需动消费层导入）

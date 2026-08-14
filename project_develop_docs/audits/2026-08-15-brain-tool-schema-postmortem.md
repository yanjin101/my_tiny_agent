# Postmortem: brain-tool-schema-description（plan 55）

> 创建日期: 2026-08-15 15:15
> 场景: plan 55（cu_act 工具描述注入引擎完整 schema——大脑决策不猜参数）实施 + 审查 + 修复后的复盘。本 plan 是"大脑工具面修复"批次的第一步（用户拍板方向：踩坑核心 = 工具描述不清晰）。

## 过程合规

- 流程：spec → design → plan → coder 委托实施 → 测试 → 对抗式审查（openhandstools-reviewer）→ 2🔴2🟡 修复 → check/test 全绿
- 委托决策：跨模块接口变更（brain-link + screen-tools 的 getScreenToolSchema）→「先设计再委托」——接口边界由 design 定死，实施委托 coder（只改代码，.md 主 agent 维护）
- coder 输出完整：改动摘要 + 测试结果 + 文档改动需求清单（README 同步点明确列出）

## 审查报错根因

两个 🔴 均为 **spec 决策与实现精化的落差**（coder 实现合理但偏离 spec 文字），暴露两点：

1. **「同源」决策的进程边界没想透**：spec 决策 5「校验 + 描述同源」默认在**同一进程**内成立，但 brain-link 是独立进程（不实例化 ScreenMcpBridge）——`cacheScreenToolSchemas` 填充点选错了进程。**教训：跨进程共享状态（缓存/投影）必须在 design 阶段标注"哪个进程填、哪个进程读"**。修复 = 拉取成功侧同进程喂共享缓存（ensureScreenToolSchemas 调 cacheScreenToolSchemas）。
2. **http 静态 tools 快照天然违背惰性/重试**：http-mcp 的 `tools` 是静态数组（每请求新建 McpServer 但 tools 固定），brain-link http 模式为"让描述带上"做了启动预热——把惰性变成了启动阻塞 + 永久降级。**教训：共享传输层（http-mcp）若被多消费方复用，其能力边界（静态 vs 动态 tools）要先登记**。修复 = http-mcp tools 支持函数（惰性 provider），消费方按需选。

## 决策同步

- design「缓存层级」措辞：plan/design 写"模块级"，实现为 BrainLinkServer 实例级——生产单实例等价、测试隔离更干净，合理精化，已同步文档措辞（💭-1）
- http 模式改为惰性 provider 后，spec 决策 3「惰性加载无启动时序依赖」+「失败后下次重试」在 http 模式成立（原实现违背，已修）

## 坑记录 + 预防分流

- 坑 94（2026-08-15）：**跨进程「同源」决策的填充点错位**——spec 写"校验+描述同源"但 brain-link 独立进程不触发 cache 填充 → 校验恒走静态镜像，两套投影。**预防**：📖 design 阶段对共享缓存/投影标注"哪进程填、哪进程读"（本 plan design §缓存生命周期已补）；🔒 无法静态检查（跨进程语义）
- 坑 95（2026-08-15）：**http 共享传输层静态 tools 快照 vs 惰性消费方**——brain-link http 为带描述做启动预热 = 启动时序依赖 + 永久降级。**预防**：📖 共享层（http-mcp）能力边界（静态/动态 tools）登记 README；消费方选惰性 provider 时不启动预拉

## 验证

- npm test EXIT=0（brain-link 26 + screen-tools 35 + 全量回归）
- npm run check -- --strict EXIT=0
- 审查修复后复测全绿

## 结论

plan 55 达成验收标准：cu_act 工具描述注入引擎完整 schema（数据源 = tools/list 运行时拉取 + 惰性缓存 + 失败降级）、校验与描述同源（🔴-1 修复后）、http/stdio 双模式惰性无启动依赖（🔴-2 修复后）、getScreenToolSchema 完整投影。大脑决策不再猜参数（回归 e2e-mst740nu 坐标语义场景的修复基础）。

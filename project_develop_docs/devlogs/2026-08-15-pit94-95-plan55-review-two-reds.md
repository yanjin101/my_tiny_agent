# 坑 94/95: 跨进程「同源」填充点错位 + http 静态 tools 快照违背惰性（plan 55 审查两 🔴）

> 创建日期: 2026-08-15 15:20
> 场景: plan 55（cu_act 工具描述注入）对抗式审查（openhandstools-reviewer）暴露两个 🔴——coder 实现偏离 spec 决策的进程边界/传输层能力边界未想透。审查修复闭环，坑记录预防分流。

## 坑 94：跨进程「校验 + 描述同源」的填充点错位

- **模块**：src/screen-tools/types.ts + src/openhands-tools/brain-link.ts
- **输入**：spec 决策 5「getScreenToolSchema 补全 description——校验 + 描述拼装共用同一函数，不维护两份 schema 投影」
- **输出问题**：brain-link 进程（独立进程）从不实例化 ScreenMcpBridge → `cacheScreenToolSchemas` 填充点（ScreenMcpBridge.listTools）永不触发 → `getScreenToolSchema` 恒回退静态必填镜像 → 校验与描述**两套投影**（违反 spec 决策）；注释「描述与校验同源」为假陈述
- **根因**：spec 决策默认"同源"在同一进程内成立，但 brain-link 是独立进程——**跨进程共享状态（缓存/投影）没在 design 阶段标注"哪个进程填、哪个进程读"**
- **修复**：`ensureScreenToolSchemas` 拉取成功后同进程调 `cacheScreenToolSchemas(schemas)`（brain-link.ts）——校验走完整投影，描述与校验同源
- **预防**：📖 design 阶段对共享缓存/投影标注「填充进程 vs 消费进程」（本 plan design §缓存生命周期已补）；🔒 无法静态检查（跨进程语义）——靠审查兜底（本次即审查抓出）

## 坑 95：http 共享传输层静态 tools 快照 vs 惰性消费方

- **模块**：src/openhands-tools/http-mcp.ts + brain-link.ts
- **输入**：spec 决策 3「惰性加载，无启动时序依赖」+「失败后下次 tools/list 重试（不永久降级）」
- **输出问题**：brain-link http 模式（生产路径 8125）为"让描述带上"做启动预热 `await bs.buildToolsList()`——① 启动阻塞依赖 8123（≤30s 超时）；② 启动失败 = 进程生命周期内**永久枚举名降级**（http tools/list 静态快照，ensureScreenToolSchemas 的重试分支只执行一次即失效）
- **根因**：http-mcp 的 `tools` 是静态数组（每请求新建 McpServer 但 tools 固定）——共享传输层能力边界（静态 vs 动态）未登记，消费方为绕过它做了违背 spec 的启动预热
- **修复**：http-mcp `tools` 支持函数（惰性 provider——每请求动态求值）；brain-link http 改 `tools: () => bs.buildToolsList()`（无启动预热，失败下次请求重试）
- **预防**：📖 共享层（http-mcp）能力边界登记 README（tools 支持静态数组/惰性函数两形态）；消费方选惰性 provider 时不启动预拉；🔒 无法静态检查

## 状态

- 已修（审查修复闭环：npm test EXIT=0 + check --strict EXIT=0）
- 预防分流：📖 design/README 登记（如上），审查兜底（对抗式审查抓出跨进程/共享层语义错位）

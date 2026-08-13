# capability 模块（plan 44）对抗式审查报告

> 创建日期: 2026-08-14 02:40
> 场景: plan 44 capability 模块（cordis 插件化 + agent-gateway 迁移 + workflow 委派改造）实现完成后的对抗式审查。审查 agent-159（explore 只读，以文件系统 + git 为证据）。

## 审查方法

- 审查 agent-159 对照 spec 决策表 / reviewer 10 条清单 / 已知坑逐条核验
- 实际运行：`npm run check -- --strict`（25/25）、tsc（0 错误）、capability 服务 8 + runtime 13 + workflow 38 用例

## 结论

**无 🔴 阻塞违规；4 个 🟡；8 个 💭**。spec 决策表 6 条逐条落地（npm 引入 / agent-gateway 迁入 runtime / capability 独立模块 / workflow 进程内消费 / 互补 / 模板范式）；迁移保史（git mv RM/R）；错误码重命名干净；测试全绿。

## 🟡 建议违规 + 处置

| # | 违规 | 处置 |
|---|------|------|
| 1 | workflow spec 未同步 plan 44 决策推翻——8+ 处仍写"委派 agent-gateway"，活动规范文档与实现冲突，新 agent 会被误导委派通道 | ✅ 已修（主 agent）：spec 头部加"决策被 plan 44 推翻"标注（历史决策保留）；功能范围/约束/测试接缝/接口定义的当前契约处更新为 capability 服务 |
| 2 | capability 测试违反串行纪律——capability.test.ts:140 与 runtime.test.ts:319 用 Promise.all 并发；capability.test.ts 测试 7 临时替换 console.log，并发下有污染隐患 | ✅ 已修（委托 coder agent-160）：两文件执行结构改 `{name, fn}` 注册 + 末尾 for await 串行（对齐 workflow.test.ts 模式），断言零改动，21 测试全绿 |
| 3 | develop.md 声明描述过时——frontmatter description/正文仍写"委派 agent-gateway coder"（面向展示文本） | ✅ 已修（主 agent）：改"委派 capability 服务（coder profile）" |
| 4 | workflow devlog 未记录 plan 44 委派通道改造——决策表仍登记"内部调 agent-gateway"，过程记忆断档 | ✅ 已修（主 agent）：决策表加 plan 44 取代记录 + 旧决策标注 + 里程碑补演进 |

## 💭 小问题 + 处置

| # | 问题 | 处置 |
|---|------|------|
| 1 | capability/agent.md 场景行措辞"原 agent-gateway 迁入"与文档地图不一致（agent-md-rules 路径误检隐患） | ✅ 已修（主 agent）：统一"原本地委派网关模块" |
| 2 | 归档文件无归档标注 + 关联 spec 链接指向旧路径 | ✅ 已修（主 agent）：agent-gateway/cordis-host 的 spec/design 归档头部补"已归档（日期+原因+被取代）" + 关联 spec 改归档路径 |
| 3 | capability spec 待办未结清 | 📖 追踪（三个开放问题均已在 design 定案——模块名 src/capability/、runtime 只迁核心、plan 42 归档；spec 待办区待更新） |
| 4 | types.ts 接口双轨（CapabilitiesService 接口与 class 无 implements 绑定） | 📖 追踪（declare module 引用 class 实例类型——接口漂移无编译期保护，可后续加 implements） |
| 5 | instance_workflow 实例未推进 | 📖 追踪（capability-module.md 待更新阶段） |
| 6 | plan 44 Step 5 文件列表不全（实际改 8 个 workflow 文件） | 📖 追踪（改动是委派通道改造必要部分，非越界；plan 与实际偏差未记录） |
| 7 | cordis ctx 双单例（executor 与 judge-engine 各自惰性 ctx） | 📖 追踪（功能无碍，轻微重复装配） |
| 8 | judge 委派 TIMEOUT 归 fail 分支（与 fatal/null 二分边界灰色带） | 📖 追踪（设计可接受，值得代码注释明确） |

## 合规确认（做得对的）

- spec 决策表 6 条逐条落地，无一偏离
- 迁移完整性：CLI 层 7 文件删除 + package.json bin + cliContract 三处同步；ERR_GATEWAY_* 零残留；stateDir .mypi/agent-gateway → .mypi/capability
- 委派正确性：--agent-file 在 -p 前（测试断言）；无 --cwd；SIGKILL 兜底先 finish 再 arm；mainTimer 不 unref；临时 agent 文件清理闭环
- 模块边界：capability 不 import workflow/openhands-*；workflow 只经 capability/index.ts；红线迁移登记
- fatal/null 二分：判据异常 throw 穿透；委派失败走 fail/retry/abort；judge 裁决 JSON 二次解析 + 契约破坏 fail-loud
- 模板：3 份带 scope 纪律注释，tsc 可编译
- 流程：plan 44 状态"进行中"（审查前不勾 checklist）；plan 42 剩余项转移标注；术语表 + AGENTS 树同步；归档完整；Out of Scope 全遵守
- git 边界：改动范围 = capability 新增 + 迁移/删除 + workflow 改造 + 配置/术语/树 + 归档，无意外文件

## 审查建议落地自证

- 修复后 `npm run verify` 全绿（25/25 check + capability 21 + workflow 38 + 全量无回归）
- 测试串行：capability.test.ts + runtime.test.ts 已无 Promise.all 执行（仅注释纪律声明）

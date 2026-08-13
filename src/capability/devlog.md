# devlog — capability（capability 模块，cordis 插件化）过程记忆

> 创建日期: 2026-08-14 02:10
> 场景: 模块级过程记忆——决策/坑/演进/未决四节，防重开已否决决策、防重复踩坑。capability = 依赖 cordis 的独立模块（原 agent-gateway 迁入 runtime 子模块）。

## 决策记录（已拍板，勿重开）

| 日期 | 决策 | 理由 | 预防分流 |
|------|------|------|---------|
| 2026-08-14 | 引入 Cordis 插件框架（@deepseek-ai/cordis v4.0.1） | 用户拍板"我打算引入cordis插件框架"；AI-native 开发范式——模板代码结构强制 | spec 决策表 |
| 2026-08-14 | 引入方式 = npm install（隔离第三方框架进 node_modules） | 用户拍板"隔离第三方框架"；不 vendor 复制（无 patch 需求） | spec 决策表 |
| 2026-08-14 | agent-gateway 迁入 capability 子模块（runtime/） | 用户原话："要不去掉agent-gateway 把它的功能包装进capability里面 capability是依赖cordis的独立模块"——"相当于 capability 内部使用的 agent runtime 依赖" | spec 决策表 |
| 2026-08-14 | workflow 委派 = 进程内服务调用（ctx.capabilities.delegate） | 用户拍板"进程内服务调用（推荐）"；快、无进程开销；仅改委派通道不整体插件化 | spec 决策表 |
| 2026-08-14 | 与 workflow 关系 = 互补（workflow 管流程，模板管代码写法） | 用户拍板"互补（推荐）" | spec 决策表 |
| 2026-08-14 | 模板范式 = 插件骨架模板（apply + inject + Service 子类），coder 复制填业务 | 用户洞察："本质上都是给 coding agent 提供一个模板代码或者框架代码 使得agent在理解业务的情况下 使用有限的模板代价进行开发" | spec 决策表 |

## 坑记录（已踩过，勿重复——含从 agent-gateway 继承）

| 日期 | 坑 | 避坑方式 | 预防分流 |
|------|-----|---------|---------|
| 2026-08-13 | **kimi 参数顺序**：`kimi -p --agent-file <path>` 报 unknown command；实测必须 `kimi --agent-file <path> -p "<task>"` | README 关键实现事实节 | 📖 agent.md 纪律 #3 |
| 2026-08-13 | **kimi 无 --cwd 参数**：spawn 传 --cwd 报 unknown option——cwd 走 spawn 选项 | README + agent.md | 📖 agent.md 纪律 #3 |
| 2026-08-13 | **SIGKILL 兜底失效**：先 arm killTimer 再 finish() 被 clearTimeout 清掉——必须先 finish() 再 arm 兜底 | kimi-provider 注释 + reviewer 已知坑 | 📖 reviewer |
| 2026-08-13 | **事件循环排空**：mainTimer unref 后测试可能永不触发——mainTimer 不 unref，unref 只用于 SIGKILL 兜底 | kimi-provider 注释 | 📖 reviewer |
| 2026-08-14 | **mermaid subgraph 斜杠**：subgraph 标题/节点含 `/` 报语法错误（LINK_ID）——doc-writing 纪律：节点文本含特殊字符用引号包裹 | design mermaid 全引号包裹 | 📖 doc-writing mermaid 纪律 |

## 演进里程碑

- 2026-08-14：立项——spec/design/plan 44 + 术语表登记 + 模块三件套骨架；cordis 依赖安装成功（3 包，导出 Context/Service/Inject 等确认）
- 2026-08-14：实现完成（委托 coder agent-158）——agent-gateway 迁入 capability/runtime/（CLI 层删除，错误码 CAPABILITY_*，stateDir .mypi/capability）；CapabilitiesService（ctx.capabilities：list/load/delegate）+ demo 消费插件 + 服务测试 8；templates/ 三模板；workflow 委派通道改造（executor/judge-engine → ctx.capabilities.delegate）；capability runtime 13 + workflow 38 全绿
- 2026-08-14：对抗式审查（agent-159）——无 🔴，4 🟡（workflow spec 同步 / 测试串行 / develop.md 描述 / workflow devlog 断档）+ 8 💭；🟡1-3-4 + 💭1-2 主 agent 修，🟡2 委托 coder agent-160 修（测试执行结构 Promise.all → {name, fn} + for await 串行，断言零改动，21 测试全绿）
- 2026-08-14（plan 50）：**verifier capability 声明**——新增 `runtime/capabilities/verifier.md`（验证裁决 agent profile：tools 只读白名单 Read/Grep/Glob 无写工具 + outputContract 一行裁决 JSON {ok, reason} 对齐 judge-engine 契约）；capabilities/ 目录 coder.md + verifier.md 两 profile；judge 判据 `judge: verifier` 真实委派可落（不再全 mock）；capability runtime 13 → 14 测试全绿（agent-178 实现）

## 未决与 TODO

- [x] agent-gateway → capability/runtime/ 物理迁移（plan 44 Step 2）——已完成（git mv 保历史 + CLI 层删除）
- [x] capability 服务（index.ts + services/capabilities.ts + demo 消费插件）（plan 44 Step 3）——已完成（8 服务测试全绿）
- [x] 插件骨架模板 3 份（plan 44 Step 4）——已完成（apply/service/consumer 三模板）
- [x] workflow 委派通道改造（plan 44 Step 5）——已完成（executor/judge-engine → ctx.capabilities.delegate，38 测试全绿）
- [x] 原 agent-gateway spec/design 归档 + plan 42 剩余项转移标注——已完成（specs/designs archive/ + plan 42 头部标注）
- [ ] plan 44 Step 6 收尾：审查报告 + postmortem 落盘 + 全量 verify + 提交

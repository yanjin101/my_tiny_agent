# devlog — workflow（workflow 编排层）过程记忆

> 创建日期: 2026-08-14 00:55
> 场景: 模块级过程记忆——决策/坑/演进/未决四节，防重开已否决决策、防重复踩坑。生命周期随模块：创建 → 活跃（闭环读写）→ 封存（提炼分流）→ 遗忘。

## 决策记录（已拍板，勿重开）

| 日期 | 决策 | 理由 | 预防分流 |
|------|------|------|---------|
| 2026-08-14 | 重构目标 = 开发流程可执行化（develop-workflow 阶段 → 可执行 workflow 声明） | 用户 AskUserQuestion 拍板；原始诉求"workflow skill 依赖大模型自觉 难以避免混乱" | spec 决策表 |
| 2026-08-14 | 模块落点 = 新建 src/workflow/（编排层）+ 复用 src/agent-gateway/（执行底座） | 用户拍板；职责分离：编排 vs 委派；排除扩展 agent-gateway（混淆两职责） | spec 决策表 |
| 2026-08-14 | body 形态 = 声明式步骤（meta + 步骤列表，执行器确定性推进） | 用户拍板；确定性最强，与 capability 体系无缝；排除自由 JS（信任前提）与受限 DSL | spec 决策表 |
| 2026-08-14 | 判据 = 确定性 + 可选 judge（混合驱动） | 用户拍板；确定性兜底（文件/grep/退出码），动态判断留 judge | spec 决策表 |
| 2026-08-14 | 执行器入口 = workflow CLI（CLI Harness 标准），内部调 agent-gateway | 用户拍板；职责分离：workflow=编排，agent-gateway=委派 | spec 决策表 |
| 2026-08-14 | 重构蓝本 = dsh workflow 模型（meta/body 分离 + 纯编排 + 观察权/控制权分离 + fatal/null 二分 + seam） | 用户拍板："dsh的workflow就是我想要的workflow的重构方案" | spec 决策表 |
| 2026-08-14 | goal/workflow 边界严格分离（workflow = 有界一次性委派，goal = 同 session 长跑） | 用户纠偏："这五点不适用本质上就是goal和workflow的区别 不要混为一谈 goal只是本项目的openhand client的一个api" | spec Out of Scope |
| 2026-08-14 | 判据表达式 = 带前缀格式（`file:`/`grep:`/`cmd:`/`judge:`，无前缀报 INVALID_DECLARATION） | design 定格式；spec 示例早期草稿无前缀（已修正） | spec 接口定义 |
| 2026-08-14 | grep 判据 pattern/path 以最后一个空格切分，pattern 引号包裹剥引号 | path 一般无空格；引号让带空格 pattern 可表达 | judge-engine 实现 |
| 2026-08-14 | pass/fail 支持合写行与分离行两种写法；retry 语义 = fail 后重试 N 次（共 N+1 次尝试），retries 缺省 1 | 对齐 spec 示例紧凑格式 + 可读性 | workflow-loader 实现 |
| 2026-08-14 | stopReason `failed` = 运行时结构错误（next 环检测）；`aborted` 专指 fail 分支终止 | 对齐 dsh WorkflowResult.stopReason | executor 实现 |
| 2026-08-14 | develop 实例各步骤 capability = 复用 `coder`（agent-gateway 目前仅 coder 一个 profile，未建 orient-coder 等） | agent-gateway capability 现状 | develop.md |
| 2026-08-14 | 落盘目录 `.mypi/workflow/{run-ts}/`（result.json + declaration.md） | Workspace 级约定 | executor/commands/run.ts |
| 2026-08-14 | **委派通道决策被 plan 44 取代**：执行器入口从"workflow CLI 内部调 agent-gateway"改为"同进程 `ctx.capabilities.delegate`"——agent-gateway 迁入 capability/runtime/（用户拍板"把它的功能包装进capability里面"，见 capability spec 决策表） | 用户拍板；进程内服务调用（快、无进程开销），仅改委派通道不整体插件化 | spec 头部标注（被推翻）+ 本 devlog |
| 2026-08-14 | **任务实例上下文注入（plan 45）**：`--instance` 显式注入实例文件上下文 + step `inputs:` 业务文件声明 + delegate 前能力断言 | 用户 AskUserQuestion 三决策拍板（CLI --instance 显式传参 / step 声明路径列表 / workflow 层 delegate 前断言）；dsh 源码取证（tool-ralph requireFreshProvider + 业务文件以数据形式进入） | spec §核心决策 7-9 + 本 devlog |
| 2026-08-14 | **能力断言经 `ctx.capabilities.load`（服务方法）而非 import `capability/runtime/capability-loader.ts`** | 模块边界 check 强制（workflow 不 import capability runtime/）；服务层注入点与 executor 既有 getCapabilitiesCtx() 复用；测试注入 loadCapability 替身 | 📖 executor 注释 + 本 devlog |
| 2026-08-14 | **instance 文件缺失复用 `ERR_WORKFLOW_INPUTS_MISSING`**（非新码） | 与 inputs 缺失同为"任务上下文文件缺失"，fail-loud 不进委派，错误消息含具体路径 | 📖 executor 实现 + 本 devlog |

> **决策标注（2026-08-14）**：决策表第 11/14/21 行中"复用 src/agent-gateway/"、"内部调 agent-gateway"、"agent-gateway 目前仅 coder 一个 profile"——**均被 plan 44 取代**（agent-gateway 废止迁入 capability/runtime/），实际委派 = `ctx.capabilities.delegate`（capability 服务，进程内消费）。

## 坑记录（已踩过，勿重复）

| 日期 | 坑 | 避坑方式 | 预防分流 |
|------|-----|---------|---------|
| 2026-08-14 | **doc-order 误匹配**：design `workflow.md` 被 findPlan 按文件名 includes 误命中历史 plan 41（`41-workflow-granularity-restructure.md` 属 develop-workflow-restructure 模块）——报 plan-before-design 假错误 | 登记 baseline（doc-order + workflow-completeness 两条，check.config.json）——check 规则明示"历史遗留登记 baseline 只减不增" | 🔒 baseline 登记（check.config.json） |
| 2026-08-14 | **Windows 无 shell spawnSync 执行 .cmd shim 报 EINVAL**（agent-gateway = npm link .cmd、npm 等）：默认委派在 Windows 直接挂 | spawnCompat = 先直连（ENOENT=命令不存在→fatal throw），EINVAL（.cmd shim 典型）→ `cmd /c` 兜底执行 | 📖 代码注释 + 本 devlog |
| 2026-08-14 | **Windows cmd 输出 GBK 编码**，UTF-8 解码乱码——stderr 特征匹配"命令不存在"不可靠 | 命令不存在判定只用直连 ENOENT（error 字段），不依赖 stderr 文本 | 📖 本 devlog |
| 2026-08-14 | **judge 判据裁决语义断链**：`data.ok` = kimi 子进程退出码 0（kimi-provider close 路径），子 agent 裁决 JSON 在 `data.output` 从不解析——裁决"不达标"且正常退出 → 误报 pass（对抗式审查 🔴） | judge 分支二次 `JSON.parse` 裁决契约 `{ok, reason}` + 契约破坏 throw（fatal） | 🔒 测试（新增 3 用例） |
| 2026-08-14 | **file 判据目录恒真**：`existsSync` 对目录 true，develop orient 判据验证不了产物（对抗式审查 🟡） | `statSync().isFile()` 判定，目录 fail 且 detail 区分 | 🔒 测试 |
| 2026-08-14 | **JUDGE_FAILED 错误码空置**：judge-engine 抛裸 Error → CLI catch 落兜底 `ERR_WORKFLOW`（对抗式审查 🟡） | executor 对 `evaluate()` 包 `withCode(JUDGE_FAILED)` | 🔒 测试 |
| 2026-08-14 | 整体超时测试用立即 resolve 的 async delegate 不触发（微任务 <1ms，Date.now() 精度内） | 测试用 30ms 延迟 delegate 制造真实时延 | 📖 测试注释 |
| 2026-08-14 | **Windows .cmd shim 直连 ENOENT 非 EINVAL（pit85）**：cmd 判据 spawn npm 报 ENOENT（npm 只有 npm.cmd 无 npm.exe），spawnCompat 只对 EINVAL 兜底 → 误判命令不存在 → JUDGE_FAILED fatal——develop.md design/test/verify 三个 cmd 判据在生产入口全触发 | spawnCompat 兜底条件扩展 `EINVAL \|\| (ENOENT && hasCmdShimOnPath(cmd))`——shim 存在 ≠ 命令不存在（见 pit85） | 🔒 测试（2 用例）+ 📖 pit85 |
| 2026-08-14 | **cmd 判据固定 60s 超时对长命令不够**：npm test/npm run verify 全量跑 >60s，cmd 判据 spawnSync timeout 写死 60_000 → ETIMEDOUT fatal——develop.md test/verify 判据真实运行必超时 | cmd 判据超时可配置——`judge: cmd: <命令>` 可选 timeoutMs（判据级）+ step 级 `- judge-timeout-ms: <ms>`（声明级统一，优先级 步骤级 > 判据级 > 缺省 60s）；develop.md test/verify 步加 300s | 🔒 测试（5 用例） |
| 2026-08-14 | **self 步骤 judge 判据能力断言缺口（审查 🟡-1）**：self 分支跳过 assertJudgePrereq——`judge: judge: ghost` 被当业务失败反复 retry 而非 CAPABILITY_PREREQ | assertJudgePrereq 抽独立函数 self/delegate 共用——self 步骤 judge 判据前断言（不满足 fail-loud 不进判据） | 🔒 测试（2 用例） |
| 2026-08-14 | **--step 现状 = 起始步骤连锁跑（plan 48 落地发现）**：`--step orient` 沿 next 链跑到 done（真实委派 coder 305s + npm test/verify）——每阶段全跑很重，主 agent 每阶段跑 step 不可用 | --step 语义改为**单步门禁**：`{startStep, singleStep: true}` 跑完该步即停不连锁（plan 49）；缺省连锁向后兼容 | 🔒 测试（6 用例） |
| 2026-08-14 | **develop.stage 不透传 singleStep（plan 49 隐含）**：CLI `--step` 名字形式绕开 develop.stage 直连 executor（develop-service 不可改）——stage 变 CLI 零消费方，服务级 API 保留 | 名字/路径形式统一 executor 直连；develop-service 未来如需单步门禁给 DevelopRunOptions 加 singleStep 透传 | 📖 本 devlog + develop-service 文档标注 |
| 2026-08-14 | **win32 join 不重置绝对路径（plan 50 坑 → plan 51 关闭）**：`--instance` 传绝对路径时 `{instance_file}` 替换出的判据路径经 evaluateJudge join(cwd, path) 拼成「cwd + 绝对路径」假阴性"文件不存在"——toJudgePath 相对化只修同盘，**跨盘仍假阴性** | **judge-engine isAbsolute 判定（plan 51）**：file/grep 判据 path 绝对直接用不 join——跨盘彻底修复；toJudgePath 变通删除（死代码清除） | 📖 测试（4 用例 + win32 门控跨盘 1 例）+ 📖 本 devlog |
| 2026-08-14 | **{instance_file} 绑定错误码 + 检查时机（plan 50 决策）**：绑定错误复用 INVALID_DECLARATION（非新码）；绑定检查放执行前全声明（所有步骤共用同一 --instance，早报错不跑一半才报）；替换点 = file path/grep path/cmd command/task 文本（grep pattern 不替换） | executor 执行前 assertVariablesBound + 逐字段替换 | 📖 本 devlog |
| 2026-08-14 | **全声明绑定检查与单步门禁冲突（审查 🟡-1，用户拍板 A）**：`--step design` 也因 orient 引用 {instance_file} 报错（与 plan 49"只验证该步"冲突） | 单步模式只查将执行的那一步（assertVariablesBound 加 scope.fromIndex）；连锁模式保持全声明早报错 | 🔒 测试（5 用例，含 💭-4/5 补测） |
| 2026-08-14 | 测试 mkFixtureDir 嵌套路径（`artifacts/out.txt`）writeFileSync 不建父目录 → ENOENT | mkdirSync(dirname, recursive) | 📖 测试夹具 |
| 2026-08-14 | **CLI 注入点全链路遗漏（plan 45）**：初版只加 `CliOptions.loadCapability`，run handler 没传 `ctx.loadCapability` → 2 个存量 run judge 测试报 CAPABILITY_PREREQ（mock 未抵达 executor） | 注入点必须全链路贯通（Options → Context → handler → 执行器），缺一环测试注入即失效 | 🔒 测试（新增用例覆盖全链路） |
| 2026-08-14 | **inputs 行内注释剥除（plan 45）**：develop.md 写 `- inputs: [...] # 注释` 使 `endsWith("]")` 判假 → parseInputsList 解析失败 | 与 parseScalar 一致剥 ` #` 行内注释（仅未引号包裹时） | 🔒 测试 |

## 演进里程碑

- 2026-08-14：立项——spec/design/plan 43 + 术语表登记 + 模块三件套骨架 + baseline 登记 doc-order 误匹配
- 2026-08-14：实现完成（委托 coder agent-155）——types/loader/judge-engine/executor/CLI 五件套 + develop 实例声明（五步）+ 34 测试全绿（`npm test` + `check --strict` 0 错误）
- 2026-08-14：对抗式审查（agent-156）——1 🔴（judge 裁决断链）+ 2 🟡（JUDGE_FAILED 空置 / file 目录恒真）+ 💭；🔴+🟡 委托 coder agent-157 修复，workflow 测试 34 → 38 全绿
- 2026-08-14：**已知局限登记**——workflow 声明不支持变量 `{slug}` → develop.md orient 判据硬编码 `workflow-orchestration.md`（当前真实产物路径），slug 化留待后续
- 2026-08-14（plan 44）：**委派通道改造**——executor/judge-engine 从 spawn agent-gateway CLI 改为同进程 cordis ctx 装配 + `ctx.capabilities.delegate`（agent-gateway 迁入 capability/runtime/）；CLI 层 gatewayBin 选项移除，delegate 注入 seam 保留；38 测试全绿（agent-158 实现 + agent-159 审查确认）
- 2026-08-14（plan 45）：**任务实例上下文注入**——`--instance` 注入 + step `inputs:` 业务文件声明 + delegate 前能力断言（CAPABILITY_PREREQ/INPUTS_MISSING 新错误码）；38 → 51 测试全绿（agent-162 实现）；develop.md design 步声明稳定模板路径，任务级文件由 --instance 注入（inputs=通用声明、instance=任务上下文分工）
- 2026-08-14（plan 48）：**step 类型化（判据门禁混合型）**——显式 `type: self|delegate`（self 纯门禁跳过委派只跑判据 / delegate 委派+判据，缺省 delegate 向后兼容）；develop.md 五步按真实职责标注（orient/design/test/verify = self + implement = delegate）；51 → 70 测试全绿（agent-171 实现 + agent-172/173 修 2 坑 + agent-175 修审查 🟡-1）；**生产入口五步全链路真实跑通**（self 门禁 + 真实 coder 委派 305s + npm test/verify 判据）；skill 降级知识源 + workflow 负责阶段推进强制
- 2026-08-14（plan 49）：**--step 单步门禁**——`--step <阶段>` 只验证该步（跑完即停不连锁），主 agent 干完一阶段跑一次轻量门禁；缺省连锁向后兼容；70 → 76 测试全绿（agent-176 实现）；生产入口验证 `--step orient` 只跑 orient 即停；develop.stage 不透传 singleStep（CLI 直连 executor，stage 服务级 API 保留）
- 2026-08-14（plan 50）：**声明变量 {instance_file} + orient 判据 slug 化**——`{instance_file}` = --instance 实例文件路径（file/grep/cmd/task 替换，未绑定 fail-loud INVALID_DECLARATION）；develop.md orient 判据 `file: {instance_file}` 替代硬编码 workflow-orchestration.md（plan 43 局限关闭）；76 → 82 测试全绿（agent-178 实现）；生产入口验证 `--step orient --instance <当前 plan>` 判据验证当前任务文件；verifier.md 声明落盘（capability 侧，judge 判据真实委派可落）
- 2026-08-14（plan 51）：**judge 判据绝对路径支持**——judge-engine file/grep 分支 isAbsolute 判定（绝对直接用不 join / 相对 join）；toJudgePath 变通删除（plan 50 跨盘假阴性彻底关闭）；87 → 91 测试全绿（agent-181 实现，plan 50 尾补 5 例后基线 87）+ win32 门控跨盘用例（agent-183，审查 🟡-2）；生产入口验证跨盘 `--instance`（Temp C 盘 + cwd D 盘）+ file 判据正常判定；**本任务全程走强制 workflow**（orient/design 门禁真实应用 plan 48/49/50 全链路）

## 未决与 TODO

- [x] workflow-loader + judge-engine + workflow-executor + CLI 实现（plan 43 Step 2-5，委托 coder）——已完成，34 测试全绿
- [x] develop 实例声明（五步）细节：capability 复用 `coder`（agent-gateway 目前仅此 profile）——已定
- [x] 判据表达式语法：带前缀格式（file:/grep:/cmd:/judge:）——已定
- [x] 执行结果落盘目录：`.mypi/workflow/{run-ts}/`（result.json + declaration.md）——已定
- [ ] plan 43 Step 6：对抗式审查 + postmortem + 提交（主 agent 收尾）
- [ ] agent-gateway 后续加 orient-coder/design-coder 等 profile 时，develop 声明可细化 capability 复用

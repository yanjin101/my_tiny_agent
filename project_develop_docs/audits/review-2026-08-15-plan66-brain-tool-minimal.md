# 审查报告：plan 66 大脑工具面极简重构（openhandstools-reviewer 对抗式审查）

> 创建日期: 2026-08-15 16:20
> 场景: plan 66（大脑工具面极简重构，兼容 dsh 极简模式）实现后对抗式审查——对照 spec 决策表逐条验证 + command 分发器 + 纯文本返回 + phase 惰性验证 + 去 step + 描述自包含。
> 审查方式: openhandstools-reviewer subagent（对照 `specs/modules/brain-tool-minimal.md` 7 决策 + `designs/brain-tool-minimal.md` 描述全文）

## 结论：有条件通过（3 项 🟡 已全部修复，复审通过）

核心机制（command 分发、纯文本返回、phase 惰性验证、去 step、cu_memory 逃逸防护）均正确实现且有测试覆盖，无 spec 决策表违反、功能错误或安全逃逸。审查发现 3 项 🟡 建议，主 agent 全部修复并回归验证通过。

## 审查发现与修复记录

### 🟡-1 输入法指令矛盾（修复：工具描述以 pit84 实机证据为准收敛）

- 发现：cu_act 工具描述写"zh 态不阻塞（斜杠仍半角），不必强切英文"，但两条注入模板（e2e-mcp 通用 + computer-use-user-interact）均写"zh 必须 shift 切英文"——模型同一会话收到相反指令。
- 实测定夺：pit84 有实机证据（中文输入法拦截逐字符 SendInput → 吞字符/不上屏，URL 输入乱串根因）→ 以"zh 态先 shift 切英文"为准。
- 修复：`brain-link.ts` cu_act type 描述 + design「工具描述全文」同步为"zh 态下先 shift 切英文再输入（pit84 实测）；输入后感知确认上屏"。

### 🟡-2 文档残留（修复：agent.md 删 plan 55 v2 已删机制段 + 模块 spec 决策表更新）

- 发现：agent.md 接口规范节同一行既有 plan 66 新内容又残留已删机制（buildCuActTool/buildCuSchemaResult/STATIC_TOOLS——plan 66 已删）；agent.md 多处旧引用（waiters/cu_save_* 三命令/CU_TRACE/cu_get_events 长轮询）；模块 spec `openhands-tools.md` 决策表仍写 4 工具带 step。
- 修复：agent.md 删 plan 55 v2 残留段 + 更新 4 处旧引用；模块 spec 决策表改 3 工具 + 无 step + phase 语义。

### 🟡-3 phase 惰性验证硬编码像素（修复：动态几何——实际屏宽 × 归一化，与搭屏同源）

- 发现：THREE_SCREEN_STANDARD 硬编码 2560 屏宽 640/640/1280；非 2560 屏或 env OH_THREE_SCREEN_NORM 覆盖时大脑搭出的几何 ≠ 期望 → phase 永停环境准备（死循环态）。
- 修复：`brain-link.ts` checkThreeScreenReady 先调 screen_screen_size 取实际屏宽 → 归一化（默认 0.25/0.25/0.5，env 覆盖，resolveThreeScreenNormForPhase 零 import）换算期望几何 → 再 windows_list 标题 + 几何匹配；测试 mock 补 screen_screen_size 返回。

### 🟢 观察（未修，记录）

- 错误双括号（`[error: [ERR_...]`——错误码自带 [] 再被包裹，跨工具不统一，无功能影响）
- summarizePlain 数组分支无逐元素截断（top-5 总量可超 800 上限）
- CuStatusResult 成死类型（现返回纯文本，接口仅作文档）
- 复盘 phase 无写入者（只有环境准备/执行两个写入点，复盘永不落地——design 说 e2e_result 检测现有机制，符合范围）
- README "19 用例" 陈旧（brain-link.test 实为 33——改动前就未同步）
- 微小竞态：abort/finish 删文件与 brain-link cuStatus 读后写回跨进程并发（injectBrainMessage 对死会话有兜底，影响极低）

## 合规确认（做得对的）

- command 分发器：ACT_COMMAND_MAP 8 + OBSERVE_COMMAND_MAP 7 与 design 逐项一致；15 命令覆盖引擎 15 白名单；扁平参数剥 command 键透传；必填校验 getScreenToolSchema；引擎零改动
- 纯文本返回统一：成功 `{command} ok [body]`、失败 `[error: ...]` 数据非 isError、截断 `<clipped>`；http-mcp 字符串直出不二次 stringify（双层分离）
- phase 惰性验证：仅 phase=环境准备 时验证（进入执行零开销，测试断言 windows_list 只调一次）；readBrainSessionFile 容错；就位写 phase=执行/ready=true；未就位不推进
- 去 step 彻底：cu_status 返回/注入消息/两条注入模板/BrainInjectionMessage 全部无 step；stalled 检测基于 noProgress
- cu_memory 逃逸防护：assertGoalKey（空/分隔符/.. /绝对路径）+ assertInsideRoot 纵深防御；测试含 6 种非法 goalKey 全拒
- 描述自包含：3+1 工具描述与 design 逐字一致；A 类坑预防全在；B 类应用域坑进 computer-use 模板；注入模板全文无旧工具名残留
- 模块边界：只 import openhands-client 门面；screen 链路零 import；package.json 零新依赖
- 错误码：ERR_OPENHANDS_TOOLS_CU_ACT/CU_OBSERVE/CU_STATUS/CU_TRACE + SAVE_* 保持
- 测试：串行模式；覆盖 3 工具面/纯文本/phase 推进+零开销/无 step/4 command/逃逸/分发透传/旧名消失

## 验证

- 复审后：npm test 全绿（核心完成 69.1s）+ npm run check --strict 25 项全过

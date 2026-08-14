# Review: brain-observe（plan 56 大脑只读观察工具）

> 创建日期: 2026-08-15 05:00
> 场景: plan 56（大脑眼睛——cu_observe 只读感知 + cu_input_method 输入法检测，边看边做）实施后的对抗式审查。审查人 = openhandstools-reviewer（独立于实现认知）+ 主 agent 修复跟进。

## 审查对象

- spec: `project_develop_docs/specs/computer-use/brain-observe.md`（决策表 5 条）
- 实现：screen-mcp（ffi + screen_input_method）+ screen-tools（EXPOSED 13→14 + OBSERVE_TOOL_NAMES）+ openhands-tools（cu_observe + cu_input_method，工具面 5→7）

## 审查发现（分级 + 处置）

### 🔴 阻塞违规（1 项，已修）

| # | 发现 | spec 对照 | 处置 |
|---|------|----------|------|
| 🔴-1 | **spec Out of Scope「不改小脑工具面（EXPOSED_TOOL_NAMES 13 不变）」与实现 13→14 冲突**——plan 明确要求 +screen_input_method，实现跟 plan 没跟 spec；且 spec 内部矛盾（Out of Scope 说不改 13，成功标准却要 input_method 对大脑可见）——cu_input_method 走 http 8123 必须经 screen-tools 注册工具，不进 EXPOSED 无法路由 | spec:23 Out of Scope + spec:75 成功标准 | ✅ 已修（改 spec 文档不动代码）：Out of Scope 改「EXPOSED 13→14（+input_method 感知类新增，操作类 8 不变）」+ 功能范围 5→6 工具 + 说明 input_method 必须进暴露面才能路由 |

### 🟡 建议违规（2 项，已修）

| # | 发现 | 处置 |
|---|------|------|
| 🟡-1 | **design 内部矛盾 + off-by-one**：架构段描述 cu_input_method = brain-link 内 Win32 直测，实施边界 = 经 screen-tools 链路（互相矛盾，实现跟实施边界）；EXPOSED「14→15」应为 13→14；OBSERVE_TOOL_NAMES 落点写 openhands-tools/types.ts 实为 screen-tools/types.ts | ✅ 已修：design 统一到实施边界版（cu_input_method 经 screen-tools 8123，brain-link 不 import screen-mcp）、修正 14→15 off-by-one、OBSERVE_TOOL_NAMES 落点改 screen-tools/types.ts、时序图同步 |
| 🟡-2 | **cu_observe 无必填参数校验**（与 cu_act 不对称）——缺参静默走引擎默认值（perceive_region 缺参返回 100×100@(0,0) 区域，大脑拿非预期感知且无提示） | ✅ 已修：dispatchObserve 复用 getScreenToolSchema 必填校验（与 cu_act 同源，ERR_OPENHANDS_TOOLS_OBSERVE） |

### 💭 小问题（已评估，不阻塞）

- 💭-1 cu_input_method 与 cu_observe{screen_input_method} 双通道冗余（design 刻意——感知类全集），返回形状不一致（归一化 vs 透传）——README 已说明
- 💭-2 `specs/modules/openhands-tools.md` 仍描述「screen 链路完全裁剪」（plan 53 起 brain-link→screen-tools 已有耦合，预存在未同步）——非 plan 56 引入，登记后续清理
- 💭-3 环境 flaky：transport-openhands WS 重连测试（未在 plan 56 改动集，预存在）——verify 前复跑确认

## Spec 对照结论

- 决策 1（大脑眼睛）✓ / 决策 2（感知范围=小脑能看大脑也能看，6 工具）✓ / 决策 3（操作边界=仍小脑）✓ / 决策 4（输入法检测=大脑自己看）✓（经 screen-tools 链路实现）/ 决策 5（观察形态=同步返回不经注入）✓
- Out of Scope：操作类未给大脑 ✓ / LLM 纠偏未做 ✓ / e2e-mcp 等未碰 ✓（🔴-1 修复后小脑工具面 13→14 声明一致）
- 契约消费方核验：OBSERVE_TOOL_NAMES 白名单 ✓ / module-boundaries（brain-link 不 import screen-mcp）✓

## 合规确认

- module-boundaries ✓（3 模块无违规）/ 零新依赖 ✓ / 错误码前缀 ✓ / LCID 判定正确（primary language ID & 0x03ff，比 design 更严谨）✓ / 无前台窗口 null 处理 ✓ / 测试测契约（mock LCID 不依赖真实输入法）✓ / 三模块 README/agent.md 同步 ✓

## 结论

**通过（1 🔴 + 2 🟡 已修）**——修复后 brain-link 32 + screen-tools 37 + screen-mcp-ffi 4 全绿，check --strict EXIT=0。审查发现均为文档一致性/校验缺口（非功能逻辑错误），修复后 plan 56 决策落地完整。

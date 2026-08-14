# Postmortem: brain-observe（plan 56）

> 创建日期: 2026-08-15 05:05
> 场景: plan 56（大脑眼睛——cu_observe 只读感知 + cu_input_method 输入法检测）实施 + 审查 + 修复后的复盘。

## 过程合规

- 流程：spec → design → plan → coder 委托实施 → 测试 → 对抗式审查（openhandstools-reviewer，1🔴2🟡 修复）→ 验证
- 委托决策：跨 3 模块接口变更（screen-mcp + screen-tools + openhands-tools）→「先设计再委托」——接口边界（OBSERVE_TOOL_NAMES/screen_input_method/cu_observe/cu_input_method 契约）由 design 定死，实施委托 coder
- 用户拍板贯穿：① 给大脑装眼睛（边看边做）② 小脑能看的大脑也能看（感知类全集）③ 操作类仍小脑（cu_act）④ 输入法检测大脑自己看

## 审查报错根因

1. **🔴 spec Out of Scope 写错**（13 不变 vs 实现 13→14）：写 spec 时没想透「cu_input_method 走 http 必须经 screen-tools 注册工具」——input_method 不进 EXPOSED 无法路由，Out of Scope"不改 13"与成功标准"input_method 可见"自相矛盾。**教训：跨服务工具路由的暴露面约束要在 spec 阶段想透**（http-mcp 只对注册工具分发）。
2. **🟡 design 架构段 vs 实施边界矛盾**（cu_input_method 直连 Win32 vs 经 screen-tools）：design 先写了理想形态（brain-link 内直测），实施边界因 module-boundary 改链路，两段没对齐。**教训：design 的架构段/时序图/实施边界三段必须同源**（实施边界为准），写完自查一遍。
3. **🟡 cu_observe 缺必填校验**（与 cu_act 不对称）：新通道只查白名单直接透传，缺参静默走引擎默认值——大脑拿非预期感知。**教训：同一引擎的两个通道（行动/观察）参数校验必须同源**（复用 getScreenToolSchema）。

## 决策同步

- spec/design/plan 决策「小脑工具面 13→14」对齐（🔴 修复）；design 三段统一到实施边界（🟡 修复）

## 坑记录 + 预防分流

- 坑 96（2026-08-15）：**跨服务工具路由的暴露面约束**——新工具若需经 http-mcp 被外部路由，必须进对应服务注册面（EXPOSED_TOOL_NAMES），否则 unknown tool；spec Out of Scope 不能写"面不变"当实际要加。**预防**：📖 spec 阶段核对"新工具是否要进暴露面"（http-mcp 只对注册工具分发）；🔒 无法静态检查（跨服务语义）
- 坑 97（2026-08-15）：**design 三段不同源**（架构/时序/实施边界）——实施边界因模块红线改链路，架构段没同步 = 文档腐化。**预防**：📖 design 写完自查三段一致（实施边界为准）；审查兜底（本次即审查抓出）

## 验证

- brain-link 32 + screen-tools 37 + screen-mcp-ffi 4 全绿；check --strict EXIT=0；verify EXIT=0
- npm test 唯一失败 = transport-openhands WS 重连 flaky（未在改动集，预存在，复跑通过）

## 结论

plan 56 达成验收标准：cu_observe 只读通道（感知类 6 工具同步返回，操作类拒绝）+ cu_input_method 输入法检测（毫秒级零 OCR）——大脑边看边做，根治"盲切输入法"。大脑工具面 5→7。待端到端复测验证实际效果（大脑输入前 cu_input_method 查状态）。

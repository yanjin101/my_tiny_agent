# 任务实例：大脑只读观察工具（眼睛）——brain-link 加只读感知通道

> 创建日期: 2026-08-15 04:30
> 场景: 端到端复测（plan 55 渐进式验证）暴露——大脑决策是"盲操作后靠结果反推"（输入法没切英文、输入路径不先确认、切了不确认是否成功又切回中文）。根因 = 大脑没有"眼睛"（同步观察通道）：当前观察只能经 cu_act screen_perceive → brain-link 执行 → hook 注入（异步，等小脑动作+注入返回），无法边看边做。用户拍板：**给大脑装和小脑一样的眼睛**——小脑能看的大脑也能看。

## 当前阶段

- Spec（待写）→ Design → Plan → Implement → Test → Verify

## 本任务判据/验收要点

1. **brain-link 加只读观察通道**（大脑直接查，不经 cu_act→注入异步链路）——同步观察小脑行动
2. **感知类工具全集给大脑**（用户拍板"小脑能看的大脑也能看"）：screen_perceive / screen_perceive_region / screen_window_title / screen_windows_list / screen_screen_size
3. **操作类仍只小脑**（用户确认边界）：click / type / hotkey / act / scroll / layout 仍走 cu_act——大脑只决策不下手
4. **输入法检测**：大脑自己看（GetKeyboardLayout 确定性检测，毫秒级零 OCR）
5. check --strict / npm test / npm run verify 全绿

## 关键决策/上下文（防压缩丢失）

- 问题根因（复测实证）：大脑盲操作——输入前不确认输入法状态、切了不确认、又切回中文；观察只能经 cu_act→注入（异步滞后）
- 用户拍板（2026-08-15）：① 给大脑装眼睛（只读观察）② "小脑能看的大脑也能看"（感知类全给大脑）③ 操作类仍只小脑（cu_act）④ 输入法检测大脑自己看（不绕小脑）
- screen-mcp 不依赖 LLM（本地 onnxruntime 推理 + Win32 FFI）——只读感知是确定性工程，可放心给大脑
- 原项目裁决：OCR 错别字 LLM 后校验成本高不做（走词表/一致性确定性路线）——本任务不含 LLM 纠偏
- 复用落点：brain-link 已有 callScreenToolHttp（http JSON-RPC 连 screen-tools 8123）+ ffi.ts koffi（Win32）

## 待确认项

- 观察工具形态（单工具 cu_observe 参数分流 vs 按工具分开）——spec 讨论定

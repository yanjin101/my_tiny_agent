# Hook: 规范合规自检

> 创建日期: 2026-08-02 09:45
> 场景: 双端兼容 hook——kimi-code 端（UserPromptSubmit/Stop 引擎事件）与 mypi 端（compat 映射层驱动）检查项目规范合规，一份 handler 两端用

## On
UserPromptSubmit
Stop

## Observe
检查项目结构规范合规（纯本地规则，无 LLM 依赖）：
1. dev-workflows/ 是否存在、四个标准工作流文件是否完整
2. 有代码变更时今日是否有 postmortem（audits/）
3. AGENTS.md 目录树与根目录实际结构是否一致
4. 近期（1 小时）designs/specs/research 是否有产出

mypi 端 observe-only：UserPromptSubmit → 信息提示；Stop → 审计记录（不阻断）。
kimi-code 端：UserPromptSubmit → 信息提示；Stop → 严重问题时 exit 2 阻断（引擎能力）。

## SideEffect
- mypi 端（handler.mjs 被动态 import，经 compat 层驱动）：stdout 输出提示 JSON / 审计 JSON，不 exit
- kimi-code 端（node handler.mjs 拉起读 stdin）：stdout 提示 JSON；Stop 阻断写 stderr + exit 2
- 只读项目目录；不修改任何文件；失败仅记录，不影响两端运行

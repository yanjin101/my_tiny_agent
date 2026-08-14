# 开发实例：judge-engine 绝对路径支持（跨盘 --instance 假阴性修复）

> 创建日期: 2026-08-14 14:00
> 场景: plan 50 遗留局限——`--instance` 传**跨盘绝对路径**（如 cwd=D 盘 + 实例在 C 盘 Temp）时，`{instance_file}` 替换出的判据路径经 `toJudgePath` 相对化失败（`path.relative` 跨盘返回绝对路径），file 判据假阴性"文件不存在"。彻底解 = judge-engine 的 file/grep 判据支持绝对路径（不再强 join(cwd, path)）。**本任务用强制 workflow 机制真实走一遍**（验证 plan 48/49/50 全链路）。

## 当前阶段

Orient（实例化）→ **Spec** → Design → Plan → Implement（委托 coder）→ Test → Verify

## 任务定位（一句话）

judge-engine 的 file/grep 判据支持绝对路径：判据 path 已是绝对路径时不再 `join(cwd, path)`（join 会把「cwd + 绝对路径」拼错），直接用绝对路径判定——修复 `--instance` 跨盘绝对路径的假阴性，同时撤销 plan 50 的 toJudgePath 相对化变通（不再需要）。

## 关键决策/上下文（现状 + 拍板，勿重开）

- **plan 50 遗留（devlog 登记）**：跨盘绝对路径 --instance + file 判据假阴性——toJudgePath 相对化只解决同盘，跨盘 `path.relative` 返回绝对路径仍假阴性；彻底解需 judge-engine 支持绝对路径判据（当时超任务边界未改 judge-engine）
- **强制 workflow（plan 48/49/50 拍板）**：本任务每阶段跑 `workflow run --file develop --step <阶段> --instance <实例文件>`——self 门禁判据 + implement 委派 coder + verify 全链路真实验证
- **现状**：judge-engine.ts file/grep 分支 `join(base, judge.path)`——绝对路径也被 join 拼接

## 本任务判据/验收要点（初步，Spec 定）

1. judge-engine file/grep 判据：path 绝对 → 直接用（不 join）；相对 → join(cwd, path)（现状）
2. 撤销 plan 50 toJudgePath 相对化变通（不再需要——judge-engine 已支持绝对路径）
3. `--instance` 跨盘绝对路径 + file 判据 → 正常判定（假阴性消失）
4. verify 全绿 + check --strict 全绿 + 对抗式审查 + postmortem

## 待确认项（Spec 阶段对齐，方向决策——勿自行拍板）

- [ ] 绝对路径判定：`isAbsolute`（node:path）判定 file/grep 判据 path——绝对直接用 / 相对 join
- [ ] toJudgePath 撤销范围：executor 的 toJudgePath 是否整体删除（judge-engine 支持后不再需要相对化）
- [ ] 影响面：workflow executor 的 {instance_file} 替换 + judge-engine file/grep 分支 + 相关测试

## 参考

- judge-engine file/grep 分支：`src/workflow/judge-engine.ts` :100-137（join(base, path)）
- plan 50 toJudgePath：`src/workflow/workflow-executor.ts`（绝对 → 相对 cwd 变通）
- devlog 跨盘局限：`src/workflow/devlog.md` plan 50 坑（win32 join 假阴性）

# Plan: 60-brain-recall — 记忆机制 P0：cu_recall 决策前按需召回

> 创建日期: 2026-08-15 07:45
> 场景: 大脑记忆读写闭环缺失（cu_save_* 写无读工具）——补 cu_recall 决策前按需召回。用户 P0 定义："把'写的经验'变成'能按需用的知识'"。
> 状态：已完成（2026-08-15 收尾——实施 + 审查 + postmortem + verify 全绿）
> 关联 spec: `project_develop_docs/specs/computer-use/brain-recall.md`
> 关联 design: `project_develop_docs/designs/computer-use/brain-recall.md`
> Blocked by: 无——可立即开工

## 变更范围

- **新增/修改文件**：
  - `src/openhands-tools/brain-save-mcp.ts`——TOOLS + cu_recall（第 4 工具）+ handleCall case + recallMemory 实现
  - `src/openhands-tools/brain-save-mcp.test.ts`——cu_recall 用例
  - `src/openhands-tools/README.md` + `agent.md`——brain-save 工具 3→4
- **不改动**：cu_save_* 写工具、brain-link、e2e-mcp、engram（P1 独立）、goalMemoryRoot 路径约定

## 验收标准（必填，可验证）

- [x] cu_recall 读 pitfalls + workflow（指定 goalKey），keywords 子串筛选（测试断言：坑 98 + workflow-1 命中"输入法"）
- [x] 无 keywords 返回全部；不指定 goalKey 跨 goal 读 pitfalls（测试断言：e2e-a + e2e-b）
- [x] 路径穿越拒绝（assertGoalKey 拦截 .. / 路径分隔符——测试断言匹配实际错误）
- [x] 无命中/目录不存在 → {ok:true, hits:[], count:0}（不报错——测试断言空记忆）
- [x] brain-save-mcp 测试 12 全绿；npm run check --strict EXIT=0 / npm test 全绿 / verify EXIT=0
- [x] 无新依赖（node:fs 已有）、无 screen-mcp import 违规（module-boundaries）

## 完成 checklist（收尾必做，check 强制——状态"已完成"必须全勾）

- [x] 决策变更已同步 spec（决策表/成功标准——cu_recall 形态/落点/子串筛选/跨 goal 读）
- [x] 对抗式审查已执行（审查报告落盘 `audits/2026-08-15-brain-recall-review.md`——无 🔴，结论回填）
- [x] postmortem 已落盘 audits/（`audits/2026-08-15-brain-recall-postmortem.md`——复盘与审查成对）
- [x] 文档三件套一致（spec/design/plan）/ 模块 README 同步（brain-save 工具 3→4）/ AGENTS.md 结构树（无模块新增）

## 前置条件

- [x] spec 已确认（2026-08-15 用户 P0 定义）
- [x] design 已确认（2026-08-15）

## 分步执行

### Step 1: cu_recall 工具 + 实现
- 文件：`src/openhands-tools/brain-save-mcp.ts`
- 改动：① TOOLS 加 cu_recall（goalKey?/keywords? 可选参数，description 注明子串筛选不引 RAG）② handleCall 加 case ③ recallMemory 实现——读 {root}/{goalKey}/pitfalls.md + workflow-*.md；不指定 goalKey 遍历 {root}/*/pitfalls.md；keywords 子串筛选；joinSafe 防穿越；无命中空返回
- 验证：brain-save-mcp.test.ts 用例
- 回滚：git revert

### Step 2: 测试补全
- 文件：`src/openhands-tools/brain-save-mcp.test.ts`
- 改动：5 组用例（指定 goalKey+keywords 筛选 / 无 keywords 全部 / 跨 goal / 路径穿越拒绝 / 无命中空）
- 验证：`npx tsx src/test/run-all.ts --only brain-save`（或对应 --only 名）
- 回滚：git revert

### Step 3: 文档同步 + 验证 + 提交
- 文件：`src/openhands-tools/README.md` + `agent.md`（brain-save 3→4）
- 改动：README/agent.md 工具表 + cu_recall；agent.md 接口规范
- 验证：`npm run check -- --strict` + `npm test` + `npm run verify` 全绿；实机 cu_recall（如有大脑闭环可测）
- 回滚：git revert

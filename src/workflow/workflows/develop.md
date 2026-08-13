---
name: develop
description: 开发流程（阶段化可执行）——orient/design/test/verify = self 纯门禁（主 agent 步骤）+ implement = delegate 委派 coder；确定性判据 + 分支路由（develop-workflow skill 的可执行化投影）
---

# workflow: develop

> 把 develop-workflow skill 的五个阶段声明化：orient/design/test/verify = 主 agent 步骤（self 纯门禁——
> 主 agent 干完跑判据验证，不委派），implement = 委派 capability 服务（coder profile）执行；
> 判据（确定性为主）验证产物后推进。知识源（skill 阶段文件）保留，本声明是可执行化投影。

## step: orient

- type: self
- task: 开发任务实例化——先认领 plan（状态行"待实施"→"进行中"），生成聚焦执行依据文件到 project_develop_docs/instance_workflow/develop/{slug}.md（当前阶段 + 判据/验收要点 + 关键决策/上下文）；进目标模块先读 agent.md（无则先补再开发）；按委托决策表判定委托还是自干（新模块/独立子模块必须委托 coder）
  # plan 45：任务实例文件（plan 路径/实例上下文）由 run --instance 注入本步 task（inputs 只声明稳定业务文件，不硬编码 plan 编号）
- judge: file: {instance_file}
  # plan 50：orient 判据 slug 化——{instance_file} 替换为 run --instance 传的实例文件路径（替代硬编码 workflow-orchestration.md；变量未绑定 fail-loud 报 INVALID_DECLARATION）
- pass → next(design) / fail → retry(1) → abort

## step: design

- type: self
- task: 写 spec/design 文档——spec = 结论不是讨论（功能范围 + 核心决策登记含用户拍板引用 + 测试接缝 + 决策过程）；design = 目标终态无噪音（必须含 mermaid 架构图 + 时序图 + 类型先行）；模块 README 必含三节（placement tree / 暴露端点白名单 / 模块间接线）；写完文档立即跑 npm run check -- --strict 验证（不是写完代码）
- inputs: [project_develop_docs/specs/template.md, project_develop_docs/designs/template.md]   # plan 45：本步要读的稳定业务文件（文档模板——声明式接线，内容/路径注入 task）
- judge: cmd: npm run check -- --strict
- pass → next(implement) / fail → abort

## step: implement

- type: delegate
- capability: coder
- task: 按 plan 分步实现——coder 只改代码文件（.ts/.js/.json 等非 .md），文档改动列交付报告清单回报主 agent；错误处理必须有明确错误码（ERR_XXX）；避免硬编码路径；模块先写 types.ts 再写实现；不碰任务书范围外的代码（模块依赖红线 module-boundaries check 强制）
  # plan 45：具体 plan 文件路径由 --instance 实例文件携带（inputs 不硬编码 plan 编号）
- judge: cmd: npm run typecheck
- pass → next(test) / fail → retry(1) → abort

## step: test

- type: self
- task: 写测试并跑通——测试串行模式（{name, fn} 注册 + 末尾逐 await，禁止 Promise.all 交错竞态）；经生产入口解析被测系统（不 new 绕过接线，依赖经注入点提供替身）；单测输入用真实运行时形态；测试中发现被测代码 bug → 退出测试流程走 bug-fix-workflow（禁止顺手修）；测试输出不接管道（test-guard 拦截）
  # plan 45：测试相关文件路径由 --instance 实例文件携带（inputs 不硬编码）
- judge: cmd: npm test
- judge-timeout-ms: 300000
- pass → next(verify) / fail → retry(1) → abort

## step: verify

- type: self
- task: 全量验证 + 收尾——闭环验证检查所有原始目标（不只最后改的那个）；npm run verify 全绿（typecheck + test + check -- --strict + 解耦断言）；git diff --stat 核对改动范围 vs plan 变更范围（结果进交付汇报）；坑讨论即时落盘 devlogs；验证不过不提交
  # plan 45：验证判据/验收文件路径由 --instance 实例文件携带（inputs 不硬编码）
- judge: cmd: npm run verify
- judge-timeout-ms: 300000
- pass → done / fail → abort

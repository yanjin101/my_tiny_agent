# Stage 4 — Test（测试：Resolve SUT + 测试面 + bug 分流）

> 本阶段回答：怎么测？——经生产入口解析被测系统（不 new 绕过接线），测试面分层，发现被测代码 bug 退出走 bug-fix-workflow。
> **推进（workflow 强制）**：本阶段干完跑 `workflow run --file develop --step test --instance <实例文件路径>`——self 门禁判据（cmd: npm test），不绿不前进（bug 分流见本文件细则）。本文件是知识细则（怎么写测试），推进走 workflow。

## Resolve SUT（对齐 kimi-code test.md「Resolve SUT in tests」）

> **核心原则**：**通过生产路径解析被测系统**——经生产入口/工厂启动，依赖经注入点提供测试替身；**不 `new` 生产服务绕过接线**。本项目无 DI 容器，等价物 = 生产入口工厂 + 构造注入点。

- **通过生产入口解析 SUT**：如 brain-link 用 `startBrainLinkServer({input, output})`（生产工厂）而非 `new BrainLinkServer`；e2e-mcp 用 `handleCall` + `setClientFactory(mock)`（生产分发 + 依赖注入点）
- **依赖注入点 = 构造参数/env**：测试注入临时目录/替身，对应生产 env（如 brain-save 的 `goalMemoryRoot` 注入临时目录，对应生产 `GOAL_MEMORY_ROOT`）——测"接线后的行为"，不测"孤立类"
- **纯函数可直接调用**：无依赖的判定函数可直接构造——但**协议层/分发层必须走生产入口**（stdio PairIO / handleCall）
- **测试面**：单元（纯函数判定）+ 协议层（生产入口 + PairIO 走完整链路）+ 双端等价（生成产物行为校验）——**单测要能抓"真实形态失效"**（测试输入用真实运行时形态，不只接口形态）

## 测试中发现 bug → 退出测试流程（禁止顺手修）

测试判据红/行为异常/环境报错 = 被测代码 bug 或环境问题 → **立即停止测试 workflow** → 走 `bug-fix-workflow`（复现→定位→最小修复→回归→防复发）→ 修完回归后再重进测试。**测试流程内只允许修测试脚本自身的问题**（判据写错/断言 bug/测试前置准备），不允许顺手改被测代码——测试与修 bug 的边界在"改动对象"（测试脚本 vs 被测代码），不在"改动大小"。

## Red lines (this stage)

1. 测试不 new 生产服务绕过接线——经生产入口解析 SUT，注入点给替身（纯函数判定除外）
2. 测试中发现被测代码 bug → 退出测试流程走 bug-fix-workflow，禁止顺手修
3. 单测输入用真实运行时形态（抓"真实形态失效"），不只接口形态
4. 测试串行模式（`{name, fn}` 注册 + 末尾逐测试 await）——立即入队 + Promise.all 会交错竞态
5. 测试输出重定向日志再读（test-guard 拦管道）；等待/观测类操作后台 task，禁止前台 sleep 阻塞

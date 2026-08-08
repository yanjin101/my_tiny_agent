---
name: test
description: mypi 测试编写与审查规则。契约测试（test the contract, not the implementation）+ CCCR 质量门。当编写测试、修改测试、审查测试质量、或回答如何写好单个测试时使用。
type: prompt
whenToUse: 编写或修改测试、审查现有测试质量、被问到如何写好一个测试时。
---

# Tests — 编写与审查

每条测试规则都在操作化一个原则：**测试契约/职责，而非实现**。这是单个 `it` 的写法，也是审查单个 `it` 的 lens。

---

## 双模式，一套规则

- **Write 模式** — 写测试。用下面的规则产出。
- **Review 模式** — 审查现有测试或测试 diff。把同样规则当清单核对，每条违规报 `file:line` + 违反的规则 + 修法。

两种模式规则相同，只是姿态不同（产出 vs 审计）。

## 测试契约，而非实现

- 通过系统**公开控制面**驱动，断言**可观察效果**（返回值、持久化状态、发出的事件、注入的消息），绝不看源码细节
- 通过契约解析协作者——接口加其标识符，而非绑定具体实现的模块
- 不为测试摸私有字段或加后门。如果需要，是 seam 错了——修设计，不是修测试

## 一个 it 一个行为

每个 `it` 只覆盖一个职责/场景。名字需要 "and" 就拆。

```ts
it('returns 401 when the caller is unauthorized', ...);
it('advances the cursor and does not double-fire on a repeat tick', ...);
```

## 命名与结构

- `describe('<slice> (<responsibilities>)'` — 命名**职责**，不是类
- `it(...)` 读作句子，但必须编码三要素：**行为/方法 + 状态或条件 + 预期结果**：`it('<behavior> when <condition>, <outcome>')`。`does X when Y` 没有结果，失败时无法有用
  - 用空格，不用 Java 式 `method_state_outcome` 下划线（那个约定只因 Java 测试方法不能含空格）
  - 好：`it('returns 401 when the caller is unauthorized')`
  - 坏：`it('works')` · `it('handles auth correctly')` — 无条件无结果
- Arrange / Act / Assert。`// Given` `// When` `// Then` 有助于阅读时可用，平凡测试不要机械粘贴

## 搭小 rig

多个测试共享 setup 时，写工厂（`rig()`、`createHost()`）返回**测试所需的最小表面**。测试够用即可，不重建世界。rig 保持笨：只接线，不断言。

## 只 stub 真正的外部边界

默认用生产接线方式的真实协作者。stub **最小缝**，只对真正外部的：
- 远程/模型/服务边界 — spy 契约方法（接口），捕获系统穿过它发送的内容。不起真实外部物
- 网络/跨进程边界 — 在边界 stub，不 stub 内部
- 时间、定时器、抖动 — 用系统暴露的文档化旋钮（env、注入的 clock、手动 tick）。**不用 fake timers 或真实 setTimeout 驱动时间**
- env/配置旋钮通常在启动时快照 — 在构建被测系统**之前**设置，`afterEach` 恢复

## DAMP，且因果相邻

- DAMP 优先于 DRY：断言用**字面期望值**；不用被测代码同一逻辑重算期望
- 关键前置条件放 `it` 内（或其 rig），读者能看到因果相邻。`beforeEach` 留给横切管线（env 快照、清理），不藏场景 setup

```ts
// 好 — 期望值是读者能核对的字面量
expect(discount).toBe(15);
// 坏 — 重推期望，镜像实现
expect(discount).toBe(price * rate);
```

## 只断言相关项

断言证明契约的效果。用 matcher/部分对象匹配忽略偶然字段。不断言内部计数器、调用顺序、用户不可依赖的形状。

## 隔离与清理（无 flakes）

每个测试 hermetic、顺序无关。`afterEach`：
- 恢复每个 mock/spy
- 恢复动过的每个 env（`beforeEach` 快照）
- 销毁 host/容器并重置引用

不依赖墙钟时间、运行顺序、残留磁盘状态 — 持久化状态时给每个场景独立身份/工作区。

## 质量门：CCCR

完成前逐条核对：
- **Clarity** — 陌生人仅凭失败消息能说出什么坏了
- **Completeness** — 覆盖职责的成功、错误、边界路径
- **Conciseness** — 无重复或臆测用例；一个 `it` 一个场景
- **Resilience** — 内部重构后测试不改仍通过（因为断言契约，不测实现）

## 文件头场景说明

每个测试文件开头加简短头注释：**场景**、**断言的职责**、**接线**（哪些协作者真实 vs 唯一的 stub 边界）、如何运行。

## Review 模式 — 审计现有测试

把上面规则当清单对范围内每个测试核对。每条命中报 `file:line` + 违反的规则 + 修法；不主动重写除非被要求。以契约问题开头：*这个测试证明了什么可观察行为，重构后还能活吗？*

按序检查：
1. **契约而非实现** — 断言可观察效果，不摸私有字段/调用顺序/内部形状
2. **一个 it 一个行为** — 名字含行为+条件+结果；名字有 "and" 该拆
3. **边界纪律** — 只 stub 真外部缝；时间用文档化旋钮，不用 fake timers/真实 setTimeout
4. **DAMP 期望** — 期望值是字面量，不是被测代码逻辑重推
5. **隔离** — mock/spy/env/host 在 afterEach 恢复；无墙钟/顺序/残留磁盘依赖
6. **CCCR 通读** — Clarity、Completeness（成功/错误/边界）、Conciseness、Resilience

报告为证据 + 修法，如："`foo.test.ts:42` 断言 `service.internalMap`（实现）— 改为断言返回值。" 测试通过此 lens 就简单说明；某规则沉默 = 该规则成立。

## 快速清单（write & review）

- 通过契约解析；无具体实现 import
- 一个 it 一个行为；名字含行为+条件+结果；AAA
- 只 stub 真外部缝；时间用旋钮，不用 fake timers
- 字面期望；只断言相关项
- mock/env/host 在 afterEach 恢复；hermetic，无 flakes
- CCCR 通读完成

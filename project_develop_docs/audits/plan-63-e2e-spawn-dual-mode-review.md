# 审查报告：plan 63 e2e_spawn 双模式（reuse/new）

> 创建日期: 2026-08-15 10:05
> 场景: plan 63（e2e-spawn-dual-mode）对抗式审查——openhandstools-reviewer 审查工作区未提交改动（e2e-mcp.ts/types.ts/e2e-mcp.test.ts + 文档）
> 审查方式: git diff + 机制核对（commands.ts run() 复用逻辑/state.ts 空目录 initialSnapshot/brain-link hook 读共享文件）+ --only e2e-mcp 测试验证

## 结论

- 🔴 阻塞违规：**无**
- 🟡 建议违规：3 项（W1 mode 非法值静默降级 / W2 README 未同步 / W3 资源累积）——W1/W2 已修复，W3 登记 plan 遗留
- 💭 小问题：4 项（N1 类型过窄 / N2 design 签名陈旧 / N3 唯一性理论 flaky / N4 注释冗余）——N2 随 W2 一并处理

## 发现明细

### 🟡-1 mode 非法值静默降级 reuse（已修复）
- `e2e-mcp.ts:325` 原 `args.mode === "new" ? "new" : "reuse"`——非法值（"New"/"fresh"）静默降级 reuse，正对坑 100 目的打脸（用户以为干净会话实际复用污染）
- jsonSchemaToZodShape 全参数 z.any()，enum 不到校验层（模块既有模式）
- 修复：显式三分支 + 非法 throw（对齐 e2e_intervene 未知 action 先例）+ 测试断言

### 🟡-2 README 未同步 mode 参数（已修复）
- `src/openhands-tools/README.md:76` e2e_spawn 参数表缺 mode?——外部认知文档与实现脱节
- 修复：补 `mode?`（reuse/new，默认 reuse）

### 🟡-3 new 模式资源累积（登记 plan 遗留）
- 每次 new spawn 生成唯一目录（engine.state + facts）永不清除 → 磁盘膨胀
- 旧 client transport 从不 close → 连接对象累积
- spec 明示 out-of-scope（"旧会话清理策略另议"），登记 plan 64 候选

## 合规确认（做对的）

1. 缺省行为零变化：mode 缺省 → brainStateDirReuse() = 旧 brainStateDir() 精确同路径
2. 共享路径测试高质量：断言文件在 + sessionId 对 + 路径不含唯一子目录——正面证明唯一化对象是 client stateDir 非共享文件
3. sessionNew/reuse 对比测试用真实 createOpenHandsClient + mock transport——机制级验证非空转
4. stateDir 注入接缝沿用（setStateDir 临时目录 + 恢复），零污染真实 ENV.stateDir
5. mode 路由测试三连断言（new 唯一/缺省固定/显式 reuse 固定）完整覆盖三分支

## 验证（修复后）

- `npm run verify` EXIT=0（typecheck + 全量测试 + check 25 项）
- e2e-mcp 38/38（含 W1 非法 mode throw 断言）、transport-openhands 25/25（单独重跑）
- workflow test/verify 门禁 EXIT=0

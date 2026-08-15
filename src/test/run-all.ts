// =============================================================================
// 测试：my_tiny_agent 核心测试（agent 核心接口移植自 mypi-agent-core，参考源 = MYPI_REF）
// 运行：npx tsx --import ./src/bin/register-raw-text-loader.mjs src/test/run-all.ts
// =============================================================================

async function runAll() {
  const start = Date.now();
  // 全局超时兜底（test-guard）：测试脚本若存在挂点（如 fetch 无超时/无限等待），
  // 120s 强制退出并报错，避免无限阻塞（阻塞式跑测试问题的代码层兜底）
  const watchdog = setTimeout(() => {
    console.error(`\n❌ 测试超时（>120s），疑似脚本挂点。请检查测试内是否有无限等待/无超时网络请求。`);
    process.exit(1);
  }, 120_000);
  watchdog.unref();

  // --only <name>：聚焦单模块测试（子串匹配模块名，如 screen-tools）。
  // 用于移植/修改单个模块时的快速验证；不传 = 全量（npm test 默认路径）。
  const onlyIdx = process.argv.indexOf("--only");
  const onlyFilter = onlyIdx !== -1 && process.argv[onlyIdx + 1] ? process.argv[onlyIdx + 1] : "";
  if (onlyFilter) {
    let matched = false;
    const runOnly = async (name: string, path: string, fn: string) => {
      if (!name.includes(onlyFilter)) return;
      matched = true;
      const m = await import(path);
      await m[fn]();
      console.log(`\n\x1b[34m--only ${onlyFilter} 聚焦测试完成\x1b[0m`);
      clearTimeout(watchdog);
      // 不强制 process.exit：测试跑完（server 已 close）事件循环自然退出——强制 exit 在
      // 异步连接拆除中触发 Windows libuv 断言崩溃（openhands-mcp service 审查 🔴-1）。
      process.exitCode = 0;
    };
    // 各模块测试（注册顺序与下方全量一致；命中即执行后退出）
    await runOnly("config", "./config.test.ts", "run");
    await runOnly("tools", "./tools.test.ts", "run");
    await runOnly("compaction", "./compaction.test.ts", "run");
    await runOnly("parser", "./parser.test.ts", "run");
    await runOnly("agent", "./agent.test.ts", "run");
    await runOnly("memory-integration", "./memory-integration.test.ts", "run");
    await runOnly("state-update", "./state-update.test.ts", "run");
    await runOnly("mcp-client", "../tools/builtins/mcp/mcp-client.test.ts", "runMcpClientTests");
    await runOnly("cli-harness", "../cli-harness/types.test.ts", "run");
    await runOnly("hooks", "../hooks/hooks.test.ts", "run");
    await runOnly("agent-profiles", "../agent-profiles/agent-profiles.test.ts", "run");
    await runOnly("computer-use", "../tools/builtins/computer-use/computer-use.test.ts", "run");
    await runOnly("agent-store", "../memory/agent-store.test.ts", "run");
    await runOnly("engram-store", "../memory/engram-store.test.ts", "run");
    await runOnly("slash-commands", "../slash-commands.test.ts", "run");
    await runOnly("openhands-client", "../openhands-client/openhands-client.test.ts", "run");
    await runOnly("transport-openhands", "../openhands-client/transport-openhands.test.ts", "run");
    await runOnly("tool-state-tracker", "../openhands-client/tool-state-tracker.test.ts", "run");
    await runOnly("approval-gate", "../openhands-client/approval-gate.test.ts", "run");
    await runOnly("trace-recorder", "../openhands-client/trace-recorder.test.ts", "run");
    await runOnly("run-subagent", "../openhands-client/run-subagent.test.ts", "run");
    await runOnly("openhands-mcp", "../openhands-mcp/openhands-mcp.test.ts", "run");
    await runOnly("judge", "../openhands-mcp/commands/judge.test.ts", "run");
    await runOnly("http-server", "../openhands-mcp/http-server.test.ts", "run");
    await runOnly("brain-link", "../openhands-tools/brain-link.test.ts", "run");
    await runOnly("brain-save", "../openhands-tools/brain-save-mcp.test.ts", "run");
    await runOnly("e2e-mcp", "../openhands-tools/e2e-mcp.test.ts", "run");
    await runOnly("followup", "../openhands-mcp/commands/followup.test.ts", "run");
    await runOnly("brain-inject", "../openhands-tools/brain-inject.test.ts", "run");
    await runOnly("capability-runtime", "../capability/runtime/runtime.test.ts", "run");
    await runOnly("capability", "../capability/capability.test.ts", "run");
    await runOnly("workflow", "../workflow/workflow.test.ts", "run");
    await runOnly("develop-service", "../develop-service/develop-service.test.ts", "run");
    await runOnly("judge-service", "../judge-service/judge-service.test.ts", "run");
    await runOnly("ocr", "../ocr/ocr.test.ts", "run");
    await runOnly("win-ocr", "../ocr/win-ocr.test.ts", "run");
    await runOnly("screen-tools", "../screen-tools/screen-tools.test.ts", "run");
    await runOnly("screen-mcp-ffi", "../screen-mcp/src/win32/ffi.test.ts", "run"); // plan 56：Win32 FFI 输入法检测（mock LCID 判定）
    await runOnly("layout-norm", "../screen-mcp/src/layout-norm.test.ts", "run");
    await runOnly("type-delay", "../screen-mcp/src/type-delay.test.ts", "run");
    await runOnly("hotkey-parse", "../screen-mcp/src/hotkey-parse.test.ts", "run"); // plan 57：hotkey 纯修饰键解析（纯函数）
    await runOnly("yolo", "../screen-mcp/src/vision/yolo.test.ts", "run"); // plan 59：YOLO 图标检测纯函数（letterbox/decode/nms——零真实模型）
    await runOnly("screen-mcp-types", "../screen-mcp/src/types.test.ts", "run"); // plan 61：工具 schema 选型提示断言
    await runOnly("screen-mcp-server", "../screen-mcp/src/mcp-server.test.ts", "run"); // plan 62：click 双击分支断言（mock ffi）
    await runOnly("session-start-env", "../../.agents/hooks/session-start-env/handler.test.ts", "run");
    await runOnly("service", "../../built-in-cli/service/service.test.ts", "run");
    await runOnly("trace", "../../built-in-cli/trace/trace.test.ts", "run");
    await runOnly("browser-test", "../../built-in-cli/browser-test/browser-test.test.ts", "run");
    // 命中即停（不跑全量段）；未命中 → exitCode 1 + 自然退出（不强制 exit）
    if (!matched) {
      console.error(`\n⚠️ --only ${onlyFilter} 未命中任何已注册模块（对照上方模块名）`);
      clearTimeout(watchdog);
      process.exitCode = 1;
    }
    return;
  }

  console.log(`\n\x1b[34m========================================`);
  console.log(`  my_tiny_agent 测试套件（核心）`);
  console.log(`========================================\x1b[0m`);

  // 核心测试（src/test/ 内，与源码同树）
  await import("./config.test.ts");
  const tools = await import("./tools.test.ts");
  await tools.run();
  const comp = await import("./compaction.test.ts");
  await comp.run();
  await import("./parser.test.ts");
  await import("./agent.test.ts");
  const memoryIntTest = await import("./memory-integration.test.ts");
  await memoryIntTest.run();
  const stateUpdateTest = await import("./state-update.test.ts");
  await stateUpdateTest.run();

  // src/ 内测试（相对本文件 src/test/ 上溯）
  const mcpTest = await import("../tools/builtins/mcp/mcp-client.test.ts");
  await mcpTest.runMcpClientTests();
  const harnessTest = await import("../cli-harness/types.test.ts");
  await harnessTest.run();
  const hooksTest = await import("../hooks/hooks.test.ts");
  await hooksTest.run();
  const profileTest = await import("../agent-profiles/agent-profiles.test.ts");
  await profileTest.run();
  const goalControlToolTest = await import("../tools/builtins/computer-use/computer-use.test.ts");
  await goalControlToolTest.run();
  const agentStoreTest = await import("../memory/agent-store.test.ts");
  await agentStoreTest.run();
  const engramTest = await import("../memory/engram-store.test.ts");
  await engramTest.run();
  const slashTest = await import("../slash-commands.test.ts");
  await slashTest.run();

  // openhands-client 核心测试（OpenHands 消费层，02 移植）
  const openhandsTest = await import("../openhands-client/openhands-client.test.ts");
  await openhandsTest.run();
  const openhandsTransportTest = await import("../openhands-client/transport-openhands.test.ts");
  await openhandsTransportTest.run();
  const toolStateTrackerTest = await import("../openhands-client/tool-state-tracker.test.ts");
  await toolStateTrackerTest.run();
  const approvalGateTest = await import("../openhands-client/approval-gate.test.ts");
  await approvalGateTest.run();
  const traceRecorderTest = await import("../openhands-client/trace-recorder.test.ts");
  await traceRecorderTest.run();
  const runSubagentTest = await import("../openhands-client/run-subagent.test.ts");
  await runSubagentTest.run();

  // openhands-mcp 控制面 CLI 测试（首个消费方，04 移植）
  const openhandsCliTest = await import("../openhands-mcp/openhands-mcp.test.ts");
  await openhandsCliTest.run();

  // judge 验证命令测试（plan 20）
  const judgeTest = await import("../openhands-mcp/commands/judge.test.ts");
  await judgeTest.run();

  // openhands-mcp HTTP JSON API 测试（plan 27 service 形态）
  const httpServerTest = await import("../openhands-mcp/http-server.test.ts");
  await httpServerTest.run();

  // openhands-tools 工具面测试（第三个消费方，06 移植）
  const brainLinkTest = await import("../openhands-tools/brain-link.test.ts");
  await brainLinkTest.run();
  const brainSaveTest = await import("../openhands-tools/brain-save-mcp.test.ts");
  await brainSaveTest.run();
  const e2eMcpTest = await import("../openhands-tools/e2e-mcp.test.ts");
  await e2eMcpTest.run();

  // followup 委派命令测试（plan 27 从 openhands-tools/steer-mcp 移入 openhands-mcp 内部托管；steer→followup 改名）
  const followupTest = await import("../openhands-mcp/commands/followup.test.ts");
  await followupTest.run();

  // brain-inject 共享注入底层测试（plan 53 Step 16——busy 保护 + run 两态；旧 steer 已归档，steer 由 e2e_steer 替代）
  const brainInjectTest = await import("../openhands-tools/brain-inject.test.ts");
  await brainInjectTest.run();

  // capability runtime 测试（原 agent-gateway 迁入，plan 44：声明加载 + kimi provider 三路径）
  const capabilityRuntimeTest = await import("../capability/runtime/runtime.test.ts");
  await capabilityRuntimeTest.run();

  // capability 服务测试（plan 44 Step 3：cordis ctx 装配 + list/load/delegate + 消费插件 inject 闭环）
  const capabilityTest = await import("../capability/capability.test.ts");
  await capabilityTest.run();

  // workflow 编排层测试（plan 43 Step 2-5：声明解析 + 判据四类型 + 分支路由 + CLI 契约）
  const workflowTest = await import("../workflow/workflow.test.ts");
  await workflowTest.run();

  // develop-service 服务测试（plan 46：ctx.develop 服务注册/run/stage/list/共存/CLI 装配）
  const developServiceTest = await import("../develop-service/develop-service.test.ts");
  await developServiceTest.run();

  // judge-service 服务测试（plan 47：ctx.judge 服务注册/judge 方法/共存/改调回归/CLI 装配）
  const judgeServiceTest = await import("../judge-service/judge-service.test.ts");
  await judgeServiceTest.run();

  // openhands-ocr 感知引擎测试（07 移植）
  const ocrTest = await import("../ocr/ocr.test.ts");
  await ocrTest.run();
  const winOcrTest = await import("../ocr/win-ocr.test.ts");
  await winOcrTest.run();

  // screen-tools 消费层测试（08 移植）
  const screenToolsTest = await import("../screen-tools/screen-tools.test.ts");
  await screenToolsTest.run();

  // screen-mcp 三列布局归一化测试（plan 36——纯函数，零 Win32 依赖）
  const layoutNormTest = await import("../screen-mcp/src/layout-norm.test.ts");
  await layoutNormTest.run();

  // screen-mcp Win32 FFI 输入法检测测试（plan 56——lcidToInputMethod 纯函数判定，mock LCID，零真实输入法依赖）
  const screenMcpFfiTest = await import("../screen-mcp/src/win32/ffi.test.ts");
  await screenMcpFfiTest.run();

  // screen-mcp 键盘输入间隔决策测试（plan 53 Step 15——screen_type 长文本提速，纯函数零 Win32 依赖）
  const typeDelayTest = await import("../screen-mcp/src/type-delay.test.ts");
  await typeDelayTest.run();

  // screen-mcp hotkey 解析测试（plan 57——纯修饰键支持，纯函数零 Win32 依赖）
  const hotkeyParseTest = await import("../screen-mcp/src/hotkey-parse.test.ts");
  await hotkeyParseTest.run();

  // screen-mcp YOLO 图标检测纯函数测试（plan 59——letterbox/decode/nms，mock 零真实模型）
  const yoloTest = await import("../screen-mcp/src/vision/yolo.test.ts");
  await yoloTest.run();

  // screen-mcp 工具 schema 选型提示测试（plan 61——SCREEN_TOOLS description 断言，纯数据零依赖）
  const screenMcpTypesTest = await import("../screen-mcp/src/types.test.ts");
  await screenMcpTypesTest.run();

  // screen-mcp mcp-server 测试（plan 62——click 双击分支，setMockFfi mock 零真实输入）
  const screenMcpServerTest = await import("../screen-mcp/src/mcp-server.test.ts");
  await screenMcpServerTest.run();

  // session-start-env hook 测试（plan 35 约束 3 三分屏环境准备——env.md → AGENTS.md 专属节）
  const sessionStartEnvTest = await import("../../.agents/hooks/session-start-env/handler.test.ts");
  await sessionStartEnvTest.run();

  // service 进程管理测试（09 移植，built-in-cli/service）
  const serviceTest = await import("../../built-in-cli/service/service.test.ts");
  await serviceTest.run();

  // trace 消费 CLI 测试（plan 30：目录分层 + 分组 + 原始事件流，built-in-cli/trace）
  const traceTest = await import("../../built-in-cli/trace/trace.test.ts");
  await traceTest.run();

  // browser-test 前端验收 CLI 测试（plan 54：Node 壳 mock spawn——不真跑浏览器）
  const browserTest = await import("../../built-in-cli/browser-test/browser-test.test.ts");
  await browserTest.run();

  // check 引擎自测（built-in-cli/check，本项目已迁移，直接复用）
  const msTest = await import("../../built-in-cli/check/src/checkers/module-structure.test.ts");
  await msTest.run();
  const treeTest = await import("../../built-in-cli/check/src/checkers/tree-consistency.test.ts");
  await treeTest.run();
  const drfTest = await import("../../built-in-cli/check/src/checkers/doc-reference-freshness.test.ts");
  await drfTest.run();
  const rulesTest = await import("../../built-in-cli/check/src/checkers/rules.test.ts");
  await rulesTest.run();
  const pscTest = await import("../../built-in-cli/check/src/checkers/plan-status-consistency.test.ts");
  await pscTest.run();
  const ptcTest = await import("../../built-in-cli/check/src/checkers/plan-ticket-closure.test.ts");
  await ptcTest.run();
  const ccTest = await import("../../built-in-cli/check/src/checkers/cli-contract.test.ts");
  await ccTest.run();
  const pncTest = await import("../../built-in-cli/check/src/checkers/project-name-consistency.test.ts");
  await pncTest.run();
  const docOrderTest = await import("../../built-in-cli/check/src/checkers/doc-order.test.ts");
  await docOrderTest.run();
  const linkAnchorTest = await import("../../built-in-cli/check/src/checkers/link-anchor.test.ts");
  await linkAnchorTest.run();
  const termTest = await import("../../built-in-cli/check/src/checkers/term-consistency.test.ts");
  await termTest.run();
  const enumDocTest = await import("../../built-in-cli/check/src/checkers/enum-doc-coverage.test.ts");
  await enumDocTest.run();
  const flowDiagramTest = await import("../../built-in-cli/check/src/checkers/doc-flow-diagram.test.ts");
  await flowDiagramTest.run();
  const removedSymbolsTest = await import("../../built-in-cli/check/src/checkers/removed-symbols.test.ts");
  await removedSymbolsTest.run();
  const gitVersionedTest = await import("../../built-in-cli/check/src/checkers/git-versioned.test.ts");
  await gitVersionedTest.run();
  const computerUseHintTest = await import("../../built-in-cli/check/src/checkers/computer-use-hint.test.ts");
  await computerUseHintTest.run();
  const noUserPathTest = await import("../../built-in-cli/check/src/checkers/no-user-path.test.ts");
  await noUserPathTest.run();
  const nptTest = await import("../../built-in-cli/check/src/checkers/no-process-timestamp.test.ts");
  await nptTest.run();
  const amrTest = await import("../../built-in-cli/check/src/checkers/agent-md-rules.test.ts");
  await amrTest.run();
  const formatsTest = await import("../../built-in-cli/check/src/formats/formats.test.ts");
  await formatsTest.run();

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`\x1b[34m========================================`);
  console.log(`  核心完成 (${elapsed}s)`);
  console.log(`========================================\x1b[0m`);
  clearTimeout(watchdog);
}

runAll();

// =============================================================================
// mypi Agent — CLI 入口
// =============================================================================

import { loadConfig, getActiveLLMConfig } from "./config.ts";
import { ToolRegistry, toToolDyn, calculatorTool, searchTool, todoTool, readTool, bashTool, editTool, writeTool, grepTool, findTool, lsTool, createMemoryAppendTool, createStateUpdateTool } from "./tools/index.ts";
import { Agent } from "./agent.ts";
import type { Message } from "./types.ts";
import { AppTUI } from "./tui/index.ts";
import { SessionManager, type WireRecord } from "./session.ts";
import { collectGitContext, formatGitContext } from "./tools/helpers/git-context.ts";
import { getProjectRoot } from "./helpers/project.ts";
import { AgentStore, EngramStore, migrateLegacyEngram, defaultAgentsDir, isValidAgentId } from "./memory/index.ts";
import { loadHooks, HookRegistry, createHookBridge } from "./hooks/index.ts";
import { createCompatDispatcher } from "./hooks/compat.ts";
import { isSlashCommand, parseSlashCommand, helpText, containersToSelectItems, buildSlashCommandList } from "./slash-commands.ts";
import { CombinedAutocompleteProvider } from "@earendil-works/pi-tui";
import { join } from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { writeFileSync, copyFileSync, existsSync } from "node:fs";

/**
 * 装配工具注册表——状态句柄（Session/Engram/agentId）由 main() 注入（scope 原语：
 * 工具不自探测运行时上下文，状态归属按 per-Session/per-Agent 显式注入）。
 * 注入采用 getter（活引用）：/resume /fork /new 切换容器时底层变量重新赋值，
 * 工具每次 execute 求值当前句柄，始终写当前容器（2026-08-08 code-review 修复：
 * 原值快照注入在容器切换后指向过期对象）。
 */
function createTools(deps: {
  getSession: () => SessionManager;
  engramStore: EngramStore;
  getAgentId: () => string;
}): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(toToolDyn(calculatorTool));
  registry.register(toToolDyn(searchTool));
  registry.register(toToolDyn(todoTool));
  registry.register(toToolDyn(readTool));
  registry.register(toToolDyn(bashTool));
  registry.register(toToolDyn(editTool));
  registry.register(toToolDyn(writeTool));
  registry.register(toToolDyn(grepTool));
  registry.register(toToolDyn(findTool));
  registry.register(toToolDyn(lsTool));
  registry.register(toToolDyn(createMemoryAppendTool(deps.engramStore, deps.getAgentId)));
  registry.register(toToolDyn(createStateUpdateTool(deps.getSession)));
  return registry;
}

const SYSTEM_PROMPT = `你是 mypi Agent，一个基于 DeepSeek 模型的 AI 助手。

你配备以下工具：

{tool_descriptions}

你可以通过工具执行操作，也可以直接回复用户。

注意：
1. 调用工具后，请等待工具结果再决定下一步
2. 一次只调用一个工具
3. 当信息足够时，直接给用户最终答案`;

// 动态部分（启动时注入）
let dynamicSystemPrompt = SYSTEM_PROMPT;

async function main() {
  // 收集 Git 上下文并注入 system prompt
  const gitCtx = collectGitContext();
  const gitBlock = formatGitContext(gitCtx);
  if (gitBlock) {
    dynamicSystemPrompt = SYSTEM_PROMPT.replace("{tool_descriptions}", "{tool_descriptions}\n\n" + gitBlock);
  }

  const appConfig = loadConfig();
  const llmConfig = getActiveLLMConfig(appConfig);

  if (!llmConfig.apiKey) {
    console.error(
      "\n❌ 未配置 API Key\n" +
      "   方式一：在用户全局配置中设置（如 ~/.agent/config.toml，或 MYPI_CONFIG 环境变量指定位置）\n" +
      "     [providers.deepseek]\n" +
      '     api_key = "sk-your-key"\n' +
      "   方式二：设置环境变量\n" +
      "     set DEEPSEEK_API_KEY=sk-your-key\n"
    );
    process.exit(1);
  }

  // =====================================================================
  // 记忆恢复入口（agent 主键架构）
  // 恢复目标：最近活跃 agent（updatedAt 最新），isPrimary 兜底；无则新建
  // workspace 匹配键 = 项目根（getProjectRoot 向上找 AGENTS.md），
  // 子目录启动也能恢复同一项目的 agent（2026-08-08 存储位置改造）
  // =====================================================================
  const agentsDir = defaultAgentsDir();
  const agentStore = new AgentStore(agentsDir);
  const cwd = getProjectRoot() ?? process.cwd();
  const resumed = agentStore.findResumeTarget(cwd);
  const agentEntry = resumed ?? agentStore.createAgent({ workspacePath: cwd });
  agentStore.touch(agentEntry.agentId);

  // 启动提示：区分"自动恢复上次活跃" vs "全新开始"；手动开新窗口走 /fork /new
  if (resumed) {
    console.log(`\n已自动恢复 agent ${agentEntry.agentId}（上次活跃）——输入 /help 查看命令，/fork 开新窗口`);
  } else {
    console.log(`\n已创建新 agent ${agentEntry.agentId}——输入 /help 查看命令，/fork 开新窗口`);
  }

  const engramStore = new EngramStore(agentsDir);

  // 当前容器 agentId（slash 命令 /resume /fork /new 热切换时更新；工具 getter 活引用）
  let currentAgentId = agentEntry.agentId;

  // 容器直读：wire 放 agent 目录（{projectRoot}/.mypi/agents/{agentId}/wire.jsonl）——恢复前创建，供 wire 重放
  let session = new SessionManager(cwd, { dir: join(agentsDir, agentEntry.agentId) });
  await session.init("mypi Agent");

  // 工具注册（状态句柄注入：getter 活引用，容器切换后仍指向当前 session/agent，工具不自探测）
  const tools = createTools({
    getSession: () => session,
    engramStore,
    getAgentId: () => currentAgentId,
  });

  // 一次性迁移：旧 ~/.mypi/memory/ 记忆并入新 agent engram（幂等）
  const legacyPath = join(
    homedir(),
    ".mypi",
    "memory",
    createHash("sha256").update(cwd).digest("hex").slice(0, 12),
    "MEMORY.md",
  );
  migrateLegacyEngram(agentsDir, agentEntry.agentId, legacyPath, engramStore);

  // engram 注入（run 级，system prompt 层）：恢复时 agent 看到"我做过的重要的事"
  const memoryBlock = engramStore.buildMemoryBlock(agentEntry.agentId);
  if (memoryBlock) {
    dynamicSystemPrompt = dynamicSystemPrompt + "\n\n" + memoryBlock;
  }

  // state 恢复注入（run 级，wire 重放）：上次任务状态——任务连续性（state 运行中模型不可见，恢复时可见）
  const savedState = await session.getState();
  if (savedState?.currentTask || savedState?.progress?.length) {
    const stateLines = ["", "【上次任务状态（工作记忆）】"];
    if (savedState.currentTask) stateLines.push(`- 当前任务: ${savedState.currentTask}`);
    if (savedState.progress?.length) {
      stateLines.push(`- 进行步骤: ${savedState.progress.join(" → ")}`);
    }
    dynamicSystemPrompt = dynamicSystemPrompt + "\n" + stateLines.join("\n");
  }

  // 查找当前模型的 maxContextSize
  const modelKey = `${appConfig.defaultProvider}/${appConfig.defaultModel}`;
  const modelCfg = appConfig.models[modelKey];
  const compactionCfg = modelCfg
    ? {
        maxContextSize: modelCfg.maxContextSize,
        reservedContextSize: appConfig.loop.reservedContextSize,
      }
    : undefined;

  const agent = new Agent(
    {
      llm: llmConfig,
      maxRounds: appConfig.maxRounds,
      systemPrompt: dynamicSystemPrompt,
      compaction: compactionCfg,
    },
    tools
  );

  const tui = new AppTUI();

  // 会话的事件缓冲
  let running = false;
  let thinkingBuf = "";
  let answerBuf = "";

  // Ctrl+C 打断
  tui.onAbort = () => {
    if (running) {
      agent.abort();
    } else {
      tui.stop();
      process.exit(0);
    }
  };

  agent.subscribe((event) => {
    switch (event.type) {
      case "turn_start":
        tui.onTurnStart();
        break;
      case "message_stream":
        if (event.tokenType === "thinking") {
          thinkingBuf += event.content;
          tui.onThinking(event.content);
        } else if (event.tokenType === "answer") {
          answerBuf += event.content;
          // 首次 answer token → 将 thinking 写入日志
          if (thinkingBuf && answerBuf === event.content) {
            const rec: WireRecord = { type: "assistant_thinking", content: thinkingBuf, time: Date.now() };
            session.log(rec);
          }
          tui.onAnswer(event.content);
        }
        break;
      case "tool_execution_start":
        {
          const rec: WireRecord = { type: "tool_call", name: event.toolName, arguments: event.args, time: Date.now() };
          session.log(rec);
        }
        tui.onToolStart(event.toolName);
        break;
      case "tool_execution_end":
        {
          const rec: WireRecord = { type: "tool_result", name: event.toolName, result: event.result, isError: event.isError, time: Date.now() };
          session.log(rec);
        }
        tui.onToolEnd(event.result);
        break;
      case "context_usage":
        tui.onContextUsage(event.percent, event.tokens, event.maxTokens);
        break;
      case "error":
        {
          const rec: WireRecord = { type: "error", message: event.message, time: Date.now() };
          session.log(rec);
        }
        tui.onError(event.message);
        break;
      case "agent_end":
        if (answerBuf) {
          const rec: WireRecord = { type: "assistant_message", content: answerBuf, time: Date.now() };
          session.log(rec);
        }
        tui.onEnd();
        running = false;
        thinkingBuf = "";
        answerBuf = "";
        break;
    }
  });

  // 用户提交输入 → 启动 agent run
  tui.onSubmit = async (input: string) => {
    const trimmed = input.trim().toLowerCase();
    if (trimmed === "exit" || trimmed === "quit") {
      tui.stop();
      process.exit(0);
    }
    // slash 命令：/ 开头（非 exit/quit）→ 命令分发，不进 agent loop
    if (isSlashCommand(input)) {
      await handleSlash(input);
      return;
    }
    if (running) return;
    running = true;
    thinkingBuf = "";
    answerBuf = "";
    await session.log({ type: "user_message", content: input, time: Date.now() });
    tui.onUserInput(input);
    // 双端兼容 hook：UserPromptSubmit 映射（用户提交输入时，agent.run 前）
    compatDispatcher.fireUserPromptSubmit(input);
    // 恢复上下文：窗口优先（wire 重放最近 maxRounds 轮完整消息序列），空则回退 wire 全量
    const windowHistory = await session.getWindow(appConfig.maxRounds);
    const history =
      windowHistory.length > 0 ? windowHistory : ((await session.loadMessages()) as Message[]);
    await agent.run(input, history);
  };

  // =====================================================================
  // Hook 系统接线（v3）：loadHooks → register → bridge
  // 失败不影响启动：加载错误仅 warn，跳过该 hook
  // =====================================================================
  const { hooks, errors, skipped, compatible } = loadHooks(".agents/skills/mypi-hooks");
  for (const e of errors) console.warn(`[hooks] 加载错误 ${e.path}: ${e.message}`);
  for (const s of skipped) console.warn(`[hooks] 跳过 ${s.path}: ${s.reason}`);
  const hookRegistry = new HookRegistry();
  for (const h of hooks) hookRegistry.register(h);
  let hookBridge = createHookBridge(agent, hookRegistry, { sessionId: session.sessionId });

  // 双端兼容 hook（compliance-self-check）：由 compat 映射层在业务时序点驱动
  let compatDispatcher = createCompatDispatcher(compatible, {
    sessionId: session.sessionId,
    cwd,
  });
  // Stop 映射：agent_end 时触发（observe-only，不阻断；handler 记录审计日志）
  agent.subscribe((event) => {
    if (event.type === "agent_end") compatDispatcher.fireStop();
  });

  // =====================================================================
  // 容器热切换（slash 命令）：重建 session/prompt/bridge，换到新容器
  // =====================================================================
  /** 构建某容器的 system prompt（engram + state 注入，同启动逻辑） */
  async function buildContainerPrompt(agentId: string): Promise<string> {
    let prompt = dynamicSystemPrompt;
    const memoryBlock = engramStore.buildMemoryBlock(agentId);
    if (memoryBlock) prompt = prompt + "\n\n" + memoryBlock;
    const savedState = await session.getState();
    if (savedState?.currentTask || savedState?.progress?.length) {
      const stateLines = ["", "【上次任务状态（工作记忆）】"];
      if (savedState.currentTask) stateLines.push(`- 当前任务: ${savedState.currentTask}`);
      if (savedState.progress?.length) {
        stateLines.push(`- 进行步骤: ${savedState.progress.join(" → ")}`);
      }
      prompt = prompt + "\n" + stateLines.join("\n");
    }
    return prompt;
  }

  /** 切换到指定容器（agentId）——进程内热替换运行上下文 */
  async function switchContainer(agentId: string): Promise<void> {
    agentStore.touch(agentId);
    // 1. 重建 session（新容器目录）
    session = new SessionManager(cwd, { dir: join(agentsDir, agentId) });
    await session.init("mypi Agent");
    // 2. 更新 agent system prompt（新容器 engram + state）
    agent.updateSystemPrompt(await buildContainerPrompt(agentId));
    // 3. 重建 hook bridge + compat（新 sessionId）
    hookBridge = createHookBridge(agent, hookRegistry, { sessionId: session.sessionId });
    compatDispatcher = createCompatDispatcher(compatible, { sessionId: session.sessionId, cwd });
    currentAgentId = agentId;
  }

  // =====================================================================
  // slash 命令分发
  // =====================================================================
  async function handleSlash(input: string): Promise<boolean> {
    const cmd = parseSlashCommand(input);
    if (!cmd) return false;
    switch (cmd.name) {
      case "help":
        tui.onSystemMessage(helpText());
        return true;
      case "fork": {
        // 复制当前容器为新容器（wire + engram 快照，零共享）——复用容器模型语义
        const parent = agentStore.readMeta(currentAgentId);
        if (!parent) {
          tui.onSystemMessage("❌ 当前容器不存在，无法 fork");
          return true;
        }
        const child = agentStore.createAgent({ workspacePath: cwd, parentAgentId: currentAgentId });
        // 复制 engram 快照
        const parentEngram = engramStore.read(currentAgentId);
        if (parentEngram.trim()) {
          writeFileSync(join(agentsDir, child.agentId, "engram.md"), parentEngram, "utf-8");
        }
        // 复制 wire 快照（fork 时刻全部历史）
        const parentWire = join(agentsDir, currentAgentId, "wire.jsonl");
        if (existsSync(parentWire)) {
          copyFileSync(parentWire, join(agentsDir, child.agentId, "wire.jsonl"));
        }
        tui.onSystemMessage(`已复制当前对话为新窗口（${child.agentId}），正在切换...`);
        await switchContainer(child.agentId);
        tui.onSystemMessage(`已切换到新窗口（${child.agentId}）——之前的内容都带过来了，两个窗口从此独立`);
        return true;
      }
      case "new": {
        const created = agentStore.createAgent({ workspacePath: cwd });
        tui.onSystemMessage(`已创建空白新窗口，正在切换...`);
        await switchContainer(created.agentId);
        tui.onSystemMessage(`已切换到空白新窗口（${created.agentId}）——从零开始`);
        return true;
      }
      case "resume": {
        // v3：带参直切（命令菜单参数补全路径）——/resume <agentId> 不弹列表
        if (cmd.arg) {
          // 格式校验：agentId 是外部输入，直接拼入文件路径，必须合法格式（防路径穿越）
          if (!isValidAgentId(cmd.arg)) {
            tui.onSystemMessage(`❌ 窗口 ID "${cmd.arg}" 格式不合法——应为 agent_ 开头的 ID，输入 /resume 不带参数可列出所有窗口`);
            return true;
          }
          const target = agentStore.readMeta(cmd.arg);
          if (!target) {
            tui.onSystemMessage(`❌ 窗口 ${cmd.arg} 不存在——输入 /resume 不带参数可列出所有窗口`);
            return true;
          }
          await switchContainer(cmd.arg);
          tui.onSystemMessage(`已切换到窗口 ${cmd.arg}`);
          return true;
        }
        // 无参：弹容器选择列表（phase2 路径，兜底）
        const containers = agentStore.listAgents().filter((a) => a.workspacePath === cwd);
        if (containers.length <= 1) {
          tui.onSystemMessage("只有一个窗口（当前这个），没有可切换的。用 /fork 或 /new 开新窗口");
          return true;
        }
        const items = containersToSelectItems(
          containers.map((a) => ({
            agentId: a.agentId,
            updatedAt: a.updatedAt,
            isCurrent: a.agentId === currentAgentId,
          })),
        );
        tui.showSelector(
          items,
          async (item) => {
            await switchContainer(item.value);
            tui.onSystemMessage(`已切换到窗口 ${item.value}`);
          },
          () => tui.onSystemMessage("已取消切换"),
        );
        return true;
      }
      default:
        tui.onSystemMessage(`未知命令 /${cmd.name}。输入 /help 查看可用命令`);
        return true;
    }
  }

  // v3：slash 命令菜单（输入 / 自动弹出命令补全，纯输入辅助——补全后仍走 handleSlash 执行）
  tui.setAutocompleteProvider(
    new CombinedAutocompleteProvider(
      buildSlashCommandList(() =>
        agentStore
          .listAgents()
          .filter((a) => a.workspacePath === cwd)
          .map((a) => ({ agentId: a.agentId, updatedAt: a.updatedAt, isCurrent: a.agentId === currentAgentId })),
      ),
      cwd,
    ),
  );

  tui.start(
    llmConfig.model,
    tools.list().map((t) => t.name)
  );
}

main().catch((err) => {
  console.error("\n\x1b[31m[Fatal] 程序异常退出:\x1b[0m", err);
  process.exit(1);
});

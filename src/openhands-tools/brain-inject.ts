// =============================================================================
// src/openhands-tools/brain-inject.ts — 大脑注入统一入口（共享底层，agent loop 注入统一入口）
// 语义（spec/design brain-inject-scheduler，plan 53 Step 16）：注入大脑的
//   "busy 保护 + sendMessage（run 参数化）"抽为通用模块——两个宿主共用：
//   - brain_link hook（小脑完成信号，run=true 唤醒 agent loop——busy 保护 pit90）
//   - e2e_steer（主 agent 纠偏，run=false 纯入队——不唤醒不打断，大脑下一轮自然消费）
// 注入语义隔离：steer 消息不进 brain_link hook 队列（防洗脑，术语表「大小脑链接」组）。
// busy 保护（pit90 铁律）：run=true 注入前查 agent-server 实时状态，executionStatus RUNNING
//   → 延迟重试（500ms 间隔 ≤10s）等 IDLE → 仍 busy 放弃不打断（busy 注入 = supersede 打断 =
//   kimi 被 cancel，实测 "(No response from ACP server)" 0 token 空完成，会话报废）。
//   run=false 从机制上不打断（纯入队不触发 run）。
// 常量迁移：STEER_BUSY_WAIT_MS/STEER_BUSY_POLL_MS（旧 steer.ts）+ HOOK_INJECT_BUSY（brain-link）
//   → BRAIN_INJECT_BUSY（同值 500ms/10s，对象属性供测试覆写并恢复——防超时用例拖慢）。
// 错误码：注入/状态查询失败向上抛（调用方语境处理；brain-link hook 侧 catch 记 stderr，
//   e2e_steer 侧 MCP 层包装 isError）。
// =============================================================================

import type { OpenHandsClient } from "../openhands-client/index.ts";

/** 注入前大脑状态检查（pit90）：busy 延迟重试参数（确定性；对象属性供测试覆写并恢复——防 10s 超时用例拖慢） */
export const BRAIN_INJECT_BUSY = {
  retryMs: 500,
  timeoutMs: 10_000,
};

/** 大脑 busy 判定（executionStatus = running——agent-server Status 枚举 lowercase；大小写兼容防 mock/agent-server 形态差异；
 *  undefined（会话未找到）→ 不算 busy（保持注入原行为，失败由 sendMessage 侧兜底）） */
const isBrainBusy = (s: { executionStatus?: string } | undefined): boolean =>
  s !== undefined && String(s.executionStatus ?? "").toLowerCase() === "running";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 注入大脑统一入口（agent loop 注入统一入口——brain_link hook 与 e2e_steer 共用）。
 * @param client  会话直通 client（sessionOps.status/sendMessage）
 * @param brainSessionId 大脑会话 id
 * @param content 注入消息（决策请求 / 纠偏指令）
 * @param opts.run run=true（默认）：busy 保护后 sendMessage 唤醒 agent loop；run=false：纯入队（不触发 run、不进打断路径）
 * @returns { queued: true } 已注入/已入队；{ queued: false, skipped: "busy" } = run=true 且大脑持续 busy（超时放弃，不打断）
 */
export async function injectBrainMessage(
  client: OpenHandsClient,
  brainSessionId: string,
  content: string,
  opts?: { run?: boolean },
): Promise<{ queued: boolean; skipped?: "busy" }> {
  const run = opts?.run ?? true;
  if (run) {
    // pit90 铁律：run=true 注入前查 agent-server 实时状态——RUNNING（busy）→ 不立即注入：
    //   延迟重试（500ms 间隔 ≤10s）——期间大脑转 IDLE/PAUSED/FINISHED → 注入；超时仍 busy
    //   → 放弃注入 + stderr 日志。防 busy 注入 = supersede→interrupt = kimi 被 cancel
    //   （实测 "(No response from ACP server)" 0 token 空完成，会话报废）
    let brainShell = await client.sessionOps.status(brainSessionId);
    if (isBrainBusy(brainShell)) {
      const deadline = Date.now() + BRAIN_INJECT_BUSY.timeoutMs;
      while (Date.now() < deadline && isBrainBusy(brainShell)) {
        await sleep(BRAIN_INJECT_BUSY.retryMs);
        brainShell = await client.sessionOps.status(brainSessionId);
      }
      if (isBrainBusy(brainShell)) {
        process.stderr.write(
          `[brain-inject] 注入跳过：大脑会话 ${brainSessionId} 持续 running（${BRAIN_INJECT_BUSY.timeoutMs / 1000}s 内未转 IDLE）——放弃注入防打断（大脑应以下发后立即结束本轮 run()，见 [AWAIT_CEREBELLUM] 纪律）\n`,
        );
        return { queued: false, skipped: "busy" };
      }
    }
  }
  // sessionOps.sendMessage = sessionPrompt 会话注入（SendMessageRequest{role,content,run}——run=true 自动唤醒；
  //   run=false 纯入队——消息 append + 顺序消费，大脑下一轮 run 自然消费，不打断）
  await client.sessionOps.sendMessage(brainSessionId, content, { run });
  return { queued: true };
}

// =============================================================================
// src/slash-commands.ts — slash 命令解析与分发（容器模型交互）
// 命令：/fork（复制当前对话开新窗口）/ /resume（切回历史窗口）/ /new（空白新窗口）/ /help
// 语义：进程内热切换容器（agent 目录），不退出 mypi。
// v3：buildSlashCommandList 供 Editor 命令菜单（autocomplete）消费——纯输入辅助，
//      补全后的命令仍走 parseSlashCommand / handleSlash 执行，语义不变。
// =============================================================================

import type { SlashCommand } from "@earendil-works/pi-tui";

/** 已知 slash 命令（name → 用户语言说明） */
export const SLASH_COMMANDS: Record<string, { description: string }> = {
  fork: { description: "复制当前对话开新窗口（记录和记忆都带过去），然后切到新窗口" },
  resume: { description: "列出所有窗口，选一个切回去（当前窗口暂停保存，随时可切回）" },
  new: { description: "开一个空白新窗口（不带任何之前内容），从零开始" },
  help: { description: "显示所有命令" },
};

/** 是否 slash 命令（/ 开头，且非 /exit /quit——这两个是退出） */
export function isSlashCommand(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return false;
  const lower = trimmed.toLowerCase();
  if (lower === "/exit" || lower === "/quit") return false; // 退出不是 slash 命令
  return true;
}

/** 解析 slash 命令：提取 name（+ 可选 arg） */
export function parseSlashCommand(input: string): { name: string; arg?: string } | null {
  const trimmed = input.trim();
  if (!isSlashCommand(trimmed)) return null;
  const parts = trimmed.slice(1).trim().split(/\s+/);
  const name = parts[0].toLowerCase();
  const arg = parts.length > 1 ? parts.slice(1).join(" ") : undefined;
  return { name, arg };
}

/** 命令表文本（/help 输出） */
export function helpText(): string {
  const lines = Object.entries(SLASH_COMMANDS).map(([name, c]) => `  /${name} — ${c.description}`);
  return ["可用命令：", ...lines].join("\n");
}

/** 容器条目（/resume 选择列表的数据源，与 AgentStore 解耦） */
export interface ContainerOption {
  agentId: string;
  updatedAt: number;
  isCurrent?: boolean;
}

/** 容器 → SelectList 候选项映射（label=agentId，description=时间 + 当前标记） */
export function containersToSelectItems(containers: ContainerOption[]): Array<{ value: string; label: string; description: string }> {
  return containers.map((c) => ({
    value: c.agentId,
    label: c.agentId,
    description: `${new Date(c.updatedAt).toLocaleString()}${c.isCurrent ? " ← 当前" : ""}`,
  }));
}

/**
 * 构建 slash 命令补全列表（Editor autocomplete 数据源，对齐 pi agent 机制）。
 * 纯输入辅助：菜单只负责把输入补全成完整命令字符串，执行仍走 handleSlash。
 * @param listContainers 容器列表数据源（调用方注入，如 agentStore 按 workspace 过滤）
 */
export function buildSlashCommandList(listContainers: () => ContainerOption[]): SlashCommand[] {
  return [
    { name: "fork", description: SLASH_COMMANDS.fork.description },
    {
      name: "resume",
      description: SLASH_COMMANDS.resume.description,
      getArgumentCompletions: (prefix: string) =>
        containersToSelectItems(listContainers()).filter((i) => i.value.startsWith(prefix)),
    },
    { name: "new", description: SLASH_COMMANDS.new.description },
    { name: "help", description: SLASH_COMMANDS.help.description },
  ];
}

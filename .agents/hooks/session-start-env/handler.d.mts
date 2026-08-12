// handler.mjs 的类型声明（NodeNext 解析 .mjs → 同目录 .d.mts；tsc 类型检查用，运行时由 tsx 直接跑 handler.mjs）
export const SECTION_TITLE: string;
export function renderSection(envContent: string): string;
export function stripSection(md: string): string;
export function updateAgentsMd(agentsMdPath: string, envContent: string): boolean;
export function handleEvent(event: { cwd?: string }): { updated: boolean; reason?: string };

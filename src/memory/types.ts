/**
 * src/memory/types.ts — 记忆模块核心类型
 *
 * 类型先于实现：agent 主键架构的公共契约（specs/memory.md + designs/memory/architecture.md）。
 * 分层：agent（主键，目录即 agent）→ workspace（meta 字段）/ session（数据库）/ engram（记忆痕）。
 */

/** 记忆条目（engram.md 中一行 `- [YYYY-MM-DD] content`） */
export interface MemoryEntry {
  /** 记录日期（YYYY-MM-DD，append 时自动生成） */
  date: string;
  /** 记忆内容 */
  content: string;
}

/** 跨会话记忆存储接口（旧 MemoryStore，已迁移到 engram 存储） */
export interface IMemoryStore {
  /** 读取全部记忆内容，无记忆时返回空字符串 */
  read(): Promise<string>;
  /** 追加一条记忆（自动带日期前缀） */
  append(content: string): Promise<void>;
  /** 生成记忆注入块（拼入 system prompt 用），无记忆时返回空串 */
  buildMemoryBlock(): Promise<string>;
}

/**
 * agent 元数据（~/.mypi/agents/{agentId}/meta.json）
 * agent 是主键；workspace 是绑定维度；parentAgentId 记录 fork 来源。
 */
export interface AgentMeta {
  /** 绑定的物理工作目录（恢复匹配依据：workspacePath === cwd） */
  workspacePath: string;
  /** fork 父 agent（唯一可 fork 的层） */
  parentAgentId?: string;
  /** 父 engram 快照来源标记（fork 时复制，子代完全独立） */
  inheritedEngramSource?: string;
  /** 最近活跃时间戳（恢复默认选最新） */
  updatedAt: number;
  /** 主 agent 标记（首个创建，兜底恢复目标） */
  isPrimary?: boolean;
}

/** agent 目录条目（listAgents 返回） */
export interface AgentEntry extends AgentMeta {
  /** agent 目录名（= agentId） */
  agentId: string;
}

/**
 * agent 存储接口（~/.mypi/agents/ 目录管理）
 * 职责：扫描/匹配/创建 agent 目录，meta.json 读写。
 */
export interface IAgentStore {
  /** 扫描全部 agent 目录，返回 agentId + meta */
  listAgents(): AgentEntry[];
  /** 按 workspace 匹配（workspacePath === cwd），按 updatedAt 降序返回 */
  findAgentsByWorkspace(cwd: string): AgentEntry[];
  /** 恢复目标：最近活跃优先，无活跃记录时 isPrimary 兜底；无匹配返回 null */
  findResumeTarget(cwd: string): AgentEntry | null;
  /** 读取 meta（agent 不存在返回 null） */
  readMeta(agentId: string): AgentMeta | null;
  /** 写 meta（更新 updatedAt） */
  touch(agentId: string): void;
  /** 创建 agent 目录（首建 isPrimary；fork 时带 parentAgentId + engram 快照） */
  createAgent(options: { workspacePath: string; parentAgentId?: string }): AgentEntry;
}

/** agent 状态（session.db state 表，round 边界持久化，模型不可见） */
export interface AgentState {
  /** 当前任务描述 */
  currentTask?: string;
  /** 进行步骤/待办 */
  progress?: string[];
  /** 临时数据 */
  tempData?: Record<string, unknown>;
  /** 最后更新时间戳 */
  updatedAt: number;
}

/**
 * session 记忆接口（~/.mypi/agents/{agentId}/，wire 流水线记忆，恢复走 wire 重放）
 * sqlite 结构化增强层（FTS 搜索/聚合）设计见 Roadmap「记忆增强」——不做实时双写。
 */

/** engram 存储接口（agents/{agentId}/engram.md，独立实体） */
export interface IEngramStore {
  /** 读全部记忆痕（无则空串） */
  read(agentId: string): string;
  /** 追加一条记忆痕（自动带日期前缀） */
  append(agentId: string, content: string): void;
}

/**
 * 存储可插拔组合接口（隐私安全：默认本地实现，可换外部存储）
 * 对应 designs/memory/architecture.md「存储可插拔」节——换存储只改实现、不改运行时。
 */
export interface MemoryStorage {
  engram: IEngramStore;
}

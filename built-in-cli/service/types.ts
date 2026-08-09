// =============================================================================
// built-in-cli/service/types.ts — App 级进程管理（service）类型单一事实源
// 移植自参考源 infra/service-manager.mts 的 ServiceProc/PidFile 接口（参考源 = MYPI_REF）
// 用法：node built-in-cli/service/bin.js start|stop|status|help --json
// =============================================================================

/** 服务定义：命令/参数/端口/就绪探测（start 拉起的每个长驻服务一份） */
export interface ServiceProc {
  key: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** 就绪探测（轮询直到成功） */
  readyCheck?: () => Promise<boolean>;
  /** 端口（http 服务用，端口预检/PID 校验依赖它） */
  port?: number;
}

/** pid 文件结构（.mypi/service/service.pid.json） */
export interface PidFile {
  started_at: string;
  procs: Record<string, { pid: number; port?: number }>;
}

/** 服务管理器环境（路径/外部服务配置，全部 env 可注入——测试用临时目录，运行期从环境变量读） */
export interface ServiceManagerEnv {
  /** 项目根（启动命令 tsx/入口路径的基准） */
  projectRoot: string;
  /** pid 文件路径（默认 <projectRoot>/.mypi/service/service.pid.json） */
  pidFile?: string;
  /** agent-server 的 python 解释器（SERVICE_AGENT_SERVER_PY；未设 → 跳过该服务定义，start 提示不报错） */
  agentServerPy?: string;
  /** agent-server 的工作目录（SERVICE_AGENT_SERVER_CWD） */
  agentServerCwd?: string;
}

/** 外部副作用收敛点（execSync/execFile/fetch）——测试注入 mock 的单一入口 */
export interface ServiceIo {
  /** 同步 shell 命令（PowerShell/CMD），返回 stdout 字符串 */
  execSync(cmd: string, opts?: { timeout?: number }): string;
  /** 异步 execFile（超时），resolve stdout 字符串；reject = 失败 */
  execFileP(cmd: string, args: string[], opts: { timeout?: number }): Promise<string>;
  /** HTTP 就绪探测（readyCheck 用） */
  fetch(url: string | URL, init?: RequestInit): Promise<Response>;
}

// ---- help --json 契约类型（对齐 src/openhands-cli/types.ts 的 CliHelp——params 为宽松 JSON Schema 对象，
// 本地复制保持 built-in-cli 独立（不 import src/），scanner 顶层 JSON.parse 直接消费，无 ok() 包裹）----

/** 单个子命令的定义 */
export interface CLICommand {
  name: string;
  description: string;
  /** JSON Schema（help --json 输出，properties 键不带 -- 前缀） */
  params?: Record<string, unknown>;
}

/** help --json 的顶层响应 */
export interface CLIHelpResponse {
  version: string;
  cli: string;
  description: string;
  base_dir: string;
  commands: CLICommand[];
}

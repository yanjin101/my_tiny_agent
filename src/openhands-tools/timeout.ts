// =============================================================================
// src/openhands-tools/timeout.ts — 超时包装
// 来源：参考源 openhand_service/tools/timeout.ts（参考源 = MYPI_REF），冻结参考复制。
// 工具调用超时预算：超时返回结构化错误，不抛栈。
// =============================================================================

export class TimeoutError extends Error {
  override readonly name = "TimeoutError";
  constructor(label: string, ms: number) {
    super(`timeout:${label}:${ms}ms`);
  }
}

/** 超时包装：ms 内未完成则拒绝 TimeoutError（不抛原始栈） */
export async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new TimeoutError(label, ms)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

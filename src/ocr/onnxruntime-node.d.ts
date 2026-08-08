// onnxruntime-node 类型声明（包无自带 .d.ts；按实际使用面声明，不全量）
declare module "onnxruntime-node" {
  export type InferenceSessionExecutionProvider = "cpu" | "cuda" | "dml" | string;

  export interface SessionMetadata {
    dims: readonly number[];
    type: string;
  }

  export class Tensor {
    constructor(type: string, data: Float32Array | number[], dims: readonly number[]);
    dims: readonly number[];
    data: Float32Array;
  }

  export class InferenceSession {
    static create(
      path: string,
      options?: { executionProviders?: InferenceSessionExecutionProvider[] },
    ): Promise<InferenceSession>;
    inputNames: string[];
    outputNames: string[];
    inputMetadata: Record<string, SessionMetadata>;
    outputMetadata: Record<string, SessionMetadata>;
    run(inputs: Record<string, Tensor>): Promise<Record<string, Tensor>>;
  }
}

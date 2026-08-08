// Raw-string imports for .md tool description files.
// tsx 通过 build/raw-text-loader.mjs 在运行时处理 `?raw`，
// 此文件为 TypeScript 提供类型声明。
declare module '*?raw' {
  const content: string;
  export default content;
}

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/**
 * Node ESM `load` hook: import `?raw` files as raw-string modules.
 *
 * 使 tsx 运行时支持 import xxx from "./xxx.md?raw" 语法，
 * 将文本文件内容作为默认导出的字符串内联到模块中。
 */
export async function load(url, context, nextLoad) {
  const [fileUrl, query = ''] = url.split('?', 2);
  if (query.split('&').includes('raw')) {
    const text = await readFile(fileURLToPath(fileUrl), 'utf-8');
    return {
      format: 'module',
      shortCircuit: true,
      source: `export default ${JSON.stringify(text)};`,
    };
  }
  return nextLoad(url, context);
}

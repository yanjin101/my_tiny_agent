import { register } from 'node:module';

/**
 * 注册 `?raw` 文本加载器。
 * 在 tsx 启动时通过 --import 参数加载此文件，
 * 使所有 `*.md?raw` 导入在运行时可用。
 */
register('./raw-text-loader.mjs', import.meta.url);

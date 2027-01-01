import * as nodeModule from 'node:module';

/**
 * Strips TypeScript syntax using Node.js's built-in `module.stripTypeScriptTypes` (Node >= 22.13.0).
 */
export function stripTypeScript(source) {
  if (typeof nodeModule.stripTypeScriptTypes !== 'function') {
    throw new Error(
      `加载 TypeScript (.ts) OpenCLI 适配器需要 Node.js >= 22.13.0（当前版本: ${process.version}）`,
    );
  }
  return nodeModule.stripTypeScriptTypes(source, { mode: 'strip' });
}

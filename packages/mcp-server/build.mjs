#!/usr/bin/env node

import * as esbuild from 'esbuild';
import { writeBundleNotices } from '../../scripts/bundle-notices.mjs';
import { chmodSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(packageDir, 'package.json'), 'utf8'));
const runtimeDependencies = Object.keys(pkg.dependencies ?? {});

// The server only uses MCP's stdio transport. Bundling those subpath imports avoids
// installing the SDK's optional HTTP, SSE, and authentication dependency surface.
const runtimeBuild = await esbuild.build({
  bundle: true,
  splitting: true,
  absWorkingDir: packageDir,
  platform: 'node',
  format: 'esm',
  target: 'node20.18',
  charset: 'utf8',
  packages: 'bundle',
  minifySyntax: true,
  minifyWhitespace: true,
  entryPoints: [
    resolve(packageDir, 'src/index.ts'),
    resolve(packageDir, 'src/configure-bin.ts'),
    resolve(packageDir, 'src/uninstall-bin.ts'),
  ],
  outdir: resolve(packageDir, 'dist'),
  chunkNames: '[name]-[hash]',
  external: [
    'node:*',
    'fs',
    'os',
    'path',
    'child_process',
    'url',
    'module',
    ...runtimeDependencies,
    ...runtimeDependencies.map(dep => `${dep}/*`),
  ],
  metafile: true,
});

writeBundleNotices([runtimeBuild.metafile], packageDir, resolve(packageDir, 'dist/THIRD_PARTY_NOTICES.txt'));

const externalImports = Object.values(runtimeBuild.metafile.outputs)
  .flatMap(output => output.imports)
  .filter(entry => entry.external)
  .map(entry => entry.path);
if (externalImports.some(path => path.startsWith('@modelcontextprotocol/sdk'))) {
  throw new Error('MCP SDK escaped the mcp-server runtime bundle');
}

for (const file of ['dist/index.js', 'dist/configure-bin.js', 'dist/uninstall-bin.js']) {
  try {
    chmodSync(resolve(packageDir, file), 0o755);
  } catch {
    // Windows — skip chmod
  }
}

console.log('[mcp-server] Built stdio runtime and CLI entry points to dist/');

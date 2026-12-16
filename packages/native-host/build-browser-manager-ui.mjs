import { createRequire } from 'node:module';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const extRequire = createRequire(resolve(repoRoot, 'packages/extension/package.json'));

const uiRoot = resolve(__dirname, 'browser-manager-ui');
const tempOut = resolve(__dirname, 'dist/.browser-manager-tmp');
const outFile = resolve(__dirname, 'dist/browser-manager/index.html');

export async function buildBrowserManagerUi() {
  const { build } = await import(pathToFileURL(extRequire.resolve('vite')).href);
  const preactMod = await import(
    pathToFileURL(extRequire.resolve('@preact/preset-vite')).href
  );
  const preact = preactMod.preact ?? preactMod.default?.default ?? preactMod.default;
  const twMod = await import(
    pathToFileURL(extRequire.resolve('@tailwindcss/vite')).href
  );
  const tailwindcss = twMod.default?.default ?? twMod.default;
  const { buildPluginPageBundle } = await import(
    pathToFileURL(resolve(repoRoot, 'packages/client/dist/plugins/pluginPageBundle.js')).href
  );

  rmSync(tempOut, { recursive: true, force: true });
  mkdirSync(tempOut, { recursive: true });

  await build({
    configFile: false,
    root: uiRoot,
    base: './',
    logLevel: 'error',
    resolve: {
      alias: {
        'react-dom/client': extRequire.resolve('preact/compat/client'),
        'react/jsx-dev-runtime': extRequire.resolve('preact/jsx-dev-runtime'),
        'react/jsx-runtime': extRequire.resolve('preact/jsx-runtime'),
        'react-dom': extRequire.resolve('preact/compat'),
        react: extRequire.resolve('preact/compat'),
        clsx: extRequire.resolve('clsx'),
        uqr: extRequire.resolve('uqr'),
        'lucide-react': resolve(
          dirname(extRequire.resolve('lucide-react/package.json')),
          'dist/esm/lucide-react.js',
        ),
        '@mearl/browser-core': resolve(repoRoot, 'packages/browser-core/dist/index.js'),
      },
    },
    plugins: [tailwindcss(), preact({ reactAliasesEnabled: false })],
    build: {
      outDir: tempOut,
      emptyOutDir: true,
      sourcemap: false,
      modulePreload: false,
      cssCodeSplit: false,
      assetsInlineLimit: 0,
      rollupOptions: {
        input: resolve(uiRoot, 'src/main.tsx'),
        output: {
          format: 'iife',
          entryFileNames: 'app.js',
          assetFileNames: asset => (asset.names?.[0]?.endsWith('.css') ? 'app.css' : '[name][extname]'),
        },
      },
    },
  });

  // Write the entry HTML referencing app.css and app.js so buildPluginPageBundle inlines both
  // and injects CSP, --mearl-* theme variables, and window.mearl bridge.
  writeFileSync(
    resolve(tempOut, 'index.html'),
    `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Mearl Browsers</title>
  <link rel="stylesheet" href="./app.css">
</head>
<body>
  <div id="root"></div>
  <script src="./app.js"></script>
</body>
</html>
`,
    'utf-8',
  );

  const bundle = buildPluginPageBundle(resolve(tempOut, 'entry.mjs'), './index.html');
  // Wrap the theme's unlayered form-control font reset inside @layer base so Tailwind v4
  // @layer utilities (text-2xs, text-xs, font-medium, font-mono) are not overridden.
  const themeResetRule = 'button, input, select, textarea { font: inherit; }';
  if (!bundle.content.includes(themeResetRule)) {
    throw new Error(
      `[native-host] Expected theme reset rule "${themeResetRule}" not found in bundled HTML`,
    );
  }
  const html = bundle.content.replace(themeResetRule, `@layer base { ${themeResetRule} }`);
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, html, 'utf-8');
  rmSync(tempOut, { recursive: true, force: true });

  console.log(
    `[native-host] Built browser-manager toolbox page (${(bundle.size / 1024).toFixed(1)} KB, ${bundle.chunks} chunk(s))`,
  );
  return bundle;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildBrowserManagerUi();
}

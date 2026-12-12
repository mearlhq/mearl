import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { homeCopy } from '../../website/src/lib/home-copy.ts';

it('type-checks the copyable SDK examples and tab workflow against the built client', () => {
  const examples = new Map();
  for (const [locale, copy] of Object.entries(homeCopy)) {
    const sdk = copy.codeTabs.find(tab => tab.id === 'sdk');
    examples.set(`sdk-${locale}`, sdk.rawCode);
  }
  examples.set('tab-workflow', `
    import { tabOpen, tabList, pageSnapshot } from '@mearl/client';
    const { tabId } = await tabOpen({ url: 'https://example.com' });
    const { tabs } = await tabList();
    const tab = tabs.find(entry => entry.tabId === tabId);
    if (tab) {
      const page = await pageSnapshot({ tabId: tab.tabId, mode: 'viewport' });
      const text: string = page.snapshot;
    }
  `);

  const options = {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
  };
  const files = new Map([...examples].map(([key, code]) => [
    fileURLToPath(new URL(`./${key}.mts`, import.meta.url)).replaceAll('\\', '/'),
    code,
  ]));
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile;
  host.getSourceFile = (path, ...args) => files.has(path)
    ? ts.createSourceFile(path, files.get(path), options.target)
    : getSourceFile(path, ...args);
  const program = ts.createProgram([...files.keys()], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(ts.formatDiagnostics(diagnostics, host)).toBe('');
});

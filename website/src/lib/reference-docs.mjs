export const repositoryUrl = 'https://github.com/mearlhq/mearl';

export const referenceDocs = {
  'cli-sdk': 'packages/client/README.md',
  mcp: 'packages/mcp-server/README.md',
  skills: 'skills/README.md',
  providers: 'packages/provider/README.md',
  'app-profiles': 'packages/app-profiles/README.md',
  'capability-model': 'docs/capability-model.md',
  presets: 'packages/preset/README.md',
  setup: 'packages/setup/README.md',
};

export function localizedDocFile(file, locale) {
  return locale === 'zh-CN' ? file.replace(/\.md$/, '.zh-CN.md') : file;
}

export function localePrefix(locale) {
  return locale === 'zh-CN' ? 'zh/' : '';
}

const routesByFile = new Map(Object.entries(referenceDocs).flatMap(([id, file]) => [
  [file, `reference/${id}.html`],
  [localizedDocFile(file, 'zh-CN'), `${localePrefix('zh-CN')}reference/${id}.html`],
]));

export function referenceRoute(file) {
  return routesByFile.get(file);
}

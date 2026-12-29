import { expect, it } from 'vitest';
import type { ResolvedPreset } from '@mearl/preset';
import { parseBrowserUiSettings } from '../browserUiSettings';
import { resolveBrowserPresetSettings } from '../browserPresetSettings';

function makePreset(host: ResolvedPreset['defaults']['host']): ResolvedPreset {
  return {
    schemaVersion: 2,
    id: 'test',
    version: '2.0.0',
    chain: [],
    packages: {},
    skills: {},
    providers: {},
    bindings: { appProfiles: {} },
    defaults: { host, packages: {} },
    permissions: { origins: [] },
  };
}

it('keeps configuration overrides separate from package-owned operations and logins', () => {
  const preset = makePreset({ links: { docs: 'https://docs.example.test/' } });
  expect(
    resolveBrowserPresetSettings(
      preset,
      { host: { links: { docs: 'https://team.example.test/' } } },
      new Set(),
    ).extension?.links?.docs,
  ).toBe('https://team.example.test/');
  for (const extension of [
    { operations: {} },
    { logins: {} },
    { services: {} },
    { preferenceAliases: {} },
  ])
    expect(() => parseBrowserUiSettings(extension)).toThrow(
      'Settings cannot declare operations, logins, services, or preference aliases',
    );
});
it.each([
  { logins: { account: { url: 'javascript:alert(1)', title: { en: 'Account' } } } },
  { logins: { account: { url: 'https://u:p@example.test/', title: { en: 'Account' } } } },
  { logins: { account: { url: 'http://example.test/', title: { en: 'Account' } } } },
  {
    logins: {
      account: { url: 'https://example.test/', title: { en: 'Account' }, arbitrary: true },
    },
  },
  { operations: { lookup: { hook: 'identity.account', setting: 'language' } } },
  { operations: { lookup: { hook: 'identity.account', arbitrary: true } } },
  { links: { docs: 'file:///etc/hosts' } },
])('rejects unsafe or unsupported known settings %#', value =>
  expect(() => parseBrowserUiSettings(value)).toThrow(),
);
it('reports unknown extension fields as pending without claiming they are applied', () => {
  expect(parseBrowserUiSettings({ unknown: true })).toEqual({
    settings: {},
    pending: ['extension.unknown'],
  });
});

it('inherits fixed-destination link templates and encodes only supplied data', async () => {
  const { browserUiLink } = await import('../browserUiSettings');
  const template =
    'https://trace.example.test/#/query?id={traceId}&start={startTime}&end={endTime}';
  const result = resolveBrowserPresetSettings(
    makePreset({ linkTemplates: { trace: { template, title: { en: 'View trace' } } } }),
    {},
    new Set(),
  );
  expect(result.extension?.linkTemplates?.trace).toEqual({ template, title: { en: 'View trace' } });
  expect(result.pending).toEqual([]);
  expect(browserUiLink(template, { traceId: 'a&b/中文', startTime: 1, endTime: 2 })).toBe(
    'https://trace.example.test/#/query?id=a%26b%2F%E4%B8%AD%E6%96%87&start=1&end=2',
  );
  expect(() => browserUiLink(template, { traceId: 'id' })).toThrow('Missing link value');
  for (const value of [
    'https://{host}/?id={traceId}',
    'https://example.test/{traceId}',
    'https://example.test/#id={bad-token}',
    'javascript:alert(1)',
    'https://example.test/#id={unknown}',
  ])
    expect(() =>
      parseBrowserUiSettings({
        linkTemplates: { trace: { template: value, title: { en: 'Trace' } } },
      }),
    ).toThrow();
});

it('inherits template and message dictionaries while allowing focused preset overrides', () => {
  const rule = {
    id: 1,
    priority: 1,
    actionType: 'redirect',
    redirectType: 'url',
    regexSubstitution: '',
    redirectUrl: 'https://dev.example.test/',
    filterType: 'urlFilter',
    regexFilter: '',
    urlFilter: 'https://example.test/*',
    initiatorDomains: '',
    resourceTypes: ['main_frame'],
  };
  const preset = makePreset({
    messages: { accountTitle: { en: 'Accounts', zh_CN: '账号' } },
  });
  const settings = resolveBrowserPresetSettings(
    preset,
    { host: { messages: { accountTitle: { en: 'Team accounts' } } } },
    new Set(),
  );
  expect(settings.pending).toEqual([]);
  expect(settings.extension?.messages?.accountTitle).toEqual({
    en: 'Team accounts',
    zh_CN: '账号',
  });
  expect(preset.defaults.host.messages?.accountTitle.en).toBe('Accounts');
  for (const patch of [
    { actionType: 'arbitrary' },
    { requestHeaders: [{ header: 'x-test', operation: 'arbitrary', value: '' }] },
    { resourceTypes: ['unknown'] },
    { priority: 0 },
    { injected: 'code' },
  ])
    expect(() =>
      parseBrowserUiSettings({
        rulePresets: {
          redirect: {
            name: 'Development',
            description: { en: 'Use development assets' },
            rules: [{ ...rule, ...patch }],
          },
        },
      }),
    ).toThrow();
  for (const messages of [
    { accountTitle: { zh_CN: '缺少英文' } },
    { accountTitle: { en: 'Title', html: '<script>' } },
    { ['bad-key']: { en: 'Title' } },
  ])
    expect(() => parseBrowserUiSettings({ messages })).toThrow();
});

it('accepts legacy extension.captureState without leaving pending settings', () => {
  const { pending } = parseBrowserUiSettings({ captureState: { namespace: 'team' } });
  expect(pending).toEqual([]);
  for (const captureState of [
    { namespace: 'team', key: 'apiToken' },
    { namespace: '../team' },
    { namespace: '' },
    { namespace: 'A'.repeat(65) },
  ])
    expect(() => parseBrowserUiSettings({ captureState })).toThrow();
});

it('projects inherited tool directories as browser-only settings without pending fields', () => {
  const result = resolveBrowserPresetSettings(
    makePreset({
      toolCatalogs: { team: { url: 'https://example.com/tools.json', label: 'Team' } },
    }),
    { host: { toolCatalogs: { team: { label: 'Local team' } } } },
    new Set(),
  );
  expect(result.extension?.toolCatalogs).toEqual({
    team: { url: 'https://example.com/tools.json', label: 'Local team' },
  });
  expect(result.pending).toEqual([]);
});

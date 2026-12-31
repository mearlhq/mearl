import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  view: vi.fn(),
  pluginId: vi.fn(),
  input: vi.fn(),
  cachedTool: vi.fn(),
  preloadSandbox: vi.fn(),
  preloadRuntime: vi.fn(),
  preloadRules: vi.fn(),
  preloadChat: vi.fn(),
}));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: mocks.render }) }));
vi.mock('../Popup', () => ({
  Popup: () => null,
  initialPopupView: mocks.view,
  initialToolboxPluginId: mocks.pluginId,
  preloadRulesEditor: mocks.preloadRules,
  preloadAgentChat: mocks.preloadChat,
}));
vi.mock('../hooks/useJsonInput', () => ({ loadJsonInput: mocks.input }));
vi.mock('../components/Toolbox', () => ({ preloadSandboxToolPage: mocks.preloadSandbox }));
vi.mock('../../../shared/toolboxPageBundle', () => ({ readCachedToolboxTool: mocks.cachedTool }));
vi.mock('../../../shared/toolboxUiRuntime', () => ({
  preloadToolboxUiRuntime: mocks.preloadRuntime,
}));
vi.mock('../../panel/utils/config', () => ({ getConfig: async () => ({ language: 'en' }) }));
vi.mock('../../panel/utils/i18n', () => ({ initI18n: async () => {} }));
vi.mock('../../../shared/analytics', () => ({ initAnalytics: () => {} }));
vi.mock('../../../shared/fontSize', () => ({}));
import { mountPopup } from '../bootstrap';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pluginId.mockReturnValue(null);
  mocks.cachedTool.mockResolvedValue(null);
  mocks.preloadSandbox.mockResolvedValue(undefined);
  mocks.preloadRules.mockResolvedValue(undefined);
  mocks.preloadChat.mockResolvedValue(undefined);
  document.body.innerHTML = '<div id="root"></div>';
});

it('mounts a toolbox popup without starting formatter initialization', async () => {
  mocks.view.mockReturnValue('toolbox');
  await mountPopup();
  expect(mocks.input).not.toHaveBeenCalled();
  expect(mocks.render).toHaveBeenCalledOnce();
  expect(mocks.render.mock.calls[0][0].props.bootstrapInput).toBeUndefined();
  expect(mocks.render.mock.calls[0][0].props.bootstrapToolboxTool).toBeUndefined();
});

it('preloads cached toolbox tool and sandbox page when reopening a plugin tool', async () => {
  const cached = { tool: { id: 'plugin:tabs', title: 'Tabs' }, html: '<html></html>' };
  mocks.view.mockReturnValue('toolbox');
  mocks.pluginId.mockReturnValue('plugin:tabs');
  mocks.cachedTool.mockResolvedValue(cached);
  await mountPopup();
  expect(mocks.preloadRuntime).toHaveBeenCalledOnce();
  expect(mocks.preloadSandbox).toHaveBeenCalledOnce();
  expect(mocks.cachedTool).toHaveBeenCalledWith('plugin:tabs');
  expect(mocks.render.mock.calls[0][0].props.bootstrapToolboxTool).toEqual({
    id: 'plugin:tabs',
    cached,
  });
});

it('keeps transferred formatter data in the initial render', async () => {
  mocks.view.mockReturnValue('formatter');
  const input = { inputText: '{"saved":1}', isStandalonePage: true };
  mocks.input.mockResolvedValue(input);
  await mountPopup();
  expect(mocks.input).toHaveBeenCalledOnce();
  expect(mocks.preloadRules).not.toHaveBeenCalled();
  expect(mocks.preloadChat).not.toHaveBeenCalled();
  expect(mocks.render.mock.calls[0][0].props.bootstrapInput).toBe(input);
});

it('preloads only the matching lazy view chunk for rules and chat', async () => {
  mocks.view.mockReturnValue('rules');
  await mountPopup();
  expect(mocks.preloadRules).toHaveBeenCalledOnce();
  expect(mocks.preloadChat).not.toHaveBeenCalled();

  vi.clearAllMocks();
  mocks.pluginId.mockReturnValue(null);
  mocks.preloadChat.mockResolvedValue(undefined);
  mocks.view.mockReturnValue('chat');
  await mountPopup();
  expect(mocks.preloadChat).toHaveBeenCalledOnce();
  expect(mocks.preloadRules).not.toHaveBeenCalled();
});

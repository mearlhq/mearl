import { beforeEach, expect, it, vi } from 'vitest';
import { requestUiFixture, requestUiLoginFixture } from '../../../../test/fixtures/requestUi';

const mocks = vi.hoisted(() => ({ list: vi.fn(), select: vi.fn(), primitives: vi.fn() }));
vi.mock('@mearl/preset/bundles', async original => ({
  ...(await original<any>()),
  BrowserBundleStore: class {
    list = mocks.list;
  },
  selectRequestUi: mocks.select,
  selectCapabilityPrimitives: mocks.primitives,
}));

const emptySelected = () => ({ fieldDecorators: [], detailSections: [], actions: [] });

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.primitives.mockReturnValue({
    settings: {},
    operations: {},
    auth: {
      metadata: { url: requestUiLoginFixture.url, title: requestUiLoginFixture.title },
    },
  });
});

it('shares the initial bundle read across concurrent consumers', async () => {
  mocks.list.mockResolvedValue({ bundles: [], errors: [] });
  mocks.select.mockReturnValue(emptySelected());
  const state = await import('../browserRequestUiState');
  await Promise.all([state.ensureBrowserRequestUiState(), state.ensureBrowserRequestUiState()]);
  expect(mocks.list).toHaveBeenCalledOnce();
});

it('rereads when a change arrives while an older verified snapshot is loading', async () => {
  let finish!: (value: any) => void;
  mocks.list
    .mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      }),
    )
    .mockResolvedValue({ bundles: ['new'], errors: [] });
  mocks.select.mockImplementation((bundles: string[]) => ({
    ...requestUiFixture,
    apiLink: { ...requestUiFixture.apiLink!, revision: bundles[0] },
    detailSections: requestUiFixture.detailSections.map(section => ({
      ...section,
      revision: bundles[0],
    })),
    caseSaver: { ...requestUiFixture.caseSaver!, revision: bundles[0] },
  }));
  const state = await import('../browserRequestUiState');
  const first = state.refreshBrowserRequestUiState();
  const changed = state.refreshBrowserRequestUiState();
  finish({ bundles: ['old'], errors: [] });
  await Promise.all([first, changed]);
  expect(mocks.list).toHaveBeenCalledTimes(2);
  expect(state.getBrowserRequestUiState().primaryDetail?.revision).toBe('new');
  await state.ensureBrowserRequestUiState();
  expect(mocks.list).toHaveBeenCalledTimes(2);
});

it('rejects definitions that occupy another existing service setting and retains the current rendered definition', async () => {
  mocks.list.mockResolvedValue({ bundles: [], errors: [] });
  mocks.select.mockReturnValue({
    ...requestUiFixture,
    detailSections: [{ ...requestUiFixture.detailSections[0], settingRef: 'requestCasesEnabled' }],
  });
  const state = await import('../browserRequestUiState');
  await state.refreshBrowserRequestUiState();
  expect(state.getBrowserRequestUiState().selected).toBeNull();
});

it('clears selected metadata on uninstall instead of substituting a built-in service', async () => {
  mocks.list.mockResolvedValue({ bundles: [], errors: [] });
  mocks.select.mockReturnValue(requestUiFixture);
  const state = await import('../browserRequestUiState');
  await state.refreshBrowserRequestUiState();
  expect(state.getBrowserRequestUiState().selected).toEqual(requestUiFixture);
  expect(state.getBrowserRequestUiState().login).toEqual(requestUiLoginFixture);
  mocks.select.mockReturnValue(emptySelected());
  await state.refreshBrowserRequestUiState();
  expect(state.getBrowserRequestUiState()).toEqual({
    selected: null,
    revision: null,
    settingKey: null,
    primaryDetail: null,
    login: null,
  });
});

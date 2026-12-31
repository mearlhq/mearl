import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import english from '../../../locales/en/messages.json';
import chinese from '../../../locales/zh_CN/messages.json';
import { loadJsonInput, useJsonInput } from '../hooks/useJsonInput';

describe('useJsonInput', () => {
  let resolveStorageGet: (result: Record<string, unknown>) => void | Promise<void>;
  const readText = vi.fn<() => Promise<string>>();

  beforeEach(() => {
    readText.mockReset().mockResolvedValue('');
    vi.stubGlobal('navigator', { clipboard: { readText } });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    chrome.storage.local.get = vi.fn((_keys, callback) => {
      resolveStorageGet = callback;
    }) as unknown as typeof chrome.storage.local.get;
    chrome.tabs = {
      query: vi.fn().mockResolvedValue([{ url: 'https://example.com/current' }]),
    } as unknown as typeof chrome.tabs;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('当前页面数据确定前保持未初始化状态', async () => {
    const { result } = renderHook(() => useJsonInput());

    expect(result.current.isInitialized).toBe(false);

    await act(async () => {
      await resolveStorageGet({});
    });

    await waitFor(() => {
      expect(result.current.inputText).toBe('https://example.com/current');
      expect(result.current.isInitialized).toBe(true);
    });
  });

  it('translates the welcome content again when the interface language changes', () => {
    let messages = chinese;
    vi.spyOn(chrome.i18n, 'getMessage').mockImplementation(
      key => messages[key as keyof typeof messages]?.message ?? key,
    );
    const { result, rerender } = renderHook(() =>
      useJsonInput({ initialInput: { isStandalonePage: false } }),
    );
    expect(JSON.parse(result.current.inputText)).toMatchObject({
      name: chinese.welcomeSuccess.message,
      data: {
        description: chinese.welcomeDescription.message,
        tips: JSON.stringify({
          popup: chinese.welcomeTipPopup.message,
          panel: chinese.welcomeTipPanel.message,
          sidepanel: chinese.welcomeTipSidepanel.message,
          toolbox: chinese.welcomeTipToolbox.message,
        }),
      },
    });

    messages = english;
    rerender();
    expect(JSON.parse(result.current.inputText)).toMatchObject({
      name: english.welcomeSuccess.message,
      data: {
        description: english.welcomeDescription.message,
        tips: JSON.stringify({
          popup: english.welcomeTipPopup.message,
          panel: english.welcomeTipPanel.message,
          sidepanel: english.welcomeTipSidepanel.message,
          toolbox: english.welcomeTipToolbox.message,
        }),
      },
    });

    act(() => result.current.processInputText('{"manual":true}'));
    messages = chinese;
    rerender();
    expect(result.current.inputText).toBe('{"manual":true}');
  });

  it.each([null, '{"name":"mearl.welcome","data":"user input"}'])(
    'consumes a standalone transfer of %s and its expansion state',
    async jsonFormatterData => {
      window.history.replaceState(null, '', '/?standalone=1');
      const pending = loadJsonInput();
      await resolveStorageGet({ jsonFormatterData, jsonFormatterExpandedPaths: { root: true } });

      expect(await pending).toEqual({
        inputText: jsonFormatterData ?? undefined,
        isStandalonePage: true,
        expandedPaths: { root: true },
      });
      expect(chrome.storage.local.remove).toHaveBeenCalledWith([
        'jsonFormatterData',
        'jsonFormatterExpandedPaths',
        'jsonFormatterDiffBase',
      ]);
      expect(readText).not.toHaveBeenCalled();
    },
  );

  it('restores jsonFormatterDiffBase during standalone transfer', async () => {
    window.history.replaceState(null, '', '/?standalone=1');
    const pending = loadJsonInput();
    await resolveStorageGet({
      jsonFormatterData: '{"version":2}',
      jsonFormatterExpandedPaths: {},
      jsonFormatterDiffBase: '{"version":1}',
    });

    expect(await pending).toEqual({
      inputText: '{"version":2}',
      isStandalonePage: true,
      expandedPaths: {},
      diffBaseText: '{"version":1}',
    });
  });

  it.each([
    [null, '', 'https://example.com/current'],
    [null, '{"from":"clipboard"}', '{"from":"clipboard"}'],
    ['{"from":"standalone"}', '', 'https://example.com/current'],
  ])(
    'keeps toolbar input separate from stored transfer %s',
    async (jsonFormatterData, clipboard, expected) => {
      readText.mockResolvedValue(clipboard);
      vi.mocked(chrome.storage.local.remove).mockClear();
      const { result } = renderHook(() => useJsonInput());
      await act(async () => {
        await resolveStorageGet({ jsonFormatterData });
      });

      expect(result.current.inputText).toBe(expected);
      expect(result.current.isStandalonePage).toBe(false);
      expect(chrome.storage.local.remove).not.toHaveBeenCalled();
    },
  );

  it('defers input until the formatter opens and reuses reads across view switches', async () => {
    window.history.replaceState(null, '', '/?standalone=1');
    const { result, rerender } = renderHook(
      ({ enabled }) => useJsonInput({ enableAutoLoad: enabled }),
      { initialProps: { enabled: false } },
    );
    expect(chrome.storage.local.get).not.toHaveBeenCalled();
    expect(chrome.tabs.query).not.toHaveBeenCalled();
    expect(result.current.isInitialized).toBe(false);
    rerender({ enabled: true });
    rerender({ enabled: false });
    await act(async () => {
      await resolveStorageGet({ jsonFormatterData: '{"saved":1}' });
    });
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.isInitialized).toBe(true));
    expect(result.current.inputText).toContain('saved');
    rerender({ enabled: false });
    rerender({ enabled: true });
    expect(chrome.storage.local.get).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.query).toHaveBeenCalledTimes(1);
    expect(readText).not.toHaveBeenCalled();
  });

  it.each([
    [' {"from":"clipboard"}\n', { from: 'clipboard' }],
    ['[1,2]', [1, 2]],
  ])('auto-pastes JSON %s and exposes the page URL for undo', async (text, parsed) => {
    readText.mockResolvedValue(text);
    const { result } = renderHook(() => useJsonInput());
    await act(async () => {
      await resolveStorageGet({});
    });

    expect(result.current.inputText).toBe(text.trim());
    expect(result.current.parsedClipboardInput?.parsed).toEqual(parsed);
    expect(result.current.autoPasteUndoInput).toBe('https://example.com/current');
  });

  it.each([
    '',
    'plain text',
    'https://example.com/copied',
    'a=1&b=2',
    'false',
    '"https://example.com/quoted"',
    'prefix {"value":1}',
    '{"value":1,}',
  ])('keeps the current URL for non-JSON clipboard text %s', async text => {
    readText.mockResolvedValue(text);
    const { result } = renderHook(() => useJsonInput());
    await act(async () => {
      await resolveStorageGet({});
    });

    expect(result.current.inputText).toBe('https://example.com/current');
    expect(result.current.autoPasteUndoInput).toBeUndefined();
  });

  it('keeps the current URL when clipboard access is denied', async () => {
    readText.mockRejectedValue(new Error('Document is not focused'));
    const { result } = renderHook(() => useJsonInput());
    await act(async () => {
      await resolveStorageGet({});
    });

    expect(result.current.inputText).toBe('https://example.com/current');
    expect(result.current.autoPasteUndoInput).toBeUndefined();
  });

  it('reads the clipboard when the newly opened popup gets focus', async () => {
    vi.mocked(document.hasFocus).mockReturnValue(false);
    readText.mockResolvedValue('{"from":"clipboard"}');
    const { result } = renderHook(() => useJsonInput());
    await act(async () => {
      await resolveStorageGet({});
    });
    expect(readText).not.toHaveBeenCalled();

    await act(async () => {
      vi.mocked(document.hasFocus).mockReturnValue(true);
      window.dispatchEvent(new Event('focus'));
    });

    expect(result.current.inputText).toBe('{"from":"clipboard"}');
    expect(result.current.autoPasteUndoInput).toBe('https://example.com/current');
  });

  it('restores the welcome content in the current language when there is no page URL', async () => {
    let messages = chinese;
    vi.spyOn(chrome.i18n, 'getMessage').mockImplementation(
      key => messages[key as keyof typeof messages]?.message ?? key,
    );
    vi.mocked(chrome.tabs.query).mockResolvedValue([]);
    readText.mockResolvedValue('{"from":"clipboard"}');
    const { result } = renderHook(() => useJsonInput());
    await act(async () => {
      await resolveStorageGet({});
    });

    expect(result.current.inputText).toBe('{"from":"clipboard"}');
    const undoInput = result.current.autoPasteUndoInput;
    expect(undoInput).toBeNull();

    messages = english;
    act(() => result.current.setInputText(undoInput));

    expect(JSON.parse(result.current.inputText)).toMatchObject({
      name: english.welcomeSuccess.message,
      data: { description: english.welcomeDescription.message },
    });
  });

  it('keeps user input if the initial clipboard read resolves after a manual paste', async () => {
    let resolveClipboard!: (text: string) => void;
    readText.mockReturnValue(new Promise(resolve => (resolveClipboard = resolve)));
    const { result } = renderHook(() => useJsonInput());
    await act(async () => {
      await resolveStorageGet({});
    });
    act(() => result.current.processInputText('{"manual":true}'));
    await act(async () => resolveClipboard('{"automatic":true}'));

    expect(result.current.inputText).toBe('{"manual":true}');
    expect(result.current.autoPasteUndoInput).toBeUndefined();
  });
});

it('renders prepared input and expansion paths without reloading or consuming another transfer', () => {
  const snapshot = {
    inputText: 'https://example.com/prepared',
    isStandalonePage: true,
    expandedPaths: { root: true },
  };
  const restore = vi.fn();
  vi.mocked(chrome.storage.local.get).mockClear();
  const { result } = renderHook(() =>
    useJsonInput({ initialInput: snapshot, onExpandedPathsRestore: restore }),
  );
  expect(result.current.inputText).toBe(snapshot.inputText);
  expect(result.current.isInitialized).toBe(true);
  expect(result.current.isStandalonePage).toBe(true);
  expect(chrome.storage.local.get).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
});

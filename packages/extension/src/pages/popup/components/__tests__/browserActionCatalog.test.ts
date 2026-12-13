import { describe, expect, it, vi } from 'vitest';
import {
  BROWSER_ACTION_SPECS,
  buildActionPayload,
  defaultFormValues,
  extractScreenshotPreview,
  extractSnapshotPreview,
  extractTabListPreview,
  formatMearlCliCommand,
  isActionSupported,
} from '../browserActionCatalog';

vi.mock('../../../panel/utils/i18n', () => ({
  getCurrentLanguage: () => 'en-US',
  t: (key: string, subs?: string | string[]) => {
    if (!subs) return key;
    const list = Array.isArray(subs) ? subs : [subs];
    return `${key}:${list.join(',')}`;
  },
}));

function getSpec(id: string) {
  const spec = BROWSER_ACTION_SPECS.find(item => item.id === id);
  if (!spec) throw new Error(`Missing spec: ${id}`);
  return spec;
}

describe('browserActionCatalog', () => {
  it('builds structured payloads for nested and special actions', () => {
    const snapshotSpec = getSpec('page_snapshot');
    expect(
      buildActionPayload(
        snapshotSpec,
        {
          ...defaultFormValues(snapshotSpec),
          mode: 'full',
          queryText: 'Submit',
          queryRole: 'button',
        },
        42,
      ),
    ).toEqual({
      payload: {
        tabId: 42,
        mode: 'full',
        query: { text: 'Submit', role: 'button' },
      },
    });

    const callToolSpec = getSpec('page_call_tool');
    expect(
      buildActionPayload(
        callToolSpec,
        {
          ...defaultFormValues(callToolSpec),
          toolRef: 'webmcp:12345678-1234-1234-1234-1234567890ab',
          arguments: '{"query":"flights"}',
        },
        12,
      ),
    ).toEqual({
      payload: {
        tabId: 12,
        toolRef: 'webmcp:12345678-1234-1234-1234-1234567890ab',
        arguments: { query: 'flights' },
      },
    });

    const dragSpec = getSpec('page_drag');
    expect(
      buildActionPayload(
        dragSpec,
        { ...defaultFormValues(dragSpec), from: '@e1', to: '{"x":200,"y":300}' },
        7,
      ),
    ).toEqual({
      payload: {
        tabId: 7,
        from: '@e1',
        to: { x: 200, y: 300 },
      },
    });

    const timezoneSpec = getSpec('set_timezone');
    expect(buildActionPayload(timezoneSpec, { timezone: '' }, 5)).toEqual({
      payload: { tabId: 5, timezone: '' },
    });

    const recordSpec = getSpec('page_record');
    expect(
      buildActionPayload(
        recordSpec,
        {
          ...defaultFormValues(recordSpec),
          operation: 'stop',
          recordingId: 'rec-1',
          maxWidth: '1280',
          audio: true,
        },
        5,
      ),
    ).toEqual({
      payload: { operation: 'stop', recordingId: 'rec-1' },
    });
    expect(
      buildActionPayload(
        recordSpec,
        { ...defaultFormValues(recordSpec), operation: 'start', recordingId: 'stale-rec' },
        5,
      ),
    ).toEqual({
      payload: { tabId: 5, operation: 'start' },
    });

    const eventsSpec = getSpec('get_events');
    expect(
      buildActionPayload(eventsSpec, { ...defaultFormValues(eventsSpec), after: 'cursor-9' }, 5),
    ).toEqual({
      payload: { tabId: 5, limit: 20, after: 'cursor-9' },
    });
  });

  it('preserves whitespace for text/cookie/key fields and strips disallowed operation keys', () => {
    const typeSpec = getSpec('page_type');
    expect(
      buildActionPayload(
        typeSpec,
        { ...defaultFormValues(typeSpec), selector: '#q', text: '  hello  ' },
        3,
      ),
    ).toEqual({
      payload: { tabId: 3, selector: '#q', text: '  hello  ' },
    });

    const pressSpec = getSpec('page_press');
    expect(buildActionPayload(pressSpec, { ...defaultFormValues(pressSpec), key: ' ' }, 3)).toEqual(
      {
        payload: { tabId: 3, key: ' ' },
      },
    );

    const sessionSpec = getSpec('session_manage');
    expect(
      buildActionPayload(
        sessionSpec,
        { operation: 'new', sessionId: 'old-id', reason: 'stale' },
        null,
      ),
    ).toEqual({
      payload: { operation: 'new' },
    });
    expect(
      buildActionPayload(
        sessionSpec,
        { operation: 'resume', sessionId: 'sess-1', reason: 'stale' },
        null,
      ),
    ).toEqual({
      payload: { operation: 'resume', sessionId: 'sess-1' },
    });

    const ruleSpec = getSpec('set_rule');
    expect(
      buildActionPayload(
        ruleSpec,
        {
          ...defaultFormValues(ruleSpec),
          enabled: false,
          ruleId: '9',
          filter: '||example.test/*',
          description: 'leftover',
        },
        null,
      ),
    ).toEqual({
      payload: { enabled: false, ruleId: 9 },
    });
  });

  it('validates missing required fields while preserving defaults for JSON template sync', () => {
    const clickSpec = getSpec('page_click');
    expect(buildActionPayload(clickSpec, defaultFormValues(clickSpec), null).error).toBe(
      'browserConsoleErrorSelectTab',
    );

    const evalSpec = getSpec('page_eval');
    const evalBuilt = buildActionPayload(evalSpec, defaultFormValues(evalSpec), 1);
    expect(evalBuilt.error).toBe('browserConsoleErrorRequiredField:Expression');
    expect(evalBuilt.payload).toEqual({ tabId: 1, awaitPromise: true });

    expect(
      buildActionPayload(
        evalSpec,
        { ...defaultFormValues(evalSpec), expression: '1+1', args: '[bad' },
        1,
      ).error,
    ).toBe('browserConsoleErrorInvalidJson:Args (JSON array)');

    const groupSpec = getSpec('tab_group');
    expect(
      buildActionPayload(groupSpec, { ...defaultFormValues(groupSpec), tabIds: ',,,' }, null).error,
    ).toBe('browserConsoleErrorRequiredField:Tab IDs (CSV)');
  });

  it('filters actions accurately against capabilities and transport', () => {
    const caps = {
      actions: ['get_capabilities', 'tab_list', 'page_snapshot'],
      devicePresets: [],
      apps: { status: 'available' as const, entries: [], issues: [] },
      limitations: [],
      help: { skill: 'mearl', commands: [] },
    };

    expect(isActionSupported(getSpec('page_snapshot'), caps, 'provider')).toBe(true);
    expect(isActionSupported(getSpec('page_eval'), caps, 'provider')).toBe(false);
    expect(isActionSupported(getSpec('session_list'), caps, 'provider')).toBe(true);
    expect(isActionSupported(getSpec('browser_release'), caps, 'provider')).toBe(false);
    expect(isActionSupported(getSpec('browser_release'), caps, 'extension')).toBe(true);
  });

  it('extracts screenshot, snapshot with refHints, and tab list previews', () => {
    expect(
      extractScreenshotPreview({
        meta: { format: 'jpeg', width: 800, height: 600, size: 1024 },
        data: 'abc',
      }),
    ).toEqual({
      dataUrl: 'data:image/jpeg;base64,abc',
      format: 'jpeg',
      width: 800,
      height: 600,
      size: 1024,
      title: undefined,
      url: undefined,
    });

    expect(
      extractSnapshotPreview({
        snapshot:
          '@e882 [RootWebArea "Dashboard"]\n@e590 [link "Skip to content"]\n- button "Go" [@e2]\n@e590 [link "Skip to content"]',
        mode: 'interactive',
        outputNodeCount: 4,
      }),
    ).toMatchObject({
      mode: 'interactive',
      outputNodeCount: 4,
      refs: ['@e590', '@e2'],
      refHints: {
        '@e590': 'link "Skip to content"',
        '@e2': 'button "Go"',
      },
    });

    expect(
      extractTabListPreview({
        tabs: [{ tabId: 1, title: 'A' }, { invalid: true }],
      }),
    ).toEqual([{ tabId: 1, title: 'A' }]);
  });

  it('formats shell-safe mearl CLI commands with optional payload and browser quoting', () => {
    expect(formatMearlCliCommand('tab_list', {}, 'chrome-main')).toBe(
      'mearl tab_list --browser chrome-main',
    );
    expect(
      formatMearlCliCommand('page_snapshot', { tabId: 202, mode: 'interactive' }, 'chrome-main'),
    ).toBe(
      `mearl page_snapshot --browser chrome-main --payload '{"tabId":202,"mode":"interactive"}'`,
    );
    expect(
      formatMearlCliCommand(
        'page_type',
        { tabId: 1, selector: '#q', text: "it's ok" },
        'my browser',
      ),
    ).toBe(
      `mearl page_type --browser 'my browser' --payload '{"tabId":1,"selector":"#q","text":"it'\\''s ok"}'`,
    );
  });
});

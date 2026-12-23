import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { BROWSER_DEVICE_PRESET_NAMES } from '@mearl/client';

const state = vi.hoisted(() => ({
  handlers: new Map<unknown, (request?: any, extra?: any) => Promise<any>>(),
  executeScript: vi.fn(),
  saveArtifact: vi.fn().mockResolvedValue(undefined),
  invoke: vi
    .fn()
    .mockImplementation(async (action: string) =>
      action === 'page_eval' ? { result: 'business' } : { clicked: true },
    ),
}));

vi.mock('@modelcontextprotocol/sdk/server/index.js', () => ({
  Server: class {
    setRequestHandler(schema: unknown, handler: (request?: any) => Promise<any>) {
      state.handlers.set(schema, handler);
    }
    async connect() {}
  },
}));
vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({ StdioServerTransport: class {} }));
vi.mock('@mearl/client', async importOriginal => ({
  ...(await importOriginal<typeof import('@mearl/client')>()),
  invoke: state.invoke,
  saveArtifact: state.saveArtifact,
}));
vi.mock('@mearl/client/script', () => ({ executeScript: state.executeScript }));
vi.mock('fs', async importOriginal => ({
  ...(await importOriginal<typeof import('fs')>()),
  writeFileSync: vi.fn(),
  appendFileSync: vi.fn(),
  existsSync: vi.fn().mockReturnValue(true),
  readFileSync: vi.fn().mockReturnValue(
    JSON.stringify({
      tabId: 9,
      apiName: 'cart.query',
      mockData: { ok: true },
    }),
  ),
}));

const originalArgv = [...process.argv];

beforeAll(async () => {
  process.argv = originalArgv.slice(0, 2);
  vi.spyOn(process, 'on').mockReturnValue(process);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await import('../index.js');
});

afterAll(() => {
  process.argv = originalArgv;
  vi.restoreAllMocks();
});

describe('MCP consolidated tool contracts', () => {
  it('exposes the 20 consolidated tools without duplicate names and rejects removed names', async () => {
    const { tools } = await state.handlers.get(ListToolsRequestSchema)!();
    const names = tools.map((tool: any) => tool.name);
    expect(tools).toHaveLength(20);
    expect(new Set(names).size).toBe(20);
    for (const tool of tools) {
      if (tool.name === 'plugin_invoke') {
        expect(tool.inputSchema.properties).not.toHaveProperty('session');
      } else {
        expect(tool.inputSchema.properties).toHaveProperty('session');
      }
    }
    const interact = tools.find((tool: any) => tool.name === 'browser_page_interact');
    expect(interact.inputSchema.properties.dragMode).not.toHaveProperty('default');
    expect(interact.inputSchema.properties.durationMs).not.toHaveProperty('default');
    expect(interact.inputSchema.properties.distance).not.toHaveProperty('default');
    const media = tools.find((tool: any) => tool.name === 'browser_page_media');
    expect(media.inputSchema.properties.observe).not.toHaveProperty('default');
    expect(media.inputSchema.properties.diagnostics).not.toHaveProperty('default');
    const pageType = tools.find((tool: any) => tool.name === 'browser_page_type');
    expect(pageType.inputSchema.required).toEqual(['tabId', 'text']);
    expect(pageType.inputSchema.properties).toHaveProperty('typeMode');
    const pageClick = tools.find((tool: any) => tool.name === 'browser_page_click');
    expect(pageClick.inputSchema.properties).toHaveProperty('button');
    expect(pageClick.inputSchema.properties).toHaveProperty('clickCount');

    const call = state.handlers.get(CallToolRequestSchema)!;
    for (const removed of [
      'browser_list',
      'browser_select_browser',
      'browser_get_capabilities',
      'browser_request_permission',
      'session_list',
      'browser_tab_open',
      'browser_get_requests',
      'browser_set_mock',
      'browser_set_device_emulation',
      'browser_page_hover',
      'browser_page_frames',
      'browser_page_call_tool',
      'browser_page_upload',
      'browser_page_record',
    ]) {
      const result = await call({ params: { name: removed, arguments: {} } });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Unknown tool');
    }
  });

  it('routes browser_manage list, select, capabilities, request_permission, and lifecycle operations', async () => {
    const { tools } = await state.handlers.get(ListToolsRequestSchema)!();
    const manage = tools.find((tool: any) => tool.name === 'browser_manage');
    expect(manage.inputSchema.properties).toMatchObject({
      connector: { type: 'string' },
      local: { type: 'boolean' },
      provider: { type: 'string' },
      launchForm: { required: ['values'] },
      app: { type: 'string' },
      domain: { type: 'string' },
    });

    const call = state.handlers.get(CallToolRequestSchema)!;
    const discovery = { provider: 'mobile', launchForm: { variant: 'ios', values: {} } };
    await call({
      params: { name: 'browser_manage', arguments: { operation: 'list', ...discovery } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('browser_list', discovery, { local: true });

    await call({ params: { name: 'browser_manage', arguments: { operation: 'list' } } });
    expect(state.invoke).toHaveBeenLastCalledWith('browser_list', {}, {});

    const connector = 'lab-phone';
    await call({
      params: { name: 'browser_manage', arguments: { operation: 'list', ...discovery, connector } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('browser_list', discovery, { connector });

    await call({
      params: { name: 'browser_manage', arguments: { operation: 'select', browser: '' } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'browser_manage',
      { operation: 'select', browser: '' },
      {},
    );

    await call({
      params: {
        name: 'browser_manage',
        arguments: { operation: 'capabilities', app: 'example/app', browser: 'test-browser' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'get_capabilities',
      { app: 'example/app' },
      { browser: 'test-browser' },
    );

    await call({
      params: {
        name: 'browser_manage',
        arguments: { operation: 'request_permission', domain: 'example.com', session: 's_1' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'request_permission',
      { domain: 'example.com' },
      { session: 's_1' },
    );

    const launch = {
      provider: 'mobile',
      operation: 'launch',
      providerOptions: { platform: 'ios', deviceId: 'fixture-phone' },
    };
    await call({ params: { name: 'browser_manage', arguments: { ...launch, local: true } } });
    expect(state.invoke).toHaveBeenLastCalledWith('browser_manage', launch, { local: true });
    await call({ params: { name: 'browser_manage', arguments: { ...launch, connector } } });
    expect(state.invoke).toHaveBeenLastCalledWith('browser_manage', launch, { connector });

    const invalidHost = await call({
      params: { name: 'browser_manage', arguments: { ...launch, local: true, connector } },
    });
    expect(invalidHost.isError).toBe(true);
    expect(invalidHost.content[0].text).toContain('Use either a nonempty connector or local: true');
  });

  it('routes session_manage list and lifecycle operations', async () => {
    const call = state.handlers.get(CallToolRequestSchema)!;
    await call({
      params: { name: 'session_manage', arguments: { operation: 'list', browser: 'chrome-a' } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('session_list', {}, { browser: 'chrome-a' });

    await call({
      params: {
        name: 'session_manage',
        arguments: { operation: 'end', sessionId: 's_1', keepTabIds: [3], session: 's_1' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'session_manage',
      { operation: 'end', sessionId: 's_1', keepTabIds: [3] },
      { session: 's_1' },
    );
  });

  it('routes browser_tab, browser_diagnostics, browser_intercept, and browser_environment', async () => {
    const call = state.handlers.get(CallToolRequestSchema)!;

    await call({
      params: {
        name: 'browser_tab',
        arguments: { operation: 'open', url: 'https://example.com', session: 'new' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'tab_open',
      { url: 'https://example.com' },
      { session: 'new' },
    );

    await call({
      params: { name: 'browser_tab', arguments: { operation: 'list', session: 's_1' } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('tab_list', {}, { session: 's_1' });

    await call({
      params: { name: 'browser_diagnostics', arguments: { operation: 'checkpoint', tabId: 5 } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('tab_checkpoint', { tabId: 5 }, {});

    await call({
      params: {
        name: 'browser_diagnostics',
        arguments: { operation: 'requests', tabId: 5, limit: 15, filter: 'cart' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'get_requests',
      { tabId: 5, count: 15, filter: 'cart' },
      {},
    );

    await call({
      params: {
        name: 'browser_diagnostics',
        arguments: { operation: 'requests', tabId: 5, count: 8, limit: 15 },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('get_requests', { tabId: 5, count: 8 }, {});

    state.invoke.mockResolvedValueOnce({
      meta: { count: 20, totalMatched: 20, totalInBuffer: 20 },
      requests: [{ apiName: 'cart.query', responseBody: 'x'.repeat(60_000) }],
    });
    const largeReqRes = await call({
      params: {
        name: 'browser_diagnostics',
        arguments: { operation: 'requests', tabId: 5, limit: 20 },
      },
    });
    expect(largeReqRes.content[0].text).toContain('Use "fields: [...]"');
    expect(largeReqRes.content[0].text).toContain('Reduce "count" from 20');

    state.invoke.mockResolvedValueOnce({
      meta: { count: 80, totalMatched: 80, totalInBuffer: 80 },
      logs: [{ message: 'y'.repeat(60_000) }],
    });
    const largeLogsRes = await call({
      params: {
        name: 'browser_diagnostics',
        arguments: { operation: 'logs', tabId: 5, limit: 80 },
      },
    });
    expect(largeLogsRes.content[0].text).toContain('Reduce "limit" from 80');
    expect(largeLogsRes.content[0].text).toContain('Filter by specific "level"');

    await call({
      params: {
        name: 'browser_diagnostics',
        arguments: { operation: 'events', tabId: 5, event_type: 'CLK' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'get_events',
      { tabId: 5, event_type: 'CLK' },
      {},
    );

    await call({
      params: {
        name: 'browser_intercept',
        arguments: { operation: 'set_mock', payloadFile: '/tmp/mock.json' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'set_mock',
      { tabId: 9, apiName: 'cart.query', mockData: { ok: true } },
      {},
    );

    await call({
      params: { name: 'browser_intercept', arguments: { operation: 'get_rules' } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('get_rules', {}, {});

    await call({
      params: {
        name: 'browser_environment',
        arguments: { operation: 'device', tabId: 5, enabled: true, preset: 'iphone-17-pro' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'set_device_emulation',
      { tabId: 5, enabled: true, preset: 'iphone-17-pro' },
      {},
    );

    await call({
      params: {
        name: 'browser_environment',
        arguments: { operation: 'get_cookie', tabId: 5, name: 'feature_flag' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'get_cookie',
      { tabId: 5, name: 'feature_flag' },
      {},
    );
  });

  it('routes browser_page_inspect, browser_page_interact, browser_page_eval, and browser_page_media', async () => {
    const call = state.handlers.get(CallToolRequestSchema)!;

    await call({
      params: { name: 'browser_page_inspect', arguments: { tabId: 2, target: 'frames' } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('page_frames', { tabId: 2 }, {});

    await call({
      params: { name: 'browser_page_inspect', arguments: { tabId: 2, selector: '.card' } },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_inspect',
      { tabId: 2, selector: '.card' },
      {},
    );

    await call({
      params: {
        name: 'browser_page_interact',
        arguments: { operation: 'scroll', tabId: 2, direction: 'down', distance: 400 },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_scroll',
      { tabId: 2, direction: 'down', distance: 400 },
      {},
    );

    await call({
      params: {
        name: 'browser_page_eval',
        arguments: { tabId: 2, toolRef: 'w1', arguments: { id: '42' } },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_call_tool',
      { tabId: 2, toolRef: 'w1', arguments: { id: '42' } },
      {},
    );

    const invalidEvalBoth = await call({
      params: {
        name: 'browser_page_eval',
        arguments: { tabId: 2, expression: '1', toolRef: 'w1' },
      },
    });
    expect(invalidEvalBoth.isError).toBe(true);

    const invalidEvalNeither = await call({
      params: { name: 'browser_page_eval', arguments: { tabId: 2 } },
    });
    expect(invalidEvalNeither.isError).toBe(true);

    const invalidEvalArgs = await call({
      params: {
        name: 'browser_page_eval',
        arguments: { tabId: 2, expression: '1', arguments: { a: 1 } },
      },
    });
    expect(invalidEvalArgs.isError).toBe(true);
    expect(invalidEvalArgs.content[0].text).toContain('toolRef');

    const missingSelectBrowser = await call({
      params: { name: 'browser_manage', arguments: { operation: 'select' } },
    });
    expect(missingSelectBrowser.isError).toBe(true);

    const blankPermissionDomain = await call({
      params: {
        name: 'browser_manage',
        arguments: { operation: 'request_permission', domain: '   ' },
      },
    });
    expect(blankPermissionDomain.isError).toBe(true);

    await call({
      params: {
        name: 'browser_page_media',
        arguments: {
          operation: 'upload',
          browser: 'b_upload',
          tabId: 2,
          selector: '#file',
          files: [{ filePath: '/tmp/a.png' }],
        },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_upload',
      { tabId: 2, selector: '#file', files: [{ filePath: '/tmp/a.png' }] },
      { browser: 'b_upload' },
    );

    const invalidUploadOutput = await call({
      params: {
        name: 'browser_page_media',
        arguments: {
          operation: 'upload',
          tabId: 2,
          selector: '#file',
          outputPath: '/tmp/nope.png',
        },
      },
    });
    expect(invalidUploadOutput.isError).toBe(true);

    state.invoke.mockResolvedValueOnce({ download: { artifactId: 'dl_1' } });
    const downloadRes = await call({
      params: {
        name: 'browser_page_media',
        arguments: {
          operation: 'download',
          browser: 'b_dl',
          tabId: 2,
          trigger: { selector: '#dl' },
          outputPath: '/tmp/report.csv',
          observe: {},
          diagnostics: false,
        },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_download',
      { tabId: 2, trigger: { selector: '#dl' } },
      { browser: 'b_dl' },
    );
    expect(state.saveArtifact).toHaveBeenLastCalledWith({ artifactId: 'dl_1' }, '/tmp/report.csv', {
      browser: 'b_dl',
    });
    expect(JSON.parse(downloadRes.content[0].text)).toMatchObject({
      outputPath: '/tmp/report.csv',
    });

    await call({
      params: {
        name: 'browser_page_media',
        arguments: { operation: 'record_start', tabId: 2, browser: 'b_1', observe: {} },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_record',
      { operation: 'start', tabId: 2 },
      { browser: 'b_1' },
    );

    await call({
      params: {
        name: 'browser_page_media',
        arguments: { operation: 'record_status', recordingId: 'r_1', browser: 'b_1' },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_record',
      { operation: 'status', recordingId: 'r_1' },
      { browser: 'b_1' },
    );

    const invalidRecordStatusOutput = await call({
      params: {
        name: 'browser_page_media',
        arguments: {
          operation: 'record_status',
          recordingId: 'r_1',
          outputPath: '/tmp/out.mp4',
        },
      },
    });
    expect(invalidRecordStatusOutput.isError).toBe(true);

    state.invoke.mockResolvedValueOnce({ recording: { artifactId: 'rec_1' } });
    const stopRes = await call({
      params: {
        name: 'browser_page_media',
        arguments: {
          operation: 'record_stop',
          browser: 'b_1',
          recordingId: 'r_1',
          outputPath: '/tmp/out.mp4',
          session: 's_1',
        },
      },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_record',
      { operation: 'stop', recordingId: 'r_1' },
      { browser: 'b_1', session: 's_1' },
    );
    expect(state.saveArtifact).toHaveBeenLastCalledWith({ artifactId: 'rec_1' }, '/tmp/out.mp4', {
      browser: 'b_1',
      session: 's_1',
    });
    expect(JSON.parse(stopRes.content[0].text)).toMatchObject({ outputPath: '/tmp/out.mp4' });

    const invalidRecordOutput = await call({
      params: {
        name: 'browser_page_media',
        arguments: { operation: 'record_start', tabId: 2, outputPath: '/tmp/out.mp4' },
      },
    });
    expect(invalidRecordOutput.isError).toBe(true);
    expect(invalidRecordOutput.content[0].text).toContain('record_stop');
  });

  it('bounds the final script response while retaining execution and session metadata', async () => {
    state.executeScript.mockResolvedValueOnce({
      success: true,
      stdout: 'x'.repeat(1024 * 1024),
      stderr: '',
      executionStopped: true,
      mayHaveLateEffects: false,
      pendingActions: [],
      session: { sessionId: 's_existing' },
    });
    const result = await state.handlers.get(CallToolRequestSchema)!({
      params: { name: 'browser_run_code', arguments: { code: 'console.log(data)' } },
    });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      error: { code: 'RESPONSE_TOO_LARGE' },
      success: true,
      executionStopped: true,
      mayHaveLateEffects: false,
      pendingActions: [],
      session: { sessionId: 's_existing' },
    });
    expect(result.content[0].text.length).toBeLessThan(16384);
  });

  it('runs code with SDK routing and propagates MCP cancellation and script failures', async () => {
    const { tools } = await state.handlers.get(ListToolsRequestSchema)!();
    const tool = tools.find((tool: any) => tool.name === 'browser_run_code');
    expect(tool.inputSchema.required).toEqual(['code']);
    const controller = new AbortController();
    const value = {
      success: false,
      stdout: 'partial\n',
      stderr: '',
      error: { code: 'SCRIPT_TIMEOUT' },
      executionStopped: true,
      mayHaveLateEffects: true,
      pendingActions: ['pageClick'],
      session: { sessionId: 's_existing' },
    };
    state.executeScript.mockResolvedValueOnce(value);
    const result = await state.handlers.get(CallToolRequestSchema)!(
      {
        params: {
          name: 'browser_run_code',
          arguments: {
            code: 'await mearl.tabList();',
            browser: 'chosen',
            session: 's_existing',
            timeoutSec: 30,
          },
        },
      },
      { signal: controller.signal },
    );
    expect(state.executeScript).toHaveBeenCalledWith('await mearl.tabList();', {
      browser: 'chosen',
      session: 's_existing',
      executionTimeoutSec: 30,
      source: 'mcp',
      signal: controller.signal,
    });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toEqual(value);
  });

  it('advertises and forwards visible screenshots while keeping pixels separate from session metadata', async () => {
    const { tools } = await state.handlers.get(ListToolsRequestSchema)!();
    const screenshot = tools.find((tool: any) => tool.name === 'browser_page_screenshot');
    expect(screenshot.annotations.readOnlyHint).toBe(true);
    expect(screenshot.inputSchema.properties.captureMode.enum).toEqual(['cdp', 'visible']);
    state.invoke.mockResolvedValueOnce({
      data: 'pixels',
      meta: { format: 'png' },
      session: { sessionId: 's_fixture', status: 'active' },
    });
    const result = await state.handlers.get(CallToolRequestSchema)!({
      params: { name: 'browser_page_screenshot', arguments: { tabId: 7, captureMode: 'visible' } },
    });
    expect(state.invoke.mock.calls.at(-1)?.[1]).toMatchObject({ tabId: 7, captureMode: 'visible' });
    expect(result.content[0]).toEqual({ type: 'image', data: 'pixels', mimeType: 'image/png' });
    expect(JSON.parse(result.content[1].text)).toEqual({
      meta: { format: 'png' },
      session: { sessionId: 's_fixture', status: 'active' },
    });
  });

  it('offers business plugin invocation without exposing host service tools', async () => {
    const { tools } = await state.handlers.get(ListToolsRequestSchema)!();
    expect(
      tools.filter((tool: any) => tool.name.startsWith('plugin_')).map((tool: any) => tool.name),
    ).toEqual(['plugin_invoke']);
    for (const name of ['plugin_task', 'plugin_state', 'plugin_page', 'plugin_model']) {
      const result = await state.handlers.get(CallToolRequestSchema)!({
        params: { name, arguments: { operation: 'list' } },
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Unknown tool');
    }
  });

  it('retains the session handle and execution state when a result exceeds the response limit', async () => {
    state.invoke.mockResolvedValueOnce({
      snapshot: 'x'.repeat(1024 * 1024 + 1),
      session: {
        sessionId: 'session-id',
        browserId: 'browser-id',
        transport: 'cdp',
        status: 'active',
        generation: 1,
      },
      failedStep: 1,
      completedSteps: 1,
      totalSteps: 2,
      stage: 'dispatch-uncertain',
    });
    const result = await state.handlers.get(CallToolRequestSchema)!({
      params: { name: 'browser_page_snapshot', arguments: { tabId: 1, session: 'new' } },
    });
    const diagnostic = JSON.parse(result.content[0].text);
    expect(diagnostic).toMatchObject({
      error: { code: 'RESPONSE_TOO_LARGE' },
      session: { sessionId: 'session-id', status: 'active' },
      failedStep: 1,
      completedSteps: 1,
      stage: 'dispatch-uncertain',
    });
    expect(diagnostic).not.toHaveProperty('snapshot');
    expect(result.isError).toBe(true);
  });

  it('uses the same dispatch for scoped and ordinary tools', async () => {
    const args = { tabId: 1, selector: '#button', session: 'session-id' };
    await state.handlers.get(CallToolRequestSchema)!({
      params: { name: 'browser_page_click', arguments: args },
    });
    expect(state.invoke).toHaveBeenLastCalledWith(
      'page_click',
      { tabId: 1, selector: '#button' },
      { session: 'session-id' },
    );
  });

  it('returns batch screenshots as images while preserving failure and session metadata', async () => {
    state.invoke.mockResolvedValueOnce({
      session: { sessionId: 'session-id' },
      completedSteps: 1,
      failedStep: 1,
      results: [
        {
          step: 0,
          action: 'page_screenshot',
          success: true,
          data: { data: 'pixels', meta: { format: 'png' } },
        },
        { step: 1, action: 'page_click', success: false, error: 'paused' },
      ],
    });
    const result = await state.handlers.get(CallToolRequestSchema)!({
      params: {
        name: 'browser_run_actions',
        arguments: { tabId: 1, actions: [], session: 'session-id' },
      },
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]).toEqual({ type: 'image', data: 'pixels', mimeType: 'image/png' });
    const metadata = JSON.parse(result.content[1].text);
    expect(metadata).toMatchObject({
      failedStep: 1,
      session: { sessionId: 'session-id' },
      results: [{ data: { meta: { format: 'png' } } }, { success: false }],
    });
    expect(metadata.results[0].data).not.toHaveProperty('data');
  });

  it('exposes the supported frame, diagnostic, and device preset fields without enabling eval observation by default', async () => {
    const { tools } = await state.handlers.get(ListToolsRequestSchema)!();
    const click = tools.find((tool: any) => tool.name === 'browser_page_click');
    const evaluate = tools.find((tool: any) => tool.name === 'browser_page_eval');
    expect(click.inputSchema.properties.frameId.type).toBe('string');
    expect(click.inputSchema.properties.captureClipboard.type).toBe('boolean');
    expect(click.inputSchema.properties.coordinateSpace.enum).toEqual([
      'outer-viewport',
      'active-frame',
    ]);
    expect(evaluate.inputSchema.properties.observe).not.toHaveProperty('default');
    expect(
      evaluate.inputSchema.properties.diagnostics.properties.requests.properties,
    ).toMatchObject({
      maxBodySize: { type: 'number' },
      fields: { type: 'array', maxItems: 100 },
      keysOnly: { type: 'boolean' },
    });
    const env = tools.find((tool: any) => tool.name === 'browser_environment');
    expect(env.inputSchema.properties.preset.enum).toEqual([...BROWSER_DEVICE_PRESET_NAMES]);
  });

  it('forwards frame-relative click coordinates and diagnostic selection to the SDK', async () => {
    const args = {
      tabId: 1,
      frameId: 'business',
      coordinateSpace: 'active-frame',
      point: { x: 30, y: 40 },
      diagnostics: { requests: { fields: ['data.id'], keysOnly: true, maxBodySize: 256 } },
    };
    await state.handlers.get(CallToolRequestSchema)!({
      params: { name: 'browser_page_click', arguments: args },
    });
    expect(state.invoke).toHaveBeenCalledWith('page_click', args, {});
  });

  it('forwards eval frame selection while leaving observation omitted', async () => {
    const args = { tabId: 1, frameId: 'business', expression: 'window.appState' };
    const result = await state.handlers.get(CallToolRequestSchema)!({
      params: { name: 'browser_page_eval', arguments: args },
    });
    expect(state.invoke).toHaveBeenCalledWith('page_eval', args, {});
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text)).toEqual({ result: 'business' });
  });
});

it.each(['sample-session', { presets: ['sample-session'], domains: ['site.example.com'] }])(
  'forwards capability-provided Cookie scopes through the browser_manage tool',
  async scope => {
    const args = { operation: 'launch', name: 'fixture', copyCookieDomains: scope };
    const result = await state.handlers.get(CallToolRequestSchema)!({
      params: { name: 'browser_manage', arguments: args },
    });
    expect(state.invoke).toHaveBeenLastCalledWith('browser_manage', args, {});
    expect(result.isError).toBeUndefined();
  },
);

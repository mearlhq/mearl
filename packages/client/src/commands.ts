import { BROWSER_DEVICE_PRESET_NAMES, type BrowserCommandAction } from '@mearl/browser-core';

const DEVICE_PRESET_TYPE = BROWSER_DEVICE_PRESET_NAMES.map(name => JSON.stringify(name)).join(
  ' | ',
);

export interface ParamDef {
  name: string;
  type: string;
  required?: boolean;
  description: string;
  /** Structure and combination rules for complex fields; shown only in action help. */
  details?: readonly string[];
}

export interface CommandDef {
  name: BrowserCommandAction;
  description: string;
  /** Short description for the top-level command list; the full text stays in action help. */
  summary?: string;
  /** Common phrasings the CLI uses to suggest the canonical action; never executable actions. */
  aliases?: readonly string[];
  /** Error suggestions only: per-phrasing examples for the canonical action; adds no executable alias. */
  aliasExamples?: Readonly<Record<string, string>>;
  /** Payload field descriptions */
  params?: ParamDef[];
  /** Whether --output is supported */
  outputFlag?: boolean;
  examples?: string[];
  notes?: readonly string[];
  result?: readonly string[];
}

const PAGE_DIAGNOSTICS_PARAM: ParamDef = {
  name: 'diagnostics',
  type: 'object | boolean',
  description:
    'Off by default; pass true to return error logs and business requests added during the action, or an object to customize channels and filters',
  details: [
    'logs: boolean | { level, limit, filter }; true collects error logs by default',
    'requests: boolean | { count, filter, source, includeBody, includeHeaders, maxBodySize, fields, keysOnly }',
    'events: boolean | { source, event_type, filter, limit, includeRaw }; tracking events must be enabled explicitly',
    'Per-channel filter fields match get_logs / get_requests / get_events; with observe=false the diagnostics delta is still returned, but the action does not wait for the DOM or navigation to settle',
  ],
};

const PAGE_OBSERVE_PARAM: ParamDef = {
  name: 'observe',
  type: 'object | false',
  description:
    'DOM/navigation observation is on by default; pass false to turn it off (explicitly requested diagnostics are unaffected)',
  details: [
    'quietMs: number: quiet window after DOM changes, default 100ms',
    'firstChangeTimeoutMs: number: observation window when the DOM does not change, default 500ms',
    'timeoutMs: number: maximum DOM observation time, default 3000ms (also caps same-page network waiting)',
    'network: boolean: default true; false skips network tracking and the same-page network-idle wait while keeping DOM deltas and @eN refs (good for pure front-end menus/toggles)',
    'navigationGraceMs: number: navigation grace period for low-signal clicks/keys, default 1000ms; related network activity can extend it',
    'navigationTimeoutMs: number: maximum wait for navigation readiness, default 15000ms',
    'networkIdleMs: number: quiet time after the document completes and related requests drain, default 500ms',
    'contentReadyAfterMs: number: fallback grace period once structure is stable, default min(5000, navigationTimeoutMs / 2), capped before the navigation timeout',
  ],
};

const PAGE_ACTION_RESULT = [
  'Returns { action, observation } by default; action.success only means the action succeeded, so judge business effects from observation and the target state.',
  'With observe=false and no diagnostics, returns the bare action result (e.g. { clicked: true }) without action/observation; with diagnostics enabled, returns { action, diagnostics }.',
  'In wrapped results, action.stage=precondition means nothing was dispatched and observation/diagnostics are omitted; dispatch-uncertain means it may have been dispatched, so check action.attempt and any observation or a minimal snapshot before retrying to avoid duplicate submissions. A failed single CLI call exits with code 1; scripts must check action.success.',
  'observation.effects returns notification, control, and focus deltas whose node.ref/selector can be reused directly; changed=true with empty effects is not a failure.',
  'effects.texts returns selector/text for plain visible text on demand; it does not imply a clickable control or business success, and a snapshot is still recommended when limits are hit or coverage is incomplete.',
  'fullSnapshotRecommended/snapshotReasons indicate whether to take a fuller snapshot; openedTabs returns the tabId and ready state for further operation. In navigation mode, ready means the new page is ready.',
  'Explicitly enabled diagnostics channels return deltas from the action period in diagnostics, independent of observe.',
] as const;

export const COMMANDS = [
  {
    name: 'get_capabilities',
    description:
      "Read-only query of the target browser's actions, devices, installed App capabilities, limits, and Skill/help entry points; does not open pages or enable emulation",
    params: [
      {
        name: 'app',
        type: 'string',
        description:
          'Optional; full App ID from the catalog, to query bridge methods, tunable settings, and default version details',
      },
    ],
    notes: [
      'Uses the same --browser / --session routing; without app, returns a summary. apps.status=partial means the catalog was not fully retrieved and unsupported means the target provides no catalog; neither means an App is not installed.',
      'An App with available=false cannot be enabled now; supporting an action does not imply domain permission or real-device authorization. Read usage.skills / usage.documentation as needed; the query never installs or loads Skills automatically.',
    ],
    examples: ['get_capabilities', `get_capabilities --payload '{"app":"example/app"}'`],
  },
  {
    name: 'page_download',
    description:
      'Listen first, then click; wait for the download to finish and create a browser file artifact',
    outputFlag: true,
    params: [
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: 'Page the download comes from',
      },
      {
        name: 'trigger',
        type: 'object',
        required: true,
        description: 'page_click parameters, without tabId',
      },
      {
        name: 'url',
        type: 'string',
        description:
          'Expected download URL; specify it explicitly when the extension cannot attribute the download by referrer',
      },
      {
        name: 'timeout',
        type: 'number',
        description: 'Download wait in milliseconds, default 30000, range 1000–300000',
      },
    ],
    notes: [
      "--output saves the file in chunks to the caller's machine; without it, returns an artifactId that page_upload can reuse.",
      'Shared CDP browsers keep their original download directory; if Chrome returns no file path, an explicit error is raised. Do not re-click after a timeout.',
    ],
  },
  {
    name: 'page_record',
    description: 'Start, query, or stop Chrome tab recording and export MP4',
    outputFlag: true,
    params: [
      {
        name: 'operation',
        type: '"start" | "status" | "stop"',
        required: true,
        description: 'Start, query, or stop recording',
      },
      { name: 'tabId', type: 'number', description: 'Target tab when starting' },
      {
        name: 'recordingId',
        type: 'string',
        description: 'ID returned by start, for status or stop',
      },
      { name: 'maxWidth', type: 'number', description: 'Maximum width, default 1280, up to 1920' },
      { name: 'maxHeight', type: 'number', description: 'Maximum height, default 720, up to 1080' },
      { name: 'frameRate', type: 'number', description: 'Frame rate cap, default 30, up to 60' },
      { name: 'audio', type: 'boolean', description: 'Whether to record tab audio, default false' },
    ],
    examples: [
      `page_record --payload '{"operation":"start","tabId":12345}'`,
      `page_record --browser '<browserId>' --payload '{"operation":"status","recordingId":"<recordingId>"}'`,
      `page_record --browser '<browserId>' --payload '{"operation":"stop","recordingId":"<recordingId>"}' --output ./repro.mp4`,
    ],
    notes: [
      'Supports local Chrome 153+. When querying or stopping, use the browserId returned by start and the same control session and connection.',
      "Stops automatically after 60 seconds. stop returns a file artifact that --output can save to the caller's machine.",
      'status returns recording, finalizing, ready, or interrupted. Reaching the duration cap is marked duration_limit. State is kept for 5 minutes after the end and cleaned up when the owning control session is released.',
    ],
  },
  // ── API debugging ──────────────────────────────────────────────────────────────
  {
    name: 'tab_checkpoint',
    description: 'Set a delta boundary for logs, requests, and tracking events on the target tab',
    params: [
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: 'Target tab ID, from tab_open',
      },
    ],
    examples: [`tab_checkpoint --payload '{"tabId":12345}'`],
  },
  {
    name: 'get_requests',
    description: 'Get recent network requests (protocol requests or plain xhr/fetch)',
    params: [
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: 'Target tab ID, from tab_list',
      },
      { name: 'count', type: 'number', description: 'Number of entries to return, default 10' },
      {
        name: 'source',
        type: '"protocol" | "requests" | "all"',
        description: 'Data source, default all; all returns every business request',
      },
      { name: 'filter', type: 'string', description: 'Filter by URL or API name; regex supported' },
      {
        name: 'since',
        type: 'number',
        description: 'Only return requests from the last N seconds',
      },
      {
        name: 'after',
        type: 'string',
        description:
          'Only return requests after the given tab checkpoint or same-type query cursor',
      },
      {
        name: 'includeBody',
        type: 'boolean',
        description:
          'Whether to include request/response bodies; default false when fields is set, otherwise true',
      },
      {
        name: 'includeHeaders',
        type: 'boolean',
        description: 'Whether to include request/response headers, default false',
      },
      {
        name: 'maxBodySize',
        type: 'number',
        description: 'Maximum characters per request/response body, default 50000',
      },
      {
        name: 'fields',
        type: 'string[]',
        description: 'Extract the given field paths from response bodies, up to 100',
      },
      {
        name: 'keysOnly',
        type: 'boolean',
        description: 'Return only the data structure, not leaf values',
      },
    ],
    notes: [
      'Streaming requests enter the buffer as soon as they start; protocol SSE sent by the page or the App bridge is classified as protocol. Service Worker requests that cannot be attributed to the current page target are not captured.',
      'Tracking requests (such as analytics or RUM beacons) are parsed into get_events rather than get_requests.',
    ],
    result: [
      'nextCursor continues the same type of query, hasMore means more data exists, and gap means buffer eviction left a gap; a checkpoint cursor can serve as the starting boundary for each of the three query types.',
      'When bodies are omitted, postData / responseBody are not returned; with fields, pass includeBody:true explicitly to also read the full body.',
      'isPending marks unfinished requests; an SSE responseBody holds event/data/timestamp/duration chunks in arrival order. Sensitive request headers are returned redacted.',
    ],
    examples: [
      `get_requests --payload '{"tabId":12345,"count":5}'`,
      `get_requests --payload '{"tabId":12345,"source":"protocol","filter":"cart"}'`,
    ],
  },
  {
    name: 'get_logs',
    description: 'Get browser console logs',
    params: [
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: 'Target tab ID, from tab_list',
      },
      { name: 'limit', type: 'number', description: 'Return the latest N entries, default 100' },
      {
        name: 'level',
        type: 'string',
        description: 'Filter by log level: log/info/warn/error/all',
      },
      { name: 'filter', type: 'string', description: 'Filter by content; regex supported' },
      { name: 'since', type: 'number', description: 'Only return logs from the last N seconds' },
      {
        name: 'after',
        type: 'string',
        description: 'Only return logs after the given tab checkpoint or same-type query cursor',
      },
    ],
    result: [
      'nextCursor continues the same type of query, hasMore means more data exists, and gap means buffer eviction left a gap; a checkpoint cursor can serve as the starting boundary for each of the three query types.',
    ],
    examples: [`get_logs --payload '{"tabId":12345,"limit":10,"level":"error"}'`],
  },
  {
    name: 'get_events',
    description: 'Get tracking events parsed by installed tracking capabilities',
    params: [
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: 'Target tab ID, from tab_list',
      },
      {
        name: 'source',
        type: 'string',
        description: 'Data source name (or "all" for everything, default "all")',
      },
      {
        name: 'event_type',
        type: 'string',
        description: 'Filter by event type; regex supported, e.g. CLK/PV',
      },
      { name: 'filter', type: 'string', description: 'Filter by name or url; regex supported' },
      { name: 'since', type: 'number', description: 'Only return events from the last N seconds' },
      {
        name: 'after',
        type: 'string',
        description: 'Only return events after the given tab checkpoint',
      },
      { name: 'limit', type: 'number', description: 'Number of entries to return, default 20' },
      {
        name: 'includeRaw',
        type: 'boolean',
        description: 'Return full URLs, _raw, and _context; default false',
      },
    ],
    notes: [
      'Pages created by tab_open are captured from the first screen; for existing pages, capture starts at the first query, so reload or re-trigger the events. Events in the same batch are never split by limit.',
    ],
    result: [
      'nextCursor continues the same type of query, hasMore means more data exists, and gap means buffer eviction left a gap; a checkpoint cursor can serve as the starting boundary for each of the three query types.',
      'captureStatus is armed/active/inactive; when an empty result carries a hint, follow it to reload or trigger events. Tracking URL queries and _raw/_context are stripped by default and kept with includeRaw=true.',
    ],
    examples: [
      `get_events --payload '{"tabId":12345,"event_type":"CLK","limit":10}'`,
      `get_events --payload '{"tabId":12345,"filter":"order","includeRaw":true,"limit":1}'`,
      `get_events --payload '{"tabId":12345,"source":"all","limit":20}'`,
    ],
  },
  // ── Mock & rules ───────────────────────────────────────────────────────────
  {
    name: 'set_mock',
    description: 'Set API mock data',
    params: [
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: 'Target tab ID, from tab_list',
      },
      {
        name: 'apiName',
        type: 'string',
        required: true,
        description: 'API name or regular expression',
      },
      {
        name: 'mockData',
        type: 'object',
        description: 'Full mock response data (mutually exclusive with fields)',
      },
      {
        name: 'fields',
        type: 'array',
        description: 'Modify the real response by field path (mutually exclusive with mockData)',
      },
      {
        name: 'enabled',
        type: 'boolean',
        description: 'Whether enabled, default true. false restores real data',
      },
      {
        name: 'duration',
        type: 'number',
        description:
          "Total response time in milliseconds: the mock's overall latency, precisely controlled without the real server",
      },
      {
        name: 'conditions',
        type: 'object',
        description:
          'Subset match on request query/body fields; $index selects the call order, starting at 0',
      },
    ],
    notes: [
      'When enabled, provide mockData or non-empty fields; non-empty fields win. Each fields item is { path: string, value: any }; path supports dots and array indexes.',
      'Multiple unconditional mocks for the same apiName overwrite each other; conditions subset-match query/body (including the inner data), and mocks with different conditions can coexist; $index controls call order from 0 and does not take part in field matching.',
      'For large fields, use a top-level @<absolute path> file reference or --payload-file; payloads up to 64 MiB are chunked automatically over Native Messaging.',
    ],
    examples: [
      `set_mock --payload '{"tabId":12345,"apiName":"cart.query","mockData":{"ret":["SUCCESS::OK"]}}'`,
      `set_mock --payload-file ./mock-data.json`,
    ],
  },
  {
    name: 'get_mocks',
    description: 'List currently active mocks',
    params: [
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: 'Target tab ID, from tab_list',
      },
      { name: 'apiName', type: 'string', description: 'Filter by API name or regular expression' },
    ],
    examples: [`get_mocks --payload '{"tabId":12345}'`],
  },
  {
    name: 'set_rule',
    description:
      'Add a browser request rule; enabled=false with a ruleId deletes the rule permanently',
    params: [
      { name: 'ruleId', type: 'number', description: 'Required for deletion, from get_rules' },
      { name: 'enabled', type: 'boolean', description: 'Omit to add; false deletes by ruleId' },
      {
        name: 'actionType',
        type: '"redirect" | "block" | "allow" | "upgradeScheme" | "modifyHeaders"',
        description: 'Required when adding; the rule action',
      },
      {
        name: 'filter',
        type: 'string',
        description: 'Required when adding; URL filter expression',
      },
      { name: 'redirectUrl', type: 'string', description: 'Target URL for the redirect action' },
      {
        name: 'requestHeaders',
        type: 'array',
        description: 'Request header modifications for the modifyHeaders action',
        details: [
          'Each item { header: string, operation: "set" | "append" | "remove", value?: string }; set/append require value',
        ],
      },
      {
        name: 'responseHeaders',
        type: 'array',
        description: 'Response header modifications for the modifyHeaders action',
        details: [
          'Each item { header: string, operation: "set" | "append" | "remove", value?: string }; set/append require value',
        ],
      },
      { name: 'initiatorDomains', type: 'string', description: 'Initiator domain filter' },
      { name: 'resourceTypes', type: 'string[]', description: 'Resource type filter' },
      { name: 'priority', type: 'number', description: 'Rule priority' },
      { name: 'description', type: 'string', description: 'Rule description' },
    ],
    notes: [
      'In extension mode rules persist; CDP only supports session-level modifyHeaders request-header set, not response headers, initiatorDomains, or other actions. Provider support follows its capability declaration.',
      "Extension mode checks access permission for the rule's request URL and explicit initiator domains; when missing, the rule is still saved and warnings and missingOrigins are returned without a popup. Grant access on the request rules page or call request_permission as prompted. When complex URL expressions prevent inferring domains fully, a manual check is suggested.",
    ],
    examples: [
      `set_rule --payload '{"actionType":"block","filter":"^https://example\\\\.com/ads/.*"}'`,
      `set_rule --payload '{"ruleId":42,"enabled":false}'`,
    ],
  },
  {
    name: 'get_rules',
    description:
      'List request rules for the current mode; in extension mode this includes rules configured in the Options panel',
    examples: ['get_rules'],
  },
  // ── Network proxy ──────────────────────────────────────────────────────────────
  {
    name: 'send_request',
    description:
      'Send an HTTP request with browser cookies attached automatically; supports multipart and raw binary uploads',
    params: [
      { name: 'url', type: 'string', required: true, description: 'Full target URL' },
      { name: 'method', type: 'string', description: 'HTTP method, default GET' },
      { name: 'headers', type: 'object', description: 'Custom request headers' },
      { name: 'params', type: 'object', description: 'URL query parameters' },
      {
        name: 'body',
        type: 'any',
        description: 'Request body (objects are JSON-serialized automatically)',
      },
      {
        name: 'bodyFile',
        type: 'object',
        description:
          'Raw binary request body: either filePath or base64, optional contentType (default application/octet-stream); mutually exclusive with body/formData/files',
      },
      {
        name: 'formData',
        type: 'object',
        description: 'Multipart text fields (values may be string/number/boolean)',
      },
      {
        name: 'files',
        type: 'SendRequestFile[]',
        description:
          'Multipart files, up to 20 and 40 MiB in total; Base64 files total at most 7 MiB. Each item takes fieldName and an absolute filePath, or base64 + filename',
        details: [
          'fieldName: string (required); filePath: string or base64: string (one of the two)',
          'filename: string, required with base64; defaults to the file basename with filePath',
          'contentType: string (optional); MIME is inferred from the file name by default, otherwise application/octet-stream',
        ],
      },
      {
        name: 'withCookies',
        type: 'boolean',
        description: 'Whether to attach browser cookies, default true',
      },
      {
        name: 'responseType',
        type: '"json" | "text" | "auto"',
        description: 'Response parsing mode, default auto',
      },
      {
        name: 'csrfCookie',
        type: '{ cookie: string | string[]; header: string; decode?: boolean; methods?: string[] }',
        description:
          'Copy a non-HttpOnly browser cookie into a target header inside the browser backend (defaults to non-safe HTTP methods)',
      },
      { name: 'timeout', type: 'number', description: 'Timeout in milliseconds, default 30000' },
    ],
    notes: [
      'For endpoints that need managed authentication, use the matching capability plugin; do not pass credentials it manages by hand.',
      'body cannot be combined with formData/files; bodyFile is sent as raw bytes without a multipart boundary and cannot be used with GET/HEAD.',
      'bodyFile.filePath is resolved on the native host, max 40 MiB; base64 is capped at 7 MiB after decoding. Do not set Content-Type by hand for multipart; Mearl generates the boundary.',
      'filePath belongs to the host executing the request; use base64 when a remote path cannot be referenced.',
    ],
    result: [
      'Returns status, statusText, url, redirected, headers, body, bodyType, attachedCookieCount; bodyType is json/text/base64, and binary bodies must be decoded before saving.',
    ],
    examples: [
      `send_request --payload '{"url":"https://api.example.com/data","method":"GET"}'`,
      `send_request --payload '{"url":"https://api.example.com/upload","method":"POST","formData":{"folder":"assets"},"files":[{"fieldName":"file","filePath":"/absolute/path/image.png"}]}'`,
      `send_request --payload '{"url":"https://api.example.com/upload","method":"POST","bodyFile":{"filePath":"/absolute/path/image.png","contentType":"image/png"}}'`,
    ],
  },
  // ── Browsers ────────────────────────────────────────────────────────────────
  {
    name: 'browser_list',
    description:
      'List all browsers with their connection status, type, and Provider-managed instance info',
    summary: 'List local and remote browsers and their connection status',
    result: [
      'providers lists registered external Providers by source, even when they have no browser instances.',
      'A Provider query returns providerDefinition (help and input definition), or discovery.openOperation and discovery.launchForm (dynamic form).',
    ],
    params: [
      {
        name: 'provider',
        type: 'string',
        description:
          'Query one installed Provider on the given host; requires --local or --connector <id|name>',
      },
      {
        name: 'launchForm',
        type: 'object',
        description:
          'Existing dynamic launch form request: {variant?,values:{}}; does not create or attach an instance',
      },
    ],
    examples: [
      'browser_list',
      'browser_list --local',
      `browser_list --connector '<id-or-name>' --payload '{"provider":"example-device"}'`,
      `browser_list --local --payload '{"provider":"example-device","launchForm":{"values":{}}}'`,
    ],
  },
  {
    name: 'browser_manage',
    description: 'Manage browser instances, default selection, and browser-level control',
    params: [
      {
        name: 'operation',
        type: '"launch" | "attach" | "detach" | "close" | "release" | "select"',
        required: true,
        description:
          'launch starts, attach connects, detach disconnects, close closes, release releases control, select sets or clears the default browser',
      },
      {
        name: 'browser',
        type: 'string',
        description:
          'select only; browser ID or name from browser_list (or pass --browser); omit or pass empty string to clear the default',
      },
      { name: 'deleteProfile', type: 'boolean', description: 'close only; delete persistent data' },
      {
        name: 'name',
        type: 'string',
        description: 'Local instance name; required with the local Provider',
      },
      {
        name: 'provider',
        type: 'string',
        description:
          'launch defaults to local; attach selects the Provider, e.g. cdp attaches to a Chromium or Electron with remote debugging enabled',
      },
      {
        name: 'providerOptions',
        type: 'Record<string, JSON value>',
        description:
          'Structured launch parameters declared by the chosen Provider; cannot be mixed with top-level launch fields',
      },
      {
        name: 'headless',
        type: 'boolean',
        description: 'Whether the local Provider runs headless, default true',
      },
      {
        name: 'userAgentMode',
        type: '"default" | "desktop"',
        description:
          'Local UA mode: default uses the default UA; desktop uses a UA matching the local version',
      },
      {
        name: 'persistent',
        type: 'boolean',
        description: 'Whether to keep the profile after the local instance closes, default false',
      },
      { name: 'url', type: 'string', description: 'Initial page to open after login' },
      { name: 'executablePath', type: 'string', description: 'Custom Chrome executable path' },
    ],
    notes: [
      'close / detach take their target from --browser. detach keeps the browser process; release clears browser-level debugging state and keeps the attachment. End active sessions first with session_manage end.',
    ],
    examples: [
      `browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"name":"Electron","port":9223}}'`,
      `browser_manage --payload '{"operation":"launch","provider":"example-device","providerOptions":{}}'`,
      `browser_manage --payload '{"operation":"launch","name":"figma","userAgentMode":"desktop"}'`,
    ],
  },
  {
    name: 'session_list',
    description:
      'List the available Mearl control sessions, optionally filtered by browser or host',
    examples: ['session_list', 'session_list --local', 'session_list --browser chrome-a'],
  },
  {
    name: 'session_manage',
    description: 'Create, hand off, resume, or end a control session',
    params: [
      {
        name: 'operation',
        type: '"new" | "handoff" | "resume" | "end"',
        required: true,
        description:
          'new creates an empty session, handoff passes control to the user, resume takes control back, end ends the session and releases resources',
      },
      {
        name: 'sessionId',
        type: 'string',
        description: 'Existing session ID; --session also works',
      },
      {
        name: 'providerOptions',
        type: 'Record<string, JSON value>',
        description: 'Task parameters for the chosen Provider, for new',
      },
      { name: 'reason', type: 'string', description: 'For handoff: what the user needs to handle' },
      {
        name: 'closeCreatedTabs',
        type: 'boolean',
        description: 'end closes session-created tabs by default; pass false to keep all tabs',
      },
      {
        name: 'keepTabIds',
        type: 'number[]',
        description: 'Tabs to keep on end; reused user pages are always kept',
      },
      {
        name: 'preserveEnvironment',
        type: 'boolean',
        description:
          "end defaults to true, keeping mocks and emulation state; false cleans up those pages' environment",
      },
      {
        name: 'keepArtifactIds',
        type: 'string[]',
        description:
          'File artifacts to keep on the browser host; other temporary session files are deleted',
      },
    ],
    notes: [
      'new picks the browser via --browser and returns session.sessionId. handoff, resume, and end use an existing session ID.',
      'After creating a session, run operation:"end" before the task finishes or exits to release control and clean up Mearl-managed tab groups and self-created pages.',
      'Only resume after the user explicitly hands control back. When an external Provider manages the task itself, run handoff, resume, or end via --browser.',
    ],
    examples: [
      `session_manage --browser '<browserId>' --payload '{"operation":"new"}'`,
      `session_manage --session '<sessionId>' --payload '{"operation":"end"}'`,
      `session_manage --session '<sessionId>' --payload '{"operation":"end","keepTabIds":[12345]}'`,
    ],
  },
  // ── Tabs ────────────────────────────────────────────────────────────────
  {
    name: 'tab_open',
    description: "Open a tab or reuse one by URL rule, and observe the new page's navigation state",
    aliases: ['tab_new', 'new_tab', 'tab_create', 'create_tab'],
    aliasExamples: {
      tab_activate: `tab_open --payload '{"url":"https://example.com","reuse":"require","active":true}'`,
    },
    params: [
      { name: 'url', type: 'string', required: true, description: 'URL to open' },
      {
        name: 'active',
        type: 'boolean',
        description:
          "Whether to activate the target tab, default false; the extension's do-not-disturb mode is on by default and uses background focus emulation, switching to the foreground only when turned off; the response returns activation",
      },
      {
        name: 'openerTabId',
        type: 'number',
        description: "Opener tab ID; links the target tab to the opener's side-panel conversation",
      },
      {
        name: 'closeExisting',
        type: 'boolean',
        description: 'Close existing agent-controlled tabs before opening, default false',
      },
      {
        name: 'group',
        type: 'string',
        description:
          'Add the new tab to the tab group with the given title (joined if it exists, otherwise created). Extension mode only',
      },
      {
        name: 'reuse',
        type: '"never" | "prefer" | "require"',
        description:
          'never always opens a new tab; prefer reuses when possible; require only allows reuse. Default never',
      },
      {
        name: 'match',
        type: 'object',
        description:
          'Reuse matching rules: urlPattern (supports *), ignoreSearch, ignoreHash, onMultiple (error/first)',
      },
      {
        name: 'restoreFocusOnClose',
        type: 'boolean',
        description:
          'Restore the previously active tab after closing the newly opened active tab, default false',
      },
      {
        name: 'emulation',
        type: 'object',
        description:
          'Enter mobile emulation as the tab opens (mobile from the first screen, no reload). Fields match set_device_emulation without enabled/reload; combined with appProfile, deviceShell=true, orientation=landscape, and splitScreen=true it opens in side-by-side split screen from the first screen',
      },
      {
        name: 'appProfile',
        type: 'string',
        description:
          'An installed app profile; see the current dynamic help for IDs and limits. For the system bars, also pass emulation.deviceShell=true',
      },
      {
        name: 'os',
        type: '"ios" | "android"',
        description: 'Used with appProfile; container OS, default ios',
      },
      {
        name: 'bridgeConfig',
        type: 'object',
        description:
          'Used with appProfile; declaratively overrides bridge methods, like {methods:{api:{behavior|response|noop,silent?}}}',
      },
    ],
    notes: [
      'New tabs are added to the Mearl tab group automatically only inside a control session; without a session no group is created (unless group is passed explicitly).',
      'emulation / appProfile apply only to newly created tabs; to change the state of a reused tab, use the corresponding settings action.',
      'closeExisting cannot be combined with reuse or openerTabId; multiple matches raise an error by default, and match.onMultiple=first picks the first one explicitly.',
    ],
    result: [
      'Returns tabId, url, title, opened/reused; keep existing pages with reused=true.',
      'For pages newly opened over CDP, navigation.status is: ready (DOM readable), pending (no navigation acknowledgement yet), loading (document still loading), or failed (with the browser error). After a wait timeout, the returned tabId can still be used to inspect the page.',
      'With active=true, activation contains tabActive, windowFocused, windowState, visibilityState; emulation returns the configuration actually applied.',
      'capture.cursor is the pre-navigation diagnostics boundary, usable as after for get_logs/get_requests/get_events.',
    ],
    examples: [
      `tab_open --payload '{"url":"https://example.com"}'`,
      `tab_open --payload '{"url":"https://example.com/page","reuse":"prefer","match":{"ignoreSearch":true}}'`,
      `tab_open --payload '{"url":"https://m.example.com","emulation":{"preset":"iphone-17-pro"}}'`,
      `tab_open --payload '{"url":"https://example.com/app/home","appProfile":"reader"}'`,
      `tab_open --payload '{"url":"https://example.com/app/home","appProfile":"reader","emulation":{"preset":"ipad-mini-a17-pro","orientation":"landscape","deviceShell":true,"splitScreen":true}}'`,
      `tab_open --payload '{"url":"https://example.com","appProfile":"reader","os":"android"}'`,
      `tab_open --payload '{"url":"https://example.com","group":"Verification"}'`,
    ],
  },
  {
    name: 'tab_close',
    description:
      'Close the given tab only; does not end a control session or Provider task (use session_manage end to wrap up and close session-created tabs)',
    aliases: ['tab_remove', 'remove_tab', 'tab_delete', 'delete_tab'],
    params: [
      { name: 'tabId', type: 'number', required: true, description: 'ID of the tab to close' },
    ],
    examples: [`tab_close --payload '{"tabId":123}'`],
  },
  {
    name: 'tab_list',
    description: 'List tabs across all windows of the target browser',
    aliases: ['tabs', 'list_tabs', 'show_tabs'],
    examples: ['tab_list'],
  },
  {
    name: 'tab_group',
    description:
      'Group tabs in the same window, or ungroup them with ungroup while keeping the tabs; extension mode only',
    params: [
      {
        name: 'tabIds',
        type: 'number[]',
        required: true,
        description: 'Tab IDs; up to 100 for grouping, up to 1000 for ungrouping',
      },
      {
        name: 'title',
        type: 'string',
        required: false,
        description: 'Group title; omit when ungrouping',
      },
      {
        name: 'ungroup',
        type: 'boolean',
        required: false,
        description: 'When true, ungroup and keep the tabs',
      },
    ],
    examples: [
      `tab_group --payload '{"tabIds":[123,124],"title":"Project docs"}'`,
      `tab_group --payload '{"tabIds":[123,124],"ungroup":true}'`,
    ],
  },
  // ── Page actions ──────────────────────────────────────────────────────────────
  {
    name: 'page_click',
    description: 'Click a page element, located by CSS/@ref, visible text, or viewport coordinates',
    aliasExamples: {
      page_select: `page_click --payload '{"tabId":12345,"text":"Option label","role":"option"}'`,
    },
    params: [
      {
        name: 'selector',
        type: 'string',
        description:
          'Native CSS selector, or an @eN ref returned by page_snapshot or a page-action observation (the @ prefix is required). Playwright-specific pseudo-classes such as :has-text/:visible are not supported',
      },
      {
        name: 'text',
        type: 'string',
        description:
          'Locate by visible text (accessibility name). Combine with role/exact to disambiguate; multiple matches raise an error listing the candidates',
      },
      {
        name: 'point',
        type: '{ x: number; y: number }',
        description:
          'Click by viewport coordinates (CSS pixels). Phone-shell previews default to business viewport coordinates; other pages default to outer viewport coordinates',
      },
      {
        name: 'frameId',
        type: 'string',
        description:
          'Browser extension backend: explicitly sets the frame that owns the CSS/text query or active-frame coordinates; when omitted, container mode uses the current business frame automatically',
      },
      {
        name: 'coordinateSpace',
        type: '"outer-viewport" | "active-frame"',
        description:
          'Only used with point; phone-shell previews default to active-frame and other pages to outer-viewport; the extension backend converts iframe offset and scale',
      },
      {
        name: 'role',
        type: 'string',
        description: 'Used with text; filter by AX role (e.g. button, link, heading)',
      },
      {
        name: 'exact',
        type: 'boolean',
        description: 'Used with text; default true matches exactly, false matches substrings',
      },
      {
        name: 'scope',
        type: 'string',
        description:
          'Used with text; limits text matching to the subtree of the given CSS element or @eN ref, useful for resolving duplicate labels',
      },
      {
        name: 'clickMode',
        type: '"auto" | "dom" | "mouse" | "touch"',
        description:
          'Default auto: visible pages use trusted input matching the device, hidden pages use the DOM; dom/mouse/touch force a dispatch method',
      },
      {
        name: 'button',
        type: '"left" | "right" | "middle"',
        description: 'Mouse button for trusted mouse clicks, default left',
      },
      {
        name: 'clickCount',
        type: 'number',
        description: 'Consecutive mouse click count (1-3, e.g. 2 for double-click), default 1',
      },
      {
        name: 'captureClipboard',
        type: 'boolean',
        description:
          'Default false; when true, intercepts clipboard writes during the click and returns action.data.clipboard without modifying the OS clipboard',
      },
      PAGE_OBSERVE_PARAM,
      PAGE_DIAGNOSTICS_PARAM,
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    result: PAGE_ACTION_RESULT,
    notes: [
      'Provide exactly one of selector / text / point. In hidden pages auto uses the DOM. When the extension reports hidden-page throttling, an HTTP(S) page can be activated silently with tab_open (with do-not-disturb on), then observed again.',
      'auto uses a state-aware DOM path for native option and checkbox/radio; explicit mouse/touch keep trusted input.',
      'A native select can be clicked by option text; auto/dom return selectionState.valueBefore/valueAfter/selectedAfter so you can check the selection held. checkbox/radio return controlState.checkedBefore/checkedAfter.',
    ],
    examples: [
      `page_click --payload '{"tabId":12345,"text":"Submit"}'`,
      `page_click --payload '{"tabId":12345,"text":"Refund details","role":"button"}'`,
      `page_click --payload '{"tabId":12345,"text":"OK","scope":"@e12"}'`,
      `page_click --payload '{"tabId":12345,"selector":"@e3"}'`,
      `page_click --payload '{"tabId":12345,"selector":".submit-btn"}'`,
      `page_click --payload '{"tabId":12345,"selector":".gesture-btn","clickMode":"touch"}'`,
      `page_click --payload '{"tabId":12345,"point":{"x":336,"y":117}}'`,
      `page_click --payload '{"tabId":12345,"point":{"x":196,"y":240},"coordinateSpace":"active-frame"}'`,
    ],
  },
  {
    name: 'page_drag',
    description:
      'Drag a page element or viewport coordinates; suited to carousels, sliders, and drag-and-drop',
    params: [
      {
        name: 'from',
        type: 'string | { x: number; y: number }',
        required: true,
        description: 'Start: native CSS, an @eN ref, or { x, y } viewport coordinates (CSS pixels)',
      },
      {
        name: 'to',
        type: 'string | { x: number; y: number }',
        required: true,
        description: 'End: native CSS, an @eN ref, or { x, y } viewport coordinates (CSS pixels)',
      },
      {
        name: 'dragMode',
        type: '"auto" | "dom" | "mouse" | "touch"',
        description:
          'Default auto: visible pages use trusted input matching the device, hidden pages use the DOM; dom/mouse/touch force a dispatch method',
      },
      {
        name: 'durationMs',
        type: 'number',
        description:
          'Drag duration, 0–5000ms, default 400ms; movement is split into steps automatically',
      },
      PAGE_OBSERVE_PARAM,
      PAGE_DIAGNOSTICS_PARAM,
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    result: PAGE_ACTION_RESULT,
    notes: [
      'The start point is scrolled into view automatically; the end point must also be inside the current viewport, otherwise scroll the page first. In hidden pages auto uses the DOM and does not switch the active tab.',
    ],
    examples: [
      `page_drag --payload '{"tabId":12345,"from":{"x":350,"y":80},"to":{"x":80,"y":80}}'`,
      `page_drag --payload '{"tabId":12345,"from":"@e3","to":"#drop-zone","dragMode":"mouse"}'`,
    ],
  },
  {
    name: 'page_type',
    description:
      'Type text into a DOM input (compatible with React controlled components) or directly into the focused canvas/terminal via trusted keyboard input',
    aliasExamples: {
      page_fill: `page_type --payload '{"tabId":12345,"selector":"@e6","text":"Some text","clearFirst":true}'`,
    },
    params: [
      {
        name: 'selector',
        type: 'string',
        description:
          'Native CSS selector, or an @eN ref returned by page_snapshot or a page-action observation (the @ prefix is required). Omit to type directly into the currently focused target via trusted keyboard input',
      },
      { name: 'text', type: 'string', required: true, description: 'Text to enter' },
      {
        name: 'clearFirst',
        type: 'boolean',
        description:
          'Whether to clear existing content first; defaults to true when selector is provided and false when selector is omitted',
      },
      {
        name: 'typeMode',
        type: '"auto" | "dom" | "keyboard"',
        description:
          'Input mode: auto uses DOM for selector targets and trusted CDP keyboard input when selector is omitted; keyboard dispatches trusted key events (ASCII keyDown/keyUp, non-ASCII insertText)',
      },
      PAGE_OBSERVE_PARAM,
      PAGE_DIAGNOSTICS_PARAM,
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    result: PAGE_ACTION_RESULT,
    examples: [
      `page_type --payload '{"tabId":12345,"selector":"@e6","text":"search keywords"}'`,
      `page_type --payload '{"tabId":12345,"text":"whoami\\n"}'`,
    ],
  },
  {
    name: 'page_hover',
    description: 'Hover the mouse over a page element',
    params: [
      {
        name: 'selector',
        type: 'string',
        required: true,
        description:
          'Native CSS selector, or an @eN ref returned by page_snapshot or a page-action observation (the @ prefix is required)',
      },
      PAGE_OBSERVE_PARAM,
      PAGE_DIAGNOSTICS_PARAM,
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    result: PAGE_ACTION_RESULT,
    examples: [`page_hover --payload '{"tabId":12345,"selector":".nav-menu"}'`],
  },
  {
    name: 'page_scroll',
    description:
      'Scroll the page or a given container; when the page root is not scrollable, the active scroll area is discovered automatically',
    params: [
      {
        name: 'direction',
        type: '"up" | "down" | "top" | "bottom"',
        required: true,
        description: 'Scroll direction',
      },
      { name: 'distance', type: 'number', description: 'Scroll distance in px, default 600' },
      {
        name: 'selector',
        type: 'string',
        description:
          'Native CSS selector of the target scroll container, or an @eN ref returned by page_snapshot; scrolls the page when omitted',
      },
      {
        name: 'containerPolicy',
        type: '"self" | "nearest"',
        description:
          'Default self, requiring the selector itself to be scrollable; nearest falls back to the closest scrollable ancestor when it is not',
      },
      PAGE_OBSERVE_PARAM,
      PAGE_DIAGNOSTICS_PARAM,
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    result: [
      ...PAGE_ACTION_RESULT,
      'action.data returns moved, atTop/atBottom, scrollYBefore/After, maxScrollY, resolvedContainer, and ancestorDistance; automatically discovered inner containers provide a reusable containerSelector.',
    ],
    examples: [
      `page_scroll --payload '{"tabId":12345,"direction":"down"}'`,
      `page_scroll --payload '{"tabId":12345,"direction":"bottom"}'`,
      `page_scroll --payload '{"tabId":12345,"selector":".virtual-list","direction":"down","distance":800}'`,
      `page_scroll --payload '{"tabId":12345,"selector":"@e8","containerPolicy":"nearest","direction":"bottom"}'`,
    ],
  },
  {
    name: 'page_call_tool',
    description: 'Call a WebMCP tool provided by the current page',
    params: [
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: 'ID of the tab the tool belongs to',
      },
      {
        name: 'toolRef',
        type: 'string',
        required: true,
        description: 'Tool ref returned by the webmcp catalog',
      },
      {
        name: 'arguments',
        type: 'object',
        description: "JSON arguments per the tool's inputSchema, default {}",
      },
    ],
    notes: [
      'Get the ref from the webmcp catalog of tab_open, page_navigate, or page_snapshot. When the catalog is empty or the ref is stale, look again with page_snapshot includeWebMcp:"full".',
    ],
    result: [
      'Returns { result }. The tool result is data supplied by the page; after a failure, check the page state before deciding whether to retry.',
    ],
  },
  {
    name: 'page_runtime',
    description: 'Page runtime transport adapter; plugins use PluginPageClient or app.page',
    params: [
      {
        name: 'operation',
        type: 'string',
        required: true,
        description: 'resolve/attach/get/send/detach/activation',
      },
    ],
  },
  {
    name: 'page_eval',
    description: 'Run an arbitrary JavaScript expression in the page context',
    params: [
      {
        name: 'expression',
        type: 'string',
        required: true,
        description: 'JS expression to run; must evaluate to a function when args is passed',
      },
      {
        name: 'args',
        type: 'unknown[]',
        description:
          'JSON arguments passed to the page function; the SDK/CLI chunk large arguments automatically and keep the specified execution environment',
      },
      {
        name: 'executionWorld',
        type: 'string',
        description:
          'main (default) reads page JS; isolated uses a named isolated world, and extension connections need no debugger',
      },
      {
        name: 'worldId',
        type: 'string',
        description:
          'Required for isolated; starts with a lowercase letter, allows digits and hyphens, up to 64 characters',
      },
      {
        name: 'awaitPromise',
        type: 'boolean',
        description: 'Wait for completion when the expression returns a Promise, default true',
      },
      {
        name: 'frameId',
        type: 'string',
        description:
          'Target frame ID returned by page_frames, supported by both extension and CDP; when omitted, container/device-shell pages use the current business frame and normal pages use the main frame',
      },
      {
        ...PAGE_OBSERVE_PARAM,
        type: 'object',
        description:
          'Pass explicitly only when the expression modifies the page and you need to observe the result; otherwise it stays a lightweight bare execution',
      },
      PAGE_DIAGNOSTICS_PARAM,
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    notes: [
      'Prefer structured actions; run a minimal script only when they cannot express the need.',
    ],
    result: [
      'Returns { result } by default; an observe object enables observation and returns { action, observation }; with only diagnostics enabled, returns { action, diagnostics }. diagnostics=false does not enable wrapping. Failure stage semantics match page_click.',
    ],
    examples: [`page_eval --payload '{"tabId":12345,"expression":"document.title"}'`],
  },
  {
    name: 'page_inspect',
    description:
      "Query a DOM element's control state, count, bounding box, computed styles, occlusion, overflow, and nearest scroll container",
    params: [
      {
        name: 'selector',
        type: 'string',
        description:
          'Native CSS, an @eN ref returned by page_snapshot, or $0 (the current DevTools Elements selection); may be omitted for whole-page overflow diagnosis',
      },
      {
        name: 'filter',
        type: '"all" | "overflowing" | "horizontal-overflow" | "vertical-overflow" | "scrollable"',
        description: 'Result filter; when selector is omitted, a filter other than all is required',
      },
      {
        name: 'styles',
        type: 'string[]',
        description:
          'Computed style properties to return, default display/position/box-sizing/overflow-x/overflow-y',
      },
      {
        name: 'maxResults',
        type: 'number',
        description:
          'Maximum number of detail entries, default 20, max 100; count is the full match count unless scanTruncated is set',
      },
      {
        name: 'includeOuterHTML',
        type: 'boolean',
        description:
          'Whether to return outerHTML (up to 3000 characters); default true for $0, false for other targets',
      },
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    result: [
      'matches[] contain boundingBox, computedStyle, hitTest, scroll overflow amounts, and scrollContainer when available. Read occludedBy when receivesPointerEvents=false.',
      'state returns native/ARIA state and its source; missing fields mean unknown.',
      '$0 also returns resolvedSelector, attributes, XPath, and framework info when available.',
    ],
    examples: [
      `page_inspect --payload '{"tabId":12345,"selector":".form-field","styles":["display","width"]}'`,
      `page_inspect --payload '{"tabId":12345,"selector":"@e8"}'`,
      `page_inspect --payload '{"tabId":12345,"selector":"$0"}'`,
      `page_inspect --payload '{"tabId":12345,"filter":"horizontal-overflow"}'`,
      `page_inspect --payload '{"tabId":12345,"filter":"scrollable"}'`,
    ],
  },
  {
    name: 'page_press',
    description: 'Press a keyboard key or key combination in the page',
    aliases: ['page_press_key', 'page_key'],
    params: [
      {
        name: 'key',
        type: 'string',
        required: true,
        description:
          'Key name (Enter, Tab, Escape, Backspace, Delete, Insert, Arrow*, Home, End, PageUp, PageDown, Space, F1-F12) or any single printable ASCII character',
      },
      {
        name: 'modifiers',
        type: 'string[]',
        description: 'Modifier key array: ctrl/alt/shift/meta/cmd',
      },
      {
        name: 'dialogId',
        type: 'string',
        description:
          'Native dialog receipt or dialog.id from page_snapshot; only with Enter to accept or Escape to cancel',
      },
      {
        name: 'promptText',
        type: 'string',
        description: 'Text to enter when accepting a native prompt with dialogId + Enter',
      },
      {
        name: 'pressMode',
        type: '"auto" | "dom" | "keyboard"',
        description: 'Dispatch mode; auto falls back to DOM keyboard events in hidden pages',
      },
      PAGE_OBSERVE_PARAM,
      PAGE_DIAGNOSTICS_PARAM,
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    notes: [
      'In hidden pages, DOM mode supports Tab focus movement, Enter/Space activation of native controls, and Enter submission in inputs; native behaviors such as editing, selection, arrow keys, and page scrolling need a visible page and pressMode=keyboard.',
      'Native alert/confirm/prompt/beforeunload dialogs require an explicit dialogId; a plain Enter does not handle dialogs. Dialog handling bypasses DOM observation and does not replay the interrupted action; re-read the page afterwards.',
    ],
    result: [
      ...PAGE_ACTION_RESULT,
      'action.data.dispatchMode / fallbackReason / defaultAction describe the actual input path.',
    ],
    examples: [`page_press --payload '{"tabId":12345,"key":"Enter"}'`],
  },
  {
    name: 'page_wait',
    description: 'Wait for a duration, an element state, visible text, or a page condition',
    params: [
      {
        name: 'time',
        type: 'number',
        description: 'Milliseconds to wait (exactly one of time/selector/text/condition)',
      },
      {
        name: 'selector',
        type: 'string',
        description: 'Target CSS selector (exactly one of time/selector/text/condition)',
      },
      {
        name: 'state',
        type: '"attached" | "detached" | "visible" | "hidden"',
        description: 'Target state for selector, default attached',
      },
      { name: 'text', type: 'string', description: 'Visible text to wait for' },
      {
        name: 'exact',
        type: 'boolean',
        description: 'Whether text matches exactly, default false',
      },
      {
        name: 'condition',
        type: 'string',
        description: "JS expression polled in the page's main context; ends when it returns truthy",
      },
      {
        name: 'timeout',
        type: 'number',
        description: 'Wait timeout in milliseconds, default 10000',
      },
      {
        name: 'interval',
        type: 'number',
        description: 'Polling interval in milliseconds, default 200',
      },
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    notes: [
      'Provide exactly one of time / selector / text / condition; time ranges 0–60000ms. Page interactions already have built-in observation, so use this only when you need a standalone wait condition.',
      'When a known action must follow the wait immediately, use mearl run to await pageWait and then pageClick in one script, avoiding a model round trip. The overall --timeout must cover the wait and the follow-up actions; if the wait fails, the click is not performed.',
    ],
    examples: [
      `page_wait --payload '{"tabId":12345,"time":1000}'`,
      `page_wait --payload '{"tabId":12345,"selector":".dialog","state":"visible"}'`,
      `page_wait --payload '{"tabId":12345,"selector":".loading","state":"hidden"}'`,
      `page_wait --payload '{"tabId":12345,"text":"Submitted successfully"}'`,
      `page_wait --payload '{"tabId":12345,"condition":"window.appReady === true","timeout":30000}'`,
    ],
  },
  {
    name: 'page_navigate',
    description: 'Navigate the current tab to a URL, reload it, or go back/forward in history',
    aliasExamples: {
      page_reload: `page_navigate --payload '{"tabId":12345,"refresh":true}'`,
    },
    params: [
      {
        name: 'url',
        type: 'string',
        description: 'URL to navigate to; mutually exclusive with refresh/history',
      },
      {
        name: 'refresh',
        type: 'boolean',
        description:
          'When true, reloads the current page directly; mutually exclusive with url/history',
      },
      {
        name: 'history',
        type: '"back" | "forward"',
        description:
          "Go back or forward in the current tab's history; mutually exclusive with url/refresh",
      },
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    notes: ['Provide exactly one of url / refresh=true / history.'],
    examples: [
      `page_navigate --payload '{"tabId":12345,"url":"https://example.com/page2"}'`,
      `page_navigate --payload '{"tabId":12345,"refresh":true}'`,
      `page_navigate --payload '{"tabId":12345,"history":"back"}'`,
    ],
  },
  {
    name: 'page_upload',
    description: 'Upload one or more files to an <input type="file"> element',
    params: [
      {
        name: 'files',
        type: 'object[]',
        description:
          'Caller absolute path {filePath} or browser artifact {artifactId}; either this or filePaths',
      },
      {
        name: 'selector',
        type: 'string',
        required: true,
        description:
          'Native CSS selector, or an @eN ref returned by page_snapshot or a page-action observation (the @ prefix is required); must point to input[type=file]',
      },
      {
        name: 'filePaths',
        type: 'string[]',
        description: 'Array of absolute paths on the browser host; either this or files',
      },
      PAGE_OBSERVE_PARAM,
      PAGE_DIAGNOSTICS_PARAM,
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    result: PAGE_ACTION_RESULT,
    notes: [
      "Writes directly to input[type=file] without relying on a file chooser; hidden file inputs work too. For an external Provider's file-relay capability, run mearl <providerId>.",
      'Over a Chrome extension connection, files are transferred in chunks, up to 256 MiB per call. filePaths are read by Chrome directly and require "Allow access to file URLs" to be enabled. Direct CDP needs no such extension setting.',
    ],
    examples: [
      `page_upload --payload '{"tabId":12345,"selector":"#file-input","files":[{"filePath":"/Users/me/photo.jpg"}]}'`,
    ],
  },
  // ── Page perception ──────────────────────────────────────────────────────────────
  {
    name: 'page_snapshot',
    description:
      'Get a page structure snapshot with @refs; uses the accessibility tree by default, or the rendered DOM when requested',
    params: [
      {
        name: 'includeWebMcp',
        type: '"full"',
        description:
          "Explicitly look up the page's WebMCP tool catalog and return the webmcp array",
      },
      {
        name: 'depth',
        type: 'number',
        description: 'Tree depth, default 15; raise it for complex pages',
      },
      {
        name: 'mode',
        type: '"full" | "interactive" | "viewport" | "dom"',
        description:
          'Default full; interactive/viewport prune the AX tree; use dom to read the rendered DOM when AX info is missing',
      },
      {
        name: 'ocr',
        type: '"auto" | "always" | "off"',
        description:
          'Desktop Provider only: when the AX tree is sparse or a window is custom-drawn, enable system OCR to fill gaps and generate clickable @eN refs (default auto)',
      },
      {
        name: 'rootSelector',
        type: 'string',
        description:
          'Get only the subtree of the given CSS element; combinable with mode; mutually exclusive with rootRef',
      },
      {
        name: 'rootRef',
        type: 'string',
        description:
          'Get a subtree rooted at an existing @eN ref; mutually exclusive with rootSelector',
      },
      {
        name: 'ancestorDepth',
        type: 'number',
        description:
          'Number of DOM ancestor levels to extend upward from rootRef, default 0, max 20',
      },
      {
        name: 'query',
        type: '{ text?: string; role?: string; exact?: boolean }',
        description:
          "Server-side filter of the current mode's tree by name / role, keeping only matching nodes and their ancestor paths",
      },
      {
        name: 'maxNodes',
        type: 'number',
        description: 'Maximum number of nodes to output; 0 means unlimited',
      },
      {
        name: 'maxChars',
        type: 'number',
        description:
          'Maximum snapshot characters, default 60000; the head and tail are kept when exceeded; 0 means unlimited',
      },
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    notes: [
      'Provide at least one of query.text / query.role; query.exact defaults to true. Each snapshot refreshes the set of valid refs.',
      'interactive falls back to viewport when there are no AX controls and never switches to dom automatically; Canvas content needs a screenshot.',
    ],
    result: [
      'Returns snapshot, elementCount, outputNodeCount, mode; truncated=true when truncated.',
      '@eN refs in the snapshot can be used for actions directly; the internal node mapping lives only at runtime. Groups with no name, no ref, and no state are collapsed into their children.',
      'query returns matches and the full matchCount; matches holds at most 100 items, with matchesTruncated=true when trimmed. Viewport clipping for containers/iframes returns outerViewport, contentViewport, and scroll positions.',
    ],
    examples: [
      `page_snapshot --payload '{"tabId":12345}'`,
      `page_snapshot --payload '{"tabId":1,"mode":"viewport"}'`,
      `page_snapshot --payload '{"tabId":1,"mode":"dom"}'`,
      `page_snapshot --payload '{"tabId":1,"rootSelector":"[role=dialog]"}'`,
      `page_snapshot --payload '{"tabId":1,"rootRef":"@e8","ancestorDepth":1}'`,
      `page_snapshot --payload '{"tabId":1,"query":{"text":"Save","role":"button"}}'`,
    ],
  },
  {
    name: 'page_screenshot',
    description: 'Take a screenshot of the current viewport or a given element',
    outputFlag: true,
    params: [
      {
        name: 'selector',
        type: 'string',
        description: "CSS selector; when given, only that element's area is captured",
      },
      { name: 'format', type: '"png" | "jpeg"', description: 'Image format, default png' },
      { name: 'quality', type: 'number', description: 'JPEG quality (0-100), default 80' },
      {
        name: 'captureMode',
        type: '"cdp" | "visible"',
        description:
          'Default cdp. On a pure CDP connection, visible activates the target tab when necessary and captures once it is visible. On an extension connection, visible captures the already-active tab, needs no debugger for ordinary web pages, and does not support selector. Device emulation reuses the emulation session and captures the business viewport.',
      },
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    notes: [
      'Use --output <path> to save the image; when omitted, stdout returns JSON with base64 data, so avoid loading it directly as text.',
    ],
    result: [
      'meta contains format, width, height, viewport ({ width, height, devicePixelRatio } in CSS pixels when available), size, url, title; width and height are the physical pixels of the actual screenshot.',
    ],
    examples: [
      `page_screenshot --payload '{"tabId":12345}' --output ./screenshot.png`,
      `page_screenshot --payload '{"tabId":12345,"captureMode":"visible"}' --output ./screenshot.png`,
      `page_screenshot --payload '{"tabId":12345,"selector":".product-card"}' --output ./card.png`,
    ],
  },
  // ── Mobile emulation ────────────────────────────────────────────────────────────
  {
    name: 'set_device_emulation',
    description:
      'Switch the target tab to mobile emulation (viewport/DPR/UA/touch/visual scale), equivalent to the DevTools device toolbar, scoped per tab; debugging control must be kept for it to stay in effect',
    summary: 'Set or clear device emulation on the target tab',
    params: [
      {
        name: 'enabled',
        type: 'boolean',
        required: true,
        description: 'true enables, false clears',
      },
      {
        name: 'preset',
        type: DEVICE_PRESET_TYPE,
        description:
          'Built-in device preset providing default width/height/DPR/UA; legacy model IDs remain supported',
      },
      { name: 'width', type: 'number', description: 'Viewport width (overrides preset)' },
      { name: 'height', type: 'number', description: 'Viewport height (overrides preset)' },
      { name: 'deviceScaleFactor', type: 'number', description: 'DPR (overrides preset)' },
      {
        name: 'scale',
        type: 'number',
        description:
          'Visual scale of the picture; does not change viewport size or DPR; must be a finite positive number, default 1',
      },
      {
        name: 'mobile',
        type: 'boolean',
        description: 'Whether to use mobile rendering mode; inferred from preset by default',
      },
      { name: 'userAgent', type: 'string', description: 'Custom UA (overrides preset)' },
      {
        name: 'orientation',
        type: '"portrait" | "landscape"',
        description: 'Orientation, default portrait',
      },
      {
        name: 'touch',
        type: 'boolean',
        description:
          'Whether to enable touch events; inferred from preset by default, follows mobile when there is no preset',
      },
      {
        name: 'deviceShell',
        type: 'boolean',
        description:
          'Whether to use an iframe WebView and render the top status bar and bottom action area, default false',
      },
      {
        name: 'splitScreen',
        type: 'boolean',
        description:
          'Whether to place the home page and business page in left and right WebViews; only takes effect with device emulation enabled, deviceShell=true, and landscape orientation; default false',
      },
      {
        name: 'reload',
        type: 'boolean',
        description: 'Whether to reload the page after enabling, default true',
      },
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    notes: [
      'Without a preset, width/height must be provided together and userAgent is required; mobile defaults to true and touch follows mobile.',
      'A reload is required when deviceShell is turned on or removed; splitScreen only takes effect with device emulation enabled, deviceShell=true, and landscape orientation.',
    ],
    result: [
      'Returns the actual viewport (width/height/deviceScaleFactor/scale), UA, mobile, touch, orientation, deviceShell, splitScreen, and reloaded; confirm the effective state from the response.',
    ],
    examples: [
      `set_device_emulation --payload '{"tabId":12345,"enabled":true,"preset":"iphone-17-pro"}'`,
      `set_device_emulation --payload '{"tabId":12345,"enabled":true,"preset":"pixel-11","orientation":"landscape"}'`,
      `set_device_emulation --payload '{"tabId":12345,"enabled":true,"preset":"ipad-mini-a17-pro","orientation":"landscape","deviceShell":true,"splitScreen":true}'`,
      `set_device_emulation --payload '{"tabId":12345,"enabled":false}'`,
    ],
  },
  {
    name: 'set_app_profile',
    description:
      'Emulate an app container (app profile) on the target tab, enabling JSBridge and container behavior as configured. Can also set an installed network control, and with emulation it drives device emulation too',
    summary: 'Set or clear App container emulation on the target tab',
    params: [
      {
        name: 'enabled',
        type: 'boolean',
        required: true,
        description: 'true enables, false clears',
      },
      {
        name: 'profile',
        type: 'string',
        description:
          "Installed Profile ID (required when enabled=true); the current dynamic help lists the target browser's catalog directly",
      },
      { name: 'os', type: '"ios" | "android"', description: 'Container OS, default ios' },
      { name: 'language', type: 'string', description: 'App container language override' },
      {
        name: 'refreshDefinition',
        type: 'boolean',
        description: 'Adopt the latest Profile immediately, keeping explicit user settings',
      },
      {
        name: 'lockDefinition',
        type: 'boolean',
        description:
          'Pin the current definition; by default it updates automatically on the next reload or document navigation',
      },
      {
        name: 'appVersion',
        type: 'string',
        description: 'Override the default App version in the profile',
      },
      {
        name: 'deviceModel',
        type: 'string',
        description: 'Android model name (inserted into the UA and __DEVICE_MODEL__)',
      },
      {
        name: 'bridgeConfig',
        type: 'object',
        description:
          'Declaratively override bridge methods, like {methods:{api:{behavior|response|noop,silent?}}}; does not run configuration scripts',
      },
      {
        name: 'networkControl',
        type: 'object | null',
        description:
          'Optional installed network control {id,value}; null clears it, omitted keeps the current setting. Applies to the target tab only',
      },
      {
        name: 'emulation',
        type: 'object',
        description:
          'Optional linked device parameters; fields match set_device_emulation without enabled/reload; fields override the device the Profile recommends, deviceShell defaults to true, and splitScreen=true may be passed in landscape. When omitted, the device is neither set nor cleared',
      },
      {
        name: 'reload',
        type: 'boolean',
        description: 'Whether to reload the page after applying/clearing, default true',
      },
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
    ],
    notes: [
      'Enable only when the user explicitly asks for App/client/container/JSBridge emulation. For mobile viewports or plain H5 debugging, use set_device_emulation.',
      'emulation={} uses the device the Profile recommends; with enabled=false, omitting emulation clears only the App injection, and passing {} also clears device emulation.',
      'bridgeConfig.methods declares exactly one of behavior / response / noop per method, and silent may be passed; only controlled behaviors, fixed JSON responses, or a successful no-op are supported, and configuration scripts are not run.',
    ],
    result: [
      'Returns enabled, profile, label, userAgent, os, networkControl, reloaded; with linked devices, the actual emulation is also returned.',
    ],
    examples: [
      `set_app_profile --payload '{"tabId":12345,"enabled":true,"profile":"reader"}'`,
      `set_app_profile --payload '{"tabId":12345,"enabled":true,"profile":"reader","networkControl":{"id":"environment","value":"pre"}}'`,
      `set_app_profile --payload '{"tabId":12345,"enabled":false,"networkControl":null}'`,
      `set_app_profile --payload '{"tabId":12345,"enabled":true,"profile":"reader","emulation":{}}'`,
      `set_app_profile --payload '{"tabId":12345,"enabled":true,"profile":"wallet","emulation":{"preset":"pixel-11","deviceShell":true}}'`,
      `set_app_profile --payload '{"tabId":12345,"enabled":true,"profile":"reader","emulation":{"preset":"ipad-mini-a17-pro","orientation":"landscape","deviceShell":true,"splitScreen":true}}'`,
      `set_app_profile --payload '{"tabId":12345,"enabled":false}'`,
      `set_app_profile --payload '{"tabId":12345,"enabled":false,"emulation":{}}'`,
    ],
  },
  {
    name: 'set_timezone',
    description:
      "Override the target tab's time zone; pass an empty string to restore the browser default",
    params: [
      { name: 'tabId', type: 'number', required: true, description: 'Target tab ID' },
      {
        name: 'timezone',
        type: 'string',
        required: true,
        description: 'IANA time zone ID (e.g. Asia/Shanghai); an empty string clears the override',
      },
    ],
    examples: [
      `set_timezone --payload '{"tabId":12345,"timezone":"America/New_York"}'`,
      `set_timezone --payload '{"tabId":12345,"timezone":""}'`,
    ],
  },
  {
    name: 'get_cookie',
    description:
      'Read one specified non-partitioned cookie from the target browser; HttpOnly cookies are refused',
    params: [
      {
        name: 'tabId',
        type: 'number',
        description:
          "Optional; the cookie store of the given tab, defaults to the browser's default store",
      },
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'Name of the cookie to read; listing all cookies is not supported',
      },
      {
        name: 'url',
        type: 'string',
        description: "Cookie lookup URL; required without tabId, defaults to the given tab's URL",
      },
      {
        name: 'domain',
        type: 'string',
        description:
          'Optional exact domain filter; only the host of the cookie lookup URL or its parent domains are allowed',
      },
      { name: 'path', type: 'string', description: 'Optional exact path filter' },
    ],
    notes: [
      'Reads only the specified non-partitioned cookie; it does not list all cookies or fall back to partitioned ones, and HttpOnly is refused; reading authentication tokens is forbidden. Specifying url does not navigate, and specifying tabId only to select a store does not start capture.',
    ],
    result: ['found=true with value/domain/path when found; found=false otherwise.'],
    examples: [
      `get_cookie --payload '{"tabId":12345,"name":"feature_flag"}'`,
      `get_cookie --payload '{"url":"https://www.shop.com/","name":"account_name"}'`,
      `get_cookie --payload '{"tabId":12345,"name":"feature_channel","domain":"example.com"}'`,
      `get_cookie --payload '{"tabId":12345,"name":"account_name","url":"https://www.shop.com/","domain":"example.com","path":"/"}'`,
    ],
  },
  {
    name: 'set_cookie',
    description:
      'Set one specified non-partitioned session cookie in the target browser, optionally reloading a given page',
    params: [
      {
        name: 'tabId',
        type: 'number',
        description: 'Optional; the cookie store of the given tab, required when reload=true',
      },
      {
        name: 'url',
        type: 'string',
        description: "Cookie target URL; required without tabId, defaults to the given tab's URL",
      },
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'Cookie name',
      },
      {
        name: 'value',
        type: 'string',
        required: true,
        description: 'Cookie value; may be an empty string, which does not delete the cookie',
      },
      {
        name: 'domain',
        type: 'string',
        description:
          "Cookie domain, defaults to the target URL's host; only the target host or its parent domains are allowed",
      },
      { name: 'path', type: 'string', description: 'Cookie path, default /' },
      {
        name: 'reload',
        type: 'boolean',
        description:
          'Whether to reload the given tabId after setting, default false; tabId is required when true',
      },
    ],
    notes: [
      "Writes only non-partitioned session cookies; deletion is not supported. With reload=true, authorization for both the target domain and the reloaded page's domain is checked.",
    ],
    result: [
      'Returns url/name/domain/path/reloaded, plus tabId when a tab is given; the cookie value is not echoed.',
    ],
    examples: [
      `set_cookie --payload '{"tabId":12345,"name":"feature_flag","value":"enabled"}'`,
      `set_cookie --payload '{"url":"https://www.shop.com/","name":"feature_flag","value":"enabled"}'`,
      `set_cookie --payload '{"tabId":12345,"name":"feature_channel","value":"3.6.63","domain":"example.com","reload":true}'`,
    ],
  },
  // ── Other ──────────────────────────────────────────────────────────────────
  {
    name: 'page_frames',
    description: "List the page's main frame and all iframes",
    params: [{ name: 'tabId', type: 'number', required: true, description: 'Target tab ID' }],
    result: [
      'frames[] contain frameId, url, name, and isMainFrame; frameId can be used with actions that support frame targeting, such as page_eval.',
    ],
    examples: [`page_frames --payload '{"tabId":12345}'`],
  },
  {
    name: 'request_permission',
    description:
      'Request access permission for a domain or a declared Skill plugin permission (prompting the user to authorize when needed)',
    params: [
      {
        name: 'domain',
        type: 'string',
        description: 'Domain to authorize, e.g. example.com',
      },
      {
        name: 'plugin',
        type: 'string',
        description: 'Registered Skill plugin name to authorize, e.g. video',
      },
      {
        name: 'permission',
        type: 'string',
        description: 'Declared plugin permission to request, e.g. cookies.read',
      },
      {
        name: 'title',
        type: 'string',
        description: 'Optional display title for the permission prompt',
      },
    ],
    notes: [
      'domain is a plain host name, not a URL. Request it when send_request or set_rule reports missing browser domain permission.',
      "A popup waits for the user's choice; a 90-second timeout or dismissal counts as a denial; retry the original request only after granted=true.",
    ],
    result: ['Returns granted and domain, plus origin when authorization succeeds.'],
    examples: [`request_permission --payload '{"domain":"example.com"}'`],
  },
  // ── Composite calls ────────────────────────────────────────────────────────────────
  {
    name: 'run_actions',
    description:
      'Run multiple actions in sequence to cut round-trip latency. Stops at the first error and returns the completed steps; page actions inside steps have no built-in observation',
    summary: 'Run multiple actions in sequence, stopping at the first error',
    params: [
      {
        name: 'actions',
        type: 'Array<{action: string, data?: object}>',
        required: true,
        description: 'List of actions to run in order',
      },
      {
        name: 'tabId',
        type: 'number',
        required: true,
        description: "tabId shared by all steps; a step's own tabId takes precedence",
      },
    ],
    notes: [
      "Up to 50 steps; nested run_actions is not allowed. When each step's effect drives the next decision, call plain actions one at a time.",
    ],
    result: [
      'Returns results, completedSteps, totalSteps; on failure includes error/failedStep, and later steps are not run.',
    ],
    examples: [
      `run_actions --payload '{"tabId":12345,"actions":[{"action":"page_hover","data":{"selector":"#menu"}},{"action":"page_click","data":{"selector":"#menu-item"}}]}'`,
    ],
  },
] as const satisfies readonly CommandDef[];

type AssertNever<T extends never> = T;
type _MissingCommandActions = AssertNever<
  Exclude<BrowserCommandAction, (typeof COMMANDS)[number]['name'] | 'capture_checkpoint'>
>;

export const COMMAND_MAP: ReadonlyMap<string, CommandDef> = new Map(
  COMMANDS.map(command => [command.name, command]),
);

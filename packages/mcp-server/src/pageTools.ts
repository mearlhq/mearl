import {
  MCP_INSPECT_TARGETS,
  MCP_INTERACT_OPERATIONS,
  MCP_MEDIA_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function pageTools() {
  const OBSERVE_INPUT_SCHEMA = {
    type: ['object', 'boolean'],
    default: {},
    description:
      'Enabled by default: observes DOM, related requests, and navigation stability, returning { action, observation }. With false and diagnostics off, returns the bare action result; with only diagnostics on, returns { action, diagnostics }',
    properties: {
      quietMs: {
        type: 'number',
        description: 'Stability window to wait after the last DOM change, default 100ms',
      },
      firstChangeTimeoutMs: {
        type: 'number',
        description: 'Max wait when no DOM change occurs, default 500ms',
      },
      timeoutMs: {
        type: 'number',
        description:
          'Max time for the whole observation phase, default 3000ms (also caps same-page network waiting)',
      },
      network: {
        type: 'boolean',
        description:
          'Default true; false skips network tracking and same-page network-idle waiting but keeps DOM deltas and @eN refs (good for pure front-end transitions)',
      },
      navigationGraceMs: {
        type: 'number',
        description:
          'Base grace period to wait for navigation to start after a low-signal click or key press, default 1000ms',
      },
      navigationTimeoutMs: {
        type: 'number',
        description:
          'Max time to wait for the page to become ready after navigation starts, default 15000ms',
      },
      networkIdleMs: {
        type: 'number',
        description:
          'Time to stay quiet after the document loads and related requests drop to zero, default 500ms',
      },
      contentReadyAfterMs: {
        type: 'number',
        description:
          'Fallback guard period for structural stability, default min(5000, navigationTimeoutMs / 2)',
      },
    },
  };

  const DIAGNOSTICS_INPUT_SCHEMA = {
    type: ['object', 'boolean'],
    default: false,
    description:
      'Default off; true returns error logs/business requests added during the action; an object customizes channels and can explicitly enable events',
    properties: {
      logs: {
        type: ['object', 'boolean'],
        properties: {
          level: { type: 'string', enum: ['log', 'warn', 'error', 'info', 'all'] },
          limit: { type: 'number', default: 100 },
          filter: { type: 'string' },
        },
      },
      requests: {
        type: ['object', 'boolean'],
        properties: {
          source: { type: 'string', enum: ['protocol', 'requests', 'all'] },
          count: { type: 'number', default: 100 },
          filter: { type: 'string' },
          includeBody: { type: 'boolean', default: false },
          includeHeaders: { type: 'boolean', default: false },
          maxBodySize: { type: 'number', description: 'Max characters per request/response body' },
          fields: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 100,
            description:
              'Extract the given field paths from the response body, e.g. data.list[0].id',
          },
          keysOnly: {
            type: 'boolean',
            description: 'Return only the data structure, without leaf values',
          },
        },
      },
      events: {
        type: ['object', 'boolean'],
        properties: {
          source: { type: 'string' },
          event_type: { type: 'string' },
          filter: { type: 'string' },
          limit: { type: 'number', default: 100 },
          includeRaw: { type: 'boolean', default: false },
        },
      },
    },
  };

  return defineMcpTools([
    {
      name: 'browser_page_snapshot',
      description:
        'Get the page structure tree with @ref; refs can be used directly in later actions. Uses the accessibility tree by default; when AX is sparse, pass mode="dom" to read the rendered DOM. Discovered WebMCP tools are returned in webmcp; use includeWebMcp="full" to query again.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          mode: {
            type: 'string',
            enum: ['full', 'interactive', 'viewport', 'dom'],
            description:
              'full is the complete AX tree (default); interactive keeps only AX controls in the current viewport; viewport is the visible AX tree; dom reads the actual rendered DOM',
          },
          ocr: {
            type: 'string',
            enum: ['auto', 'always', 'off'],
            description:
              'Desktop Provider only: when the AX tree is sparse or the window is self-drawn, enable system OCR to fill gaps and assign clickable @eN (default auto)',
          },
          depth: {
            type: 'number',
            description: 'Max accessibility tree depth, default 15',
            default: 15,
          },
          rootSelector: {
            type: 'string',
            description:
              'Get only the subtree of the given CSS element; mutually exclusive with rootRef',
          },
          rootRef: {
            type: 'string',
            description: 'Get a subtree rooted at an existing snapshot ref (e.g. "@e8")',
          },
          ancestorDepth: {
            type: 'number',
            description:
              'Number of DOM ancestor levels to expand upward from rootRef, default 0, max 20',
            minimum: 0,
            maximum: 20,
          },
          query: {
            type: 'object',
            description:
              'Filter the current mode tree by name / role, keeping only matched nodes and their ancestor paths',
            properties: {
              text: { type: 'string', description: 'Accessibility name to match' },
              role: { type: 'string', description: 'AX role to match' },
              exact: {
                type: 'boolean',
                description: 'text matches exactly by default; false matches substrings',
              },
            },
          },
          includeWebMcp: {
            type: 'string',
            enum: ['full'],
            description:
              'Explicitly re-query the page WebMCP tool catalog, returning the webmcp array',
          },
          maxNodes: {
            type: 'number',
            description: 'Max nodes to output; 0 means unlimited',
          },
          maxChars: {
            type: 'number',
            description: 'Max characters to output, default 60000; 0 means unlimited',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_inspect',
      description:
        'Inspect page DOM layout/styles/occlusion/overflow, or list the main frame and all iframes. target defaults to elements; target="frames" returns a frameId list usable with browser_page_eval / browser_page_click.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          target: {
            type: 'string',
            enum: Object.keys(MCP_INSPECT_TARGETS),
            description:
              'Inspection target: elements (default; DOM geometry/styles/occlusion/overflow) or frames (list frameIds)',
            default: 'elements',
          },
          selector: {
            type: 'string',
            description:
              'elements mode: native CSS, @eN ref, or the current DevTools selection "$0"; may be omitted for a full-page overflow scan',
          },
          filter: {
            type: 'string',
            enum: ['all', 'overflowing', 'horizontal-overflow', 'vertical-overflow', 'scrollable'],
            description:
              'elements: result filter; a non-all filter is required when selector is omitted',
          },
          styles: {
            type: 'array',
            items: { type: 'string' },
            description: 'elements: list of computed style properties to return',
          },
          maxResults: {
            type: 'number',
            minimum: 1,
            maximum: 100,
            description: 'elements: max detail entries returned, default 20',
          },
          includeOuterHTML: {
            type: 'boolean',
            description:
              'elements: include outerHTML (up to 3000 characters); default true for $0, false otherwise',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_navigate',
      description:
        'Navigate a tab to a URL, reload with refresh:true, or move through history with history:"back"|"forward". The three modes are mutually exclusive; discovered WebMCP tools are returned in webmcp.',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          url: {
            type: 'string',
            description: 'URL to navigate to; mutually exclusive with refresh/history',
          },
          refresh: {
            type: 'boolean',
            description: 'When true, reload the current page; mutually exclusive with url/history',
            default: false,
          },
          history: {
            type: 'string',
            enum: ['back', 'forward'],
            description:
              'Go back or forward in the tab history; mutually exclusive with url/refresh',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_click',
      description:
        'Click a page element; exactly one of selector, text, or point must be provided.',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          selector: {
            type: 'string',
            description:
              'Native CSS selector or @eN ref (must have the "@" prefix). Playwright pseudo-classes such as :has-text/:visible are unsupported. Mutually exclusive with text/point',
          },
          text: {
            type: 'string',
            description:
              'Locate by visible text (accessibility name); can be disambiguated with role/exact/scope. Mutually exclusive with selector/point',
          },
          point: {
            type: 'object',
            description:
              'Click at viewport coordinates (CSS pixels, origin top-left). Mutually exclusive with selector/text',
            properties: {
              x: { type: 'number', description: 'X coordinate (CSS pixels)' },
              y: { type: 'number', description: 'Y coordinate (CSS pixels)' },
            },
            required: ['x', 'y'],
          },
          frameId: {
            type: 'string',
            description:
              'Extension backend only: frame for the CSS/text query or active-frame coordinates; when omitted, containers use the current business frame',
          },
          coordinateSpace: {
            type: 'string',
            enum: ['outer-viewport', 'active-frame'],
            description:
              'Only with point; defaults to active-frame in phone-shell preview, outer-viewport elsewhere',
          },
          role: {
            type: 'string',
            description:
              'Used with text: filter by AX role to disambiguate (e.g. "button", "link")',
          },
          exact: {
            type: 'boolean',
            description: 'Used with text: default true for exact match; false matches substrings',
            default: true,
          },
          scope: {
            type: 'string',
            description:
              'Used with text: restrict matching to the subtree of the given CSS element or @eN ref',
          },
          clickMode: {
            type: 'string',
            enum: ['auto', 'dom', 'mouse', 'touch'],
            description:
              'Default auto: visible pages use trusted input matching the device, hidden pages use DOM; dom/mouse/touch can force a mode',
            default: 'auto',
          },
          button: {
            type: 'string',
            enum: ['left', 'right', 'middle'],
            description: 'Mouse button for trusted mouse clicks, default left',
            default: 'left',
          },
          clickCount: {
            type: 'number',
            minimum: 1,
            maximum: 3,
            description: 'Consecutive mouse click count (1-3, e.g. 2 for double-click), default 1',
            default: 1,
          },
          captureClipboard: {
            type: 'boolean',
            description:
              'When true, intercepts clipboard writes during the click and returns clipboard.{text,source} without modifying the OS clipboard',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_type',
      description:
        'Type text into a DOM input (compatible with controlled components such as React), or omit selector to type directly into the focused canvas/terminal via trusted keyboard events.',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          selector: {
            type: 'string',
            description:
              'Native CSS selector or @eN ref (must have the "@" prefix). Omit to type directly into the currently focused target via trusted keyboard input',
          },
          text: {
            type: 'string',
            description: 'Text to enter',
          },
          clearFirst: {
            type: 'boolean',
            description:
              'Clear existing input content first; defaults to true when selector is provided and false when selector is omitted',
          },
          typeMode: {
            type: 'string',
            enum: ['auto', 'dom', 'keyboard'],
            description:
              'Input mode: auto uses DOM for selector targets and trusted CDP keyboard input when selector is omitted; keyboard dispatches trusted key events',
            default: 'auto',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'text'],
      },
    },
    {
      name: 'browser_page_interact',
      description:
        'Perform hover, drag, scroll, or key press on the page, with built-in observation by default. operation: hover (needs selector), drag (needs from + to), scroll (needs direction; optional selector/distance/containerPolicy), press (needs key; use dialogId for native dialogs).',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_INTERACT_OPERATIONS),
            description: 'Page interaction type',
          },
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          selector: {
            type: 'string',
            description:
              'Required for hover, optional for scroll: native CSS selector or @eN ref (must have the "@" prefix)',
          },
          from: {
            description:
              'Required start point for drag: CSS/@eN selector or { x, y } viewport coordinates',
            anyOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: { x: { type: 'number' }, y: { type: 'number' } },
                required: ['x', 'y'],
              },
            ],
          },
          to: {
            description:
              'Required end point for drag: CSS/@eN selector or { x, y } viewport coordinates',
            anyOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: { x: { type: 'number' }, y: { type: 'number' } },
                required: ['x', 'y'],
              },
            ],
          },
          dragMode: {
            type: 'string',
            enum: ['auto', 'dom', 'mouse', 'touch'],
            description: 'drag: dispatch mode, default auto',
          },
          durationMs: {
            type: 'number',
            minimum: 0,
            maximum: 5000,
            description: 'drag: duration in ms, default 400',
          },
          direction: {
            type: 'string',
            enum: ['up', 'down', 'top', 'bottom'],
            description: 'Required for scroll: scroll direction',
          },
          distance: {
            type: 'number',
            description: 'scroll: distance in pixels (up/down only), default 600',
          },
          containerPolicy: {
            type: 'string',
            enum: ['self', 'nearest'],
            description:
              'scroll: default self; nearest uses the closest scrollable ancestor when selector is not scrollable',
          },
          key: {
            type: 'string',
            description:
              'Required for press: named key (Enter, Tab, Escape, Backspace, Delete, Insert, Arrow*, Home, End, PageUp, PageDown, Space, F1-F12) or any single printable ASCII character',
          },
          modifiers: {
            type: 'array',
            items: { type: 'string' },
            description: 'press: modifier key array (e.g. ["Control", "Shift"])',
          },
          dialogId: {
            type: 'string',
            description:
              'press: dialog.id when handling a native alert/confirm/prompt (used with Enter/Escape)',
          },
          promptText: {
            type: 'string',
            description:
              'press: text to enter when accepting a native prompt with dialogId + Enter',
          },
          pressMode: {
            type: 'string',
            enum: ['auto', 'dom', 'keyboard'],
            description: 'press: dispatch mode; auto falls back to DOM key events on hidden pages',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['operation', 'tabId'],
      },
    },
    {
      name: 'browser_page_wait',
      description:
        'Standalone wait: use only when there is no preceding action, to wait a fixed time, a selector state, visible text, or a page condition (exactly one of the four). Async stabilization after clicks and input is handled by the built-in observation of the interaction tools.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          time: {
            type: 'number',
            description: 'Fixed wait in ms (exactly one of time/selector/text/condition)',
          },
          selector: {
            type: 'string',
            description: 'CSS selector (exactly one of time/selector/text/condition)',
          },
          state: {
            type: 'string',
            enum: ['attached', 'detached', 'visible', 'hidden'],
            description: 'Target state for selector, default attached',
            default: 'attached',
          },
          text: {
            type: 'string',
            description:
              'Visible text to wait for on the page (exactly one of time/selector/text/condition)',
          },
          exact: {
            type: 'boolean',
            description: 'Whether text matches exactly, default false',
            default: false,
          },
          condition: {
            type: 'string',
            description:
              'JS expression polled in the page main context; ends when truthy (exactly one of the four)',
          },
          timeout: {
            type: 'number',
            description: 'Wait timeout in ms, default 10000',
            default: 10000,
          },
          interval: {
            type: 'number',
            description: 'selector/condition polling interval in ms, default 200',
            default: 200,
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_eval',
      description:
        'Execute a minimal JavaScript expression in the page context (pass expression), or call a WebMCP tool declared by the page (pass toolRef + arguments). expression and toolRef are mutually exclusive. eval runs bare by default and returns { result }; pass an observe object only when you need to observe page changes.',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          expression: {
            type: 'string',
            description: 'JavaScript expression to execute (mutually exclusive with toolRef)',
          },
          frameId: {
            type: 'string',
            description:
              'frameId returned by browser_page_inspect target="frames"; when omitted, containers use the current business frame and normal pages use the main frame',
          },
          awaitPromise: {
            type: 'boolean',
            description: 'Wait for completion when expression returns a Promise, default true',
            default: true,
          },
          observe: {
            type: 'object',
            properties: OBSERVE_INPUT_SCHEMA.properties,
            description:
              'Pass only when the expression modifies the page and you need to observe the result',
          },
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
          toolRef: {
            type: 'string',
            description:
              'Tool ref returned by the WebMCP catalog (mutually exclusive with expression)',
          },
          arguments: {
            type: 'object',
            additionalProperties: true,
            description: 'Used with toolRef: JSON arguments per the tool inputSchema, default {}',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_media',
      description:
        'Handle page file uploads, trigger downloads, and record tabs (local Chrome 153+). operation: upload (upload to input[type=file]; needs tabId + selector + files/filePaths), download (listen first, then click and wait for the download; needs tabId + trigger; outputPath can save to the host), record_start (needs tabId), record_status (needs browser + recordingId), record_stop (needs browser + recordingId; outputPath can export MP4 to the host; auto-stops after 60 seconds).',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_MEDIA_OPERATIONS),
            description: 'File or recording operation',
          },
          tabId: {
            type: 'number',
            description: 'Required for upload / download / record_start: target tab ID',
          },
          browser: {
            type: 'string',
            description:
              'record_* target browser; for record_status/record_stop pass the browserId returned by record_start',
          },
          selector: {
            type: 'string',
            description:
              'Required for upload: CSS selector or @eN ref pointing to input[type=file]',
          },
          files: {
            type: 'array',
            description:
              'upload: caller absolute path { filePath } or browser artifact { artifactId }; alternative to filePaths',
            items: {
              type: 'object',
              properties: {
                filePath: { type: 'string' },
                artifactId: { type: 'string' },
              },
            },
          },
          filePaths: {
            type: 'array',
            items: { type: 'string' },
            description:
              'upload: array of absolute paths on the browser host; alternative to files',
          },
          trigger: {
            type: 'object',
            description:
              'Required for download: click params that trigger the download (same as browser_page_click without tabId)',
          },
          url: {
            type: 'string',
            description: 'download (optional): expected download URL',
          },
          timeout: {
            type: 'number',
            description: 'download: wait in ms, default 30000',
          },
          recordingId: {
            type: 'string',
            description:
              'Required for record_status / record_stop: recording ID returned by record_start',
          },
          maxWidth: {
            type: 'integer',
            minimum: 1,
            maximum: 1920,
            description: 'record_start: max width, default 1280',
          },
          maxHeight: {
            type: 'integer',
            minimum: 1,
            maximum: 1080,
            description: 'record_start: max height, default 720',
          },
          frameRate: {
            type: 'integer',
            minimum: 1,
            maximum: 60,
            description: 'record_start: max frame rate, default 30',
          },
          audio: {
            type: 'boolean',
            description: 'record_start: record tab audio, default false',
          },
          outputPath: {
            type: 'string',
            description:
              'download / record_stop (optional): save the downloaded file or MP4 chunks to a path on the MCP host',
          },
          observe: {
            type: OBSERVE_INPUT_SCHEMA.type,
            properties: OBSERVE_INPUT_SCHEMA.properties,
            description: `Only for operation="upload". ${OBSERVE_INPUT_SCHEMA.description}`,
          },
          diagnostics: {
            type: DIAGNOSTICS_INPUT_SCHEMA.type,
            properties: DIAGNOSTICS_INPUT_SCHEMA.properties,
            description: `Only for operation="upload". ${DIAGNOSTICS_INPUT_SCHEMA.description}`,
          },
        },
        required: ['operation'],
      },
    },
  ]);
}

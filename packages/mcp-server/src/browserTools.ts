import {
  BROWSER_DEVICE_PRESET_NAMES,
  MCP_BROWSER_MANAGE_OPERATIONS,
  MCP_TAB_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function browserTools() {
  return defineMcpTools([
    {
      name: 'browser_manage',
      description:
        'Manage browser instances, discover Providers, switch the default target, query capabilities, and request domain permissions. ' +
        'operation: list (show connections; pass provider/launchForm to discover attachable targets; queries the local machine when connector is omitted), ' +
        'select (lock the default target with browser; empty string restores auto-selection), ' +
        'capabilities (read-only query of actions, device presets, and installed App details), ' +
        'request_permission (prompt for access to a domain), ' +
        'launch / attach / detach / close / release (start, attach, detach, close, or release browser control; close/detach require browser).',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_BROWSER_MANAGE_OPERATIONS),
            description: 'Browser management operation',
          },
          browser: {
            type: 'string',
            description:
              'Target browserId or unique name; required for select (empty string clears the lock) and close/detach; optional for capabilities/request_permission/release',
          },
          connector: {
            type: 'string',
            minLength: 1,
            description:
              'Remote Connector ID or name for list/launch/attach; cannot be combined with local:true',
          },
          local: {
            type: 'boolean',
            description:
              'Pass true for list/launch/attach to run on this machine; if a remote browser was selected earlier, select an empty string first to clear it',
          },
          provider: {
            type: 'string',
            minLength: 1,
            description:
              'list: query installed Provider help and forms; launch defaults to local; attach accepts cdp or a registered Provider',
          },
          launchForm: {
            type: 'object',
            description:
              'list: query the dynamic launch/attach form; pass { values: {} } on the first query',
            properties: {
              variant: { type: 'string', description: 'Form variant declared by the Provider' },
              values: {
                type: 'object',
                additionalProperties: true,
                description: 'Current form selection',
              },
            },
            required: ['values'],
            additionalProperties: false,
          },
          app: {
            type: 'string',
            description:
              'capabilities (optional): full App ID from the catalog, to query bridge methods and adjustable settings',
          },
          domain: {
            type: 'string',
            description:
              'Required for request_permission: bare domain to authorize (e.g. example.com)',
          },
          deleteProfile: {
            type: 'boolean',
            description: 'close (optional): delete the local persistent Profile',
          },
          name: {
            type: 'string',
            description: 'launch: instance name when using the default local Provider',
          },
          providerOptions: {
            type: 'object',
            additionalProperties: true,
            description: 'launch/attach: structured parameters passed to the selected Provider',
          },
          headless: {
            type: 'boolean',
            description: 'launch: whether the local Provider runs headless, default true',
          },
          userAgentMode: {
            type: 'string',
            enum: ['default', 'desktop'],
            description: 'launch: local UA mode, default or desktop (matches the local Chrome UA)',
          },
          persistent: {
            type: 'boolean',
            description: 'launch: keep the Profile after the local instance closes, default false',
          },
          url: {
            type: 'string',
            description: 'launch: initial URL for the new browser',
          },
          executablePath: {
            type: 'string',
            description: 'launch: custom Chrome executable path',
          },
          copyCookieDomains: {
            oneOf: [
              { type: 'array', items: { type: 'string' } },
              { type: 'string', minLength: 1 },
              {
                type: 'object',
                properties: {
                  presets: { type: 'array', items: { type: 'string', minLength: 1 } },
                  domains: { type: 'array', items: { type: 'string' } },
                },
                additionalProperties: false,
              },
            ],
            description:
              'launch: copy cookies from the controlling browser: a domain array, a scope name from an installed capability, or { presets, domains }',
          },
        },
        required: ['operation'],
      },
    },
    {
      name: 'browser_tab',
      description:
        'Manage browser tabs. operation: open (open or reuse a tab by URL rule; supports first-paint device/App emulation; returns tabId and webmcp), list (list all tabs), close (close the given tabId without ending the session; use session_manage end to wrap up), group (group by tabIds, or ungroup; extension mode only).',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_TAB_OPERATIONS),
            description: 'Tab operation',
          },
          tabId: {
            type: 'number',
            description: 'Required for close: tab ID to close',
          },
          tabIds: {
            type: 'array',
            items: { type: 'number' },
            description: 'Required for group: tab IDs to group or ungroup',
          },
          title: {
            type: 'string',
            description: 'group: group title; omit when ungroup=true',
          },
          ungroup: {
            type: 'boolean',
            description: 'group: when true, ungroup and keep the tabs',
          },
          url: {
            type: 'string',
            description: 'Required for open: URL to open or match for reuse',
          },
          active: {
            type: 'boolean',
            description: 'open: activate the target tab, default false',
          },
          openerTabId: {
            type: 'number',
            description: 'open: source tab ID, used to link the side-panel conversation',
          },
          closeExisting: {
            type: 'boolean',
            description: 'open: close existing Agent-controlled tabs first, default false',
          },
          group: {
            type: 'string',
            description: 'open: add the new tab to the group with this title (extension mode only)',
          },
          reuse: {
            type: 'string',
            enum: ['never', 'prefer', 'require'],
            description:
              'open reuse policy: never always creates a new tab, prefer reuses when possible, require only reuses; default never',
          },
          match: {
            type: 'object',
            description: 'open: URL matching rule when reusing tabs',
            properties: {
              urlPattern: { type: 'string', description: 'Full URL glob; supports *' },
              ignoreSearch: { type: 'boolean', description: 'Ignore URL query, default false' },
              ignoreHash: { type: 'boolean', description: 'Ignore URL hash, default false' },
              onMultiple: {
                type: 'string',
                enum: ['error', 'first'],
                description: 'Multiple matches error by default; first picks the first',
              },
            },
          },
          restoreFocusOnClose: {
            type: 'boolean',
            description:
              'open: restore the previously active tab when a newly created active tab closes, default false',
          },
          emulation: {
            type: 'object',
            description:
              'open: first-paint device emulation params (same as browser_environment device, without enabled/reload)',
            properties: {
              preset: { type: 'string', enum: [...BROWSER_DEVICE_PRESET_NAMES] },
              width: { type: 'number' },
              height: { type: 'number' },
              deviceScaleFactor: { type: 'number' },
              scale: { type: 'number', exclusiveMinimum: 0 },
              mobile: { type: 'boolean' },
              userAgent: { type: 'string' },
              orientation: { type: 'string', enum: ['portrait', 'landscape'] },
              touch: { type: 'boolean' },
              deviceShell: { type: 'boolean' },
              splitScreen: { type: 'boolean' },
            },
          },
          appProfile: {
            type: 'string',
            description:
              'open: app profile ID to emulate, injected at first paint; also pass emulation.deviceShell=true if a system bar is needed',
          },
          os: {
            type: 'string',
            enum: ['ios', 'android'],
            description: 'open: container OS used with appProfile, default ios',
          },
          bridgeConfig: {
            type: 'object',
            description:
              'open: declarative bridge method overrides used with appProfile, e.g. { methods: { api: { behavior|response|noop, silent? } } }',
          },
        },
        required: ['operation'],
      },
    },
    {
      name: 'browser_page_screenshot',
      description:
        'Capture a visual screenshot of a tab (returned as a Base64 image); supports full-page viewport or single-element capture via CSS selector. Suited to visual checks, Canvas, cross-origin iframes, and UI debugging; after ordinary page actions, prefer the built-in observation results.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: 'Target tab ID (from browser_tab open/list)',
          },
          selector: {
            type: 'string',
            description: 'Optional CSS selector; if given, only that element is captured',
          },
          format: {
            type: 'string',
            enum: ['png', 'jpeg'],
            description: 'Image format, default png',
            default: 'png',
          },
          quality: {
            type: 'number',
            description: 'JPEG quality (0-100), default 80',
            default: 80,
          },
          captureMode: {
            type: 'string',
            enum: ['cdp', 'visible'],
            description:
              'Default cdp. With CDP, visible activates the tab as needed; with the extension, visible captures the already-active tab and does not support selector',
          },
        },
        required: ['tabId'],
      },
    },
  ]);
}

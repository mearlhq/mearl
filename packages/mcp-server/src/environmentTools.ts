import {
  BROWSER_DEVICE_PRESET_NAMES,
  MCP_ENVIRONMENT_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function environmentTools() {
  return defineMcpTools([
    {
      name: 'browser_environment',
      description:
        'Configure tab environment and unpartitioned cookies.' +
        'operation: device (enable or clear mobile device emulation; needs tabId + enabled), ' +
        'app_profile (emulate an app container: apply or clear an installed app profile and its JSBridge; needs tabId + enabled; list available IDs with browser_manage capabilities), ' +
        'timezone (override or clear the IANA time zone; needs tabId + timezone, empty string restores default), ' +
        'get_cookie (read one unpartitioned non-HttpOnly cookie; needs name and url and/or tabId), ' +
        'set_cookie (set an unpartitioned session cookie; needs name + value and url and/or tabId).',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_ENVIRONMENT_OPERATIONS),
            description: 'Environment or cookie operation',
          },
          tabId: {
            type: 'number',
            description:
              'Target tab ID (required for device/app_profile/timezone; optional for cookies, required when reload=true)',
          },
          enabled: {
            type: 'boolean',
            description: 'Required for device / app_profile: true to enable, false to clear',
          },
          preset: {
            type: 'string',
            enum: [...BROWSER_DEVICE_PRESET_NAMES],
            description:
              'Built-in device preset providing viewport/DPR/UA; explicit fields override it',
          },
          width: { type: 'number', description: 'device viewport width' },
          height: { type: 'number', description: 'device viewport height' },
          deviceScaleFactor: { type: 'number', description: 'device DPR' },
          scale: {
            type: 'number',
            exclusiveMinimum: 0,
            description: 'device pixel ratio, default 1',
          },
          mobile: { type: 'boolean', description: 'device: enable mobile rendering mode' },
          userAgent: { type: 'string', description: 'device custom UA (required without preset)' },
          orientation: {
            type: 'string',
            enum: ['portrait', 'landscape'],
            description: 'device orientation, default portrait',
          },
          touch: { type: 'boolean', description: 'device: enable touch events' },
          deviceShell: {
            type: 'boolean',
            description:
              'device: use an iframe WebView with a top status bar and bottom action area, default false',
          },
          splitScreen: {
            type: 'boolean',
            description:
              'device: split-screen App container in landscape (needs an app profile + deviceShell=true + landscape)',
          },
          reload: {
            type: 'boolean',
            description: 'Default true for device / app_profile; default false for set_cookie',
          },
          profile: {
            type: 'string',
            description: 'Required for app_profile with enabled=true: installed Profile ID',
          },
          os: {
            type: 'string',
            enum: ['ios', 'android'],
            description: 'app_profile container OS, default ios',
          },
          refreshDefinition: {
            type: 'boolean',
            description:
              'app_profile: adopt the latest Profile immediately, keeping explicit settings',
          },
          lockDefinition: {
            type: 'boolean',
            description:
              'app_profile: pin the current definition; by default it updates on next navigation',
          },
          appVersion: {
            type: 'string',
            description: 'app_profile: override the default app version',
          },
          deviceModel: { type: 'string', description: 'app_profile: Android device model name' },
          bridgeConfig: {
            type: 'object',
            description:
              'app_profile: declarative bridge method overrides, e.g. { methods: { api: { behavior|response|noop, silent? } } }',
          },
          networkControl: {
            type: ['object', 'null'],
            properties: { id: { type: 'string' }, value: { type: 'string' } },
            required: ['id', 'value'],
            additionalProperties: false,
            description:
              'app_profile: optional network control { id, value }; null clears, omit to keep current',
          },
          emulation: {
            type: 'object',
            description:
              'app_profile: linked device emulation params (empty object uses the recommended device; deviceShell defaults to true); omit to leave device state unchanged',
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
          timezone: {
            type: 'string',
            description:
              'Required for timezone: IANA time zone ID (e.g. Asia/Shanghai); empty string restores default',
          },
          name: {
            type: 'string',
            description:
              'Required for get_cookie / set_cookie: cookie name (listing all is unsupported)',
          },
          value: {
            type: 'string',
            description:
              'Required for set_cookie: cookie value (an empty string does not delete the cookie)',
          },
          url: {
            type: 'string',
            description: 'get_cookie / set_cookie: URL to query or target; required without tabId',
          },
          domain: {
            type: 'string',
            description:
              'get_cookie / set_cookie: exact domain (only the target URL host or a parent domain)',
          },
          path: {
            type: 'string',
            description: 'get_cookie / set_cookie: path (set_cookie defaults to /)',
          },
        },
        required: ['operation'],
      },
    },
  ]);
}

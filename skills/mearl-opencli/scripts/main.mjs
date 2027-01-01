import {
  adapterDirectories,
  findAdapter,
  listAdapters,
  loadAdapterModule,
  updateAdapters,
} from './catalog.mjs';
import { executeOpenCliAdapter, resolveAdapterArguments } from './ipage.mjs';
import { SUPPORTED_STRATEGIES } from './shim.mjs';

export const name = 'opencli';
export const description = '通过 Mearl 运行 OpenCLI 格式的网页/接口站点适配器';

const help = {
  usage: 'mearl opencli site <site/command> [args...] [--tab <tabId>]',
  commands: [
    'site list',
    'site search <query>',
    'site info <site/command>',
    'site update',
    'site <site/command> [args...]',
    'site run <site/command> [args...]',
    'probe <url>',
  ],
  supportedStrategies: [...SUPPORTED_STRATEGIES],
  directories: adapterDirectories().sources,
};

function describeAdapter(adapter) {
  return {
    id: adapter.id,
    site: adapter.site,
    command: adapter.command ?? adapter.name,
    description: adapter.description,
    domain: adapter.domain,
    strategy: adapter.strategy,
    supported: SUPPORTED_STRATEGIES.has(adapter.strategy),
    source: adapter.source,
    file: adapter.file,
    ...(Array.isArray(adapter.args) ? { args: adapter.args } : {}),
    ...(Array.isArray(adapter.columns) && adapter.columns.length ? { columns: adapter.columns } : {}),
  };
}

function parseTabId(raw) {
  if (raw === undefined) return undefined;
  if (typeof raw === 'boolean' || raw === null) {
    throw new Error('tab 必须是有效的 Mearl tabId');
  }
  if (typeof raw === 'string' && raw.trim() === '') {
    throw new Error('tab 必须是有效的 Mearl tabId');
  }
  const tabId = Number(raw);
  if (!Number.isSafeInteger(tabId) || tabId < 0) {
    throw new Error('tab 必须是有效的 Mearl tabId');
  }
  return tabId;
}

export default function register(app) {
  app.command(
    'site [tokens...]',
    async (input, context) => {
      const { tokens = [], tab, args = {}, ...named } = input;
      if (!Array.isArray(tokens) || tokens.some(value => typeof value !== 'string')) {
        throw new Error('tokens 必须是字符串数组');
      }
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        throw new Error('args 必须是参数对象');
      }
      // Defense-in-depth for controlled entry points (MCP/toolbox); only local CLI accepts arbitrary file paths.
      const allowLocalPath = context.identity.source === 'cli';
      const [operation, ...rest] = tokens;
      if (!operation) return help;

      if (operation === 'update') {
        if (rest.length || tab !== undefined || Object.keys(args).length || Object.keys(named).length) {
          throw new Error('site update 不接受业务选项或位置参数');
        }
        return updateAdapters(context.progress);
      }

      if (operation === 'list' || operation === 'search' || operation === 'info') {
        if (tab !== undefined || Object.keys(args).length || Object.keys(named).length) {
          throw new Error(`site ${operation} 不接受适配器参数`);
        }
        if (operation === 'list') {
          if (rest.length) throw new Error('site list 不接受位置参数；请用 site search <query>');
          return listAdapters().map(describeAdapter);
        }
        if (rest.length !== 1) {
          throw new Error(
            `用法: mearl opencli site ${operation} <${operation === 'search' ? 'query' : 'site/command'}>`,
          );
        }
        if (operation === 'search') {
          const query = rest[0].toLowerCase();
          return listAdapters()
            .filter(adapter =>
              `${adapter.id} ${adapter.description} ${adapter.domain}`.toLowerCase().includes(query),
            )
            .map(describeAdapter);
        }
        const found = findAdapter(rest[0], { allowLocalPath });
        if (!found) throw new Error(`未找到适配器: ${rest[0]}`);
        const loaded = await loadAdapterModule(found);
        return describeAdapter(loaded);
      }

      const [adapterName, ...positional] = operation === 'run' ? rest : tokens;
      const found = findAdapter(adapterName, { allowLocalPath });
      if (!found) {
        throw new Error(
          `未找到适配器: ${adapterName ?? ''}；用 site list 查看，或用 site update 下载社区适配器`,
        );
      }
      for (const key of Object.keys(named)) {
        if (Object.hasOwn(args, key)) throw new Error(`参数不能重复传入: ${key}`);
      }
      const tabId = parseTabId(tab);
      const loaded = await loadAdapterModule(found);
      const kwargs = resolveAdapterArguments(loaded, positional, { ...args, ...named });
      return executeOpenCliAdapter(loaded, kwargs, context, { tabId });
    },
    {
      description: '兼容 OpenCLI 网页/接口适配器：list / search / info / update / run；支持 tab 与适配器参数',
      examples: [
        'site list',
        'site search hackernews',
        'site info hackernews/top',
        'site hackernews/top --limit 5',
        'site update',
        `--payload '{"command":"site","input":{"tokens":["hackernews/top"],"args":{"limit":5}}}'`,
      ],
    },
  );

  app.command(
    'probe <url>',
    async ({ url }, context) => {
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        throw new Error(`无效的 URL: ${url}`);
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('probe 仅支持只读 http(s) GET 接口探测');
      }
      const probeResult = { url, recommendedStrategy: 'UI_OR_INTERCEPT', checks: {} };
      try {
        const timeoutSignal = AbortSignal.timeout(15000);
        const signal = context.signal
          ? AbortSignal.any([context.signal, timeoutSignal])
          : timeoutSignal;
        const res = await fetch(url, { method: 'GET', redirect: 'manual', signal });
        const contentType = res.headers.get('content-type') ?? '';
        let isJson = false;
        if (res.ok) {
          const text = await res.text();
          isJson = contentType.includes('json') || /^\s*[[{]/.test(text);
        }
        probeResult.checks.public = { ok: res.ok && isJson, status: res.status, contentType };
        if (res.ok && isJson) {
          probeResult.recommendedStrategy = 'PUBLIC';
          return probeResult;
        }
      } catch (error) {
        probeResult.checks.public = { ok: false, error: error instanceof Error ? error.message : String(error) };
      }

      try {
        const res = await context.request(url, {
          method: 'GET',
          responseType: 'text',
          throwOnError: false,
        });
        const body = typeof res.body === 'string' ? res.body : JSON.stringify(res.body ?? '');
        const trimmed = body.trimStart().slice(0, 64).toLowerCase();
        const isHtml = trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
        const isJson = !isHtml && /^\s*[[{]/.test(body);
        probeResult.checks.cookie = { ok: res.status >= 200 && res.status < 300 && isJson, status: res.status, isHtml };
        if (probeResult.checks.cookie.ok) {
          probeResult.recommendedStrategy = 'COOKIE';
        }
      } catch (error) {
        probeResult.checks.cookie = { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      return probeResult;
    },
    {
      description: '开发期只读 GET 鉴权层级探测（PUBLIC -> COOKIE），辅助确认站点适配策略',
      examples: ['probe https://api.example.com/v1/items'],
    },
  );
}

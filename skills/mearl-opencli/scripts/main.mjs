import { existsSync } from 'node:fs';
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
export const defaultCommand = 'site';

export const toolbox = {
  version: 1,
  title: 'OpenCLI 适配器',
  description: '浏览、安装和试用 OpenCLI 站点适配器',
  icon: 'terminal',
  locales: {
    en: {
      title: 'OpenCLI adapters',
      description: 'Browse, install and try OpenCLI site adapters',
    },
  },
  page: {
    type: 'sandbox',
    runtime: 'preact',
    entry: 'assets/toolbox/index.html',
    commands: ['site', 'catalog', 'execute', 'keepalive'],
  },
};

const help = {
  usage: 'mearl opencli <site> <command> [args...] [--tab <tabId>]',
  commands: [
    'list',
    'search <query>',
    'info <site> <command>',
    'update',
    '<site> <command> [args...]',
    'site <site/command> [args...]',
    'probe <url>',
    'keepalive <list|add|ping|pause|resume|remove>',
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

function missingAdapterError(target) {
  const installed = existsSync(adapterDirectories().communityRepo);
  return new Error(
    installed
      ? `未找到适配器: ${target}；请用 mearl opencli search <关键词> 查找，或运行 mearl opencli update 更新`
      : `未找到适配器: ${target}（尚未下载 OpenCLI 社区适配器库，请先运行 mearl opencli update）`,
  );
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
  app.toolboxCommand(
    'catalog',
    () => ({
      installed: existsSync(adapterDirectories().communityRepo),
      adapters: listAdapters().map(describeAdapter),
    }),
    '读取工具箱 OpenCLI 适配器列表与社区库安装状态',
  );

  const runSite = async (input, context) => {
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
        if (operation === 'search') {
          if (rest.length !== 1) throw new Error('用法: mearl opencli search <query>');
          const query = rest[0].toLowerCase();
          return listAdapters()
            .filter(adapter =>
              `${adapter.id} ${adapter.description} ${adapter.domain}`.toLowerCase().includes(query),
            )
            .map(describeAdapter);
        }
        if (rest.length !== 1 && rest.length !== 2) {
          throw new Error('用法: mearl opencli info <site> <command> 或 mearl opencli info <site/command>');
        }
        const infoTarget = rest.length === 2 ? `${rest[0]}/${rest[1]}` : rest[0];
        const found =
          findAdapter(infoTarget, { allowLocalPath }) ??
          (rest.length === 2 ? findAdapter(rest[0], { allowLocalPath }) : undefined);
        if (!found) throw missingAdapterError(infoTarget);
        const loaded = await loadAdapterModule(found);
        return describeAdapter(loaded);
      }

      let [adapterName, ...positional] = operation === 'run' ? rest : tokens;
      let found = findAdapter(adapterName, { allowLocalPath });
      if (!found && positional.length > 0 && !adapterName?.includes('/')) {
        const combined = findAdapter(`${adapterName}/${positional[0]}`, { allowLocalPath });
        if (combined) {
          found = combined;
          adapterName = `${adapterName}/${positional[0]}`;
          positional = positional.slice(1);
        }
      }
      if (!found) {
        const displayTarget =
          adapterName && positional.length > 0 && !adapterName.includes('/')
            ? `${adapterName}/${positional[0]}`
            : (adapterName ?? '');
        throw missingAdapterError(displayTarget);
      }
      for (const key of Object.keys(named)) {
        if (Object.hasOwn(args, key)) throw new Error(`参数不能重复传入: ${key}`);
      }
      const tabId = parseTabId(tab);
      const loaded = await loadAdapterModule(found);
      const kwargs = resolveAdapterArguments(loaded, positional, { ...args, ...named });
      return executeOpenCliAdapter(loaded, kwargs, context, { tabId });
  };

  app.toolboxCommand('execute', (input, context) => runSite(input, context), '在工具箱当前浏览器中执行适配器');

  app.command(
    'site [tokens...]',
    (input, context) => runSite(input, context),
    {
      description: '兼容 OpenCLI 网页/接口适配器：list / search / info / update / <site> <command>（可省略 site）',
      examples: [
        'list',
        'search hackernews',
        'info hackernews top',
        'hackernews top --limit 5',
        'site hackernews/top --limit 5',
        'update',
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

  const KEEPALIVE_TAG = 'keepalive';

  const invokeSchedules = (context, operation, payload = {}) => {
    if (typeof context.schedules !== 'function') {
      throw new Error('当前 Mearl 宿主版本暂不支持后台定时保活，请更新并重启 Mearl 扩展与 Native Host 后重试');
    }
    return context.schedules(operation, payload);
  };

  const toKeepaliveRule = job => ({
    id: job.id,
    name: job.name,
    url: job.http?.url ?? '',
    origin: job.http?.origin ?? '',
    intervalMinutes: job.intervalMinutes,
    enabled: job.enabled,
    status: job.state?.status ?? 'idle',
    ...(job.state?.pausedReason ? { pausedReason: job.state.pausedReason } : {}),
    ...(job.state?.lastRunAt !== undefined ? { lastCheckedAt: job.state.lastRunAt } : {}),
    ...(job.state?.nextRunAt !== undefined ? { nextRunAt: job.state.nextRunAt } : {}),
    ...(job.state?.lastHttpStatus !== undefined ? { lastHttpStatus: job.state.lastHttpStatus } : {}),
    ...(job.state?.lastError ? { lastError: job.state.lastError } : {}),
    consecutiveErrors: job.state?.consecutiveErrors ?? 0,
    createdAt: job.createdAt,
  });

  const formatKeepaliveResponse = (operation, res) => {
    const jobs = Array.isArray(res?.jobs) ? res.jobs : [];
    const rules = jobs.map(toKeepaliveRule);
    return {
      operation,
      rules,
      ...(res?.job ? { rule: toKeepaliveRule(res.job) } : {}),
      ...(res?.removed !== undefined ? { removed: res.removed > 0 } : {}),
      ...(Array.isArray(res?.ran) ? { pinged: res.ran.map(toKeepaliveRule) } : {}),
    };
  };

  const resolveKeepaliveRuleId = async (target, context) => {
    if (!target || typeof target !== 'string') {
      throw new Error('请指定保活规则 ID、名称或 URL');
    }
    const { jobs = [] } = await invokeSchedules(context, 'list', { tag: KEEPALIVE_TAG });
    const rules = jobs.map(toKeepaliveRule);
    const match =
      rules.find(rule => rule.id === target) ??
      rules.find(rule => rule.url === target) ??
      rules.find(rule => rule.name === target) ??
      rules.find(rule => {
        try {
          return new URL(rule.url).hostname === target;
        } catch {
          return false;
        }
      });
    if (!match) throw new Error(`未找到保活规则: ${target}`);
    return match.id;
  };

  app.command(
    'keepalive [tokens...]',
    async (input, context) => {
      const {
        tokens = [],
        operation: explicitOp,
        id: explicitId,
        url: explicitUrl,
        name: explicitName,
        interval,
        intervalMinutes: explicitIntervalMinutes,
        enabled: explicitEnabled,
        paused,
        domain: explicitDomain,
      } = input ?? {};

      const op = explicitOp ?? tokens[0] ?? 'list';
      const rest = explicitOp ? tokens : tokens.slice(1);
      const intervalMinutes =
        explicitIntervalMinutes !== undefined
          ? Number(explicitIntervalMinutes)
          : interval !== undefined
            ? Number(interval)
            : undefined;

      if (op === 'list') {
        const res = await invokeSchedules(context, 'list', { tag: KEEPALIVE_TAG });
        return formatKeepaliveResponse('list', res);
      }

      if (op === 'add') {
        const url = explicitUrl ?? rest[0];
        if (!url) throw new Error('用法: mearl opencli keepalive add <url> [--interval 30] [--name <name>]');
        const normalizedUrl = new URL(url).toString();
        const enabled = explicitEnabled !== undefined ? Boolean(explicitEnabled) : !paused;
        const added = await invokeSchedules(context, 'upsert', {
          key: normalizedUrl,
          tag: KEEPALIVE_TAG,
          kind: 'http',
          ...(explicitName ? { name: String(explicitName) } : {}),
          ...(intervalMinutes !== undefined ? { intervalMinutes } : {}),
          enabled,
          http: {
            url: normalizedUrl,
            method: 'GET',
            credentials: 'include',
            pauseOnAuthError: true,
          },
        });
        if (enabled && added?.job?.id) {
          const ran = await invokeSchedules(context, 'run', { tag: KEEPALIVE_TAG, id: added.job.id });
          return formatKeepaliveResponse('ping', ran);
        }
        return formatKeepaliveResponse('add', added);
      }

      if (op === 'ping') {
        const target = explicitId ?? rest[0];
        if (!target) {
          const ran = await invokeSchedules(context, 'run', { tag: KEEPALIVE_TAG });
          return formatKeepaliveResponse('ping', ran);
        }
        const id = explicitId ?? (await resolveKeepaliveRuleId(target, context));
        const ran = await invokeSchedules(context, 'run', { tag: KEEPALIVE_TAG, id });
        return formatKeepaliveResponse('ping', ran);
      }

      if (op === 'pause' || op === 'resume') {
        const target = explicitId ?? rest[0];
        const id = explicitId ?? (await resolveKeepaliveRuleId(target, context));
        const updated = await invokeSchedules(context, 'update', {
          id,
          enabled: op === 'resume',
        });
        return formatKeepaliveResponse('update', updated);
      }

      if (op === 'update') {
        const target = explicitId ?? rest[0];
        const id = explicitId ?? (await resolveKeepaliveRuleId(target, context));
        const updated = await invokeSchedules(context, 'update', {
          id,
          ...(explicitUrl !== undefined ? { http: { url: String(explicitUrl) } } : {}),
          ...(explicitName !== undefined ? { name: String(explicitName) } : {}),
          ...(intervalMinutes !== undefined ? { intervalMinutes } : {}),
          ...(explicitEnabled !== undefined ? { enabled: Boolean(explicitEnabled) } : {}),
        });
        return formatKeepaliveResponse('update', updated);
      }

      if (op === 'remove' || op === 'delete' || op === 'rm') {
        const target = explicitId ?? rest[0];
        const id = explicitId ?? (await resolveKeepaliveRuleId(target, context));
        const removed = await invokeSchedules(context, 'remove', { id });
        return formatKeepaliveResponse('remove', removed);
      }

      if (op === 'authorize') {
        const raw = explicitDomain ?? explicitUrl ?? rest[0];
        if (!raw) throw new Error('用法: mearl opencli keepalive authorize <domain-or-url>');
        let domain = String(raw).trim();
        if (domain.includes('://')) {
          domain = new URL(domain).hostname;
        }
        const permission = await context.invoke('request_permission', { domain });
        if (permission?.granted) {
          const ran = await invokeSchedules(context, 'run', { tag: KEEPALIVE_TAG });
          return { permission, ...formatKeepaliveResponse('ping', ran) };
        }
        return { permission };
      }

      if (op === 'open') {
        const targetUrl = explicitUrl ?? rest[0];
        if (!targetUrl) throw new Error('用法: mearl opencli keepalive open <url>');
        const parsed = new URL(targetUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('仅支持打开 http(s) 链接');
        }
        return context.invoke('tab_open', { url: parsed.toString(), active: true });
      }

      throw new Error(
        `不支持的 keepalive 子命令: ${op}（支持 list / add / ping / pause / resume / update / remove / authorize / open）`,
      );
    },
    {
      description: '管理浏览器后台站点登录态保活规则（list / add / ping / pause / resume / remove）',
      args: {
        interval: { type: 'number', description: '保活检测间隔（分钟，5–1440，默认 30）' },
        intervalMinutes: { type: 'number', description: '保活检测间隔（分钟，同 --interval）' },
        name: { type: 'string', description: '保活规则显示名称' },
        url: { type: 'string', description: '保活目标 URL' },
        domain: { type: 'string', description: '待授权域名' },
        id: { type: 'string', description: '保活规则 ID' },
        operation: { type: 'string', description: '结构化子操作（list/add/ping/pause/resume/update/remove/authorize/open）' },
        enabled: { type: 'boolean', description: '是否启用后台定时保活' },
        paused: { type: 'boolean', description: '添加时保持暂停状态' },
      },
      examples: [
        'keepalive list',
        'keepalive add https://example.com/api/me --interval 30 --name Example',
        'keepalive ping',
        'keepalive pause Example',
        'keepalive resume Example',
        'keepalive remove Example',
      ],
    },
  );
}

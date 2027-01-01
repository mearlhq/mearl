(async () => {
  const bridge = window.mearl;
  const context = await bridge.ready();
  const { html, render, useState, useEffect, useMemo, useRef, h } = bridge.ui;

  const MAX_RAW_CHARS = 120000;
  const MAX_TREE_DEPTH = 12;
  const MAX_TREE_STRING = 480;
  const TREE_PAGE_SIZE = 50;
  const NARROW_BREAKPOINT = 560;

  const messages = {
    zh: {
      search: '搜索站点或适配器…',
      clear: '清空搜索',
      selectDefault: '默认',
      install: '安装社区库',
      update: '更新社区库',
      empty: '尚无 OpenCLI 适配器，安装社区库后即可按站点浏览和执行（1,200+ 命令）。',
      none: '没有匹配的适配器',
      chooseTitle: '选择左侧站点适配器开始试用',
      chooseHint: 'PUBLIC 适配器无需浏览器直跑，登录态站点自动复用当前浏览器并按域授权。',
      community: '社区',
      local: '本地',
      back: '返回列表',
      noArgs: '无需额外参数，直接点击「执行」即可。',
      execute: '执行',
      running: '执行中…',
      runShortcut: '执行（Ctrl/⌘ + Enter）',
      reset: '重置参数',
      copy: '复制命令',
      copyResult: '复制 JSON',
      copied: '命令已复制',
      copiedResult: '结果已复制',
      result: '执行结果',
      resultIdle: '尚未执行',
      resultSuccess: '成功',
      resultCollapse: '收起结果',
      resultExpand: '展开结果',
      resultEmptyTitle: '填写参数并点击「执行」',
      resultEmptyHint: '执行结果会直接展示在这里，支持树形浏览与原始 JSON 复制。',
      viewTree: '树形',
      viewRaw: '原文',
      truncated: n => `…（预览已省略 ${n} 个字符，点击复制按钮可获取完整内容）`,
      treeItems: n => `${n} 项`,
      treeKeys: n => `${n} 个字段`,
      treeShowMore: n => `展开更多（剩余 ${n}）`,
      busy: '加载中…',
      loaded: 'OpenCLI 社区库已就绪',
      failed: '操作失败',
      note: 'OpenCLI 适配器在本机 Node.js 进程执行，登录态站点复用当前浏览器并按域授权',
      scope: '从官方 jackwener/opencli 仓库安装和更新社区目录',
      unsupported: '该适配器属于 LOCAL/桌面策略，暂不支持在此执行',
      adaptersCount: n => `${n} 个适配器`,
      tabAdapters: '适配器',
      tabKeepalive: '登录保活',
      keepaliveTitle: '站点登录态保活',
      keepaliveHint: '在浏览器后台按设定间隔携带 Cookie 轻量保活；401/403 或跳登录页时自动暂停。',
      keepaliveUrl: '保活 URL（如 https://example.com/api/me）',
      keepaliveName: '名称（可选）',
      keepaliveAdd: '添加',
      keepalivePingAll: '全部检测',
      keepaliveEmptyTitle: '尚未配置站点保活规则',
      keepaliveEmptyHint: '添加常用登录态站点接口，或在左侧任意登录态适配器详情页一键加入保活。',
      keepaliveInterval: m => `每 ${m} 分钟`,
      keepaliveStatusOk: '正常',
      keepaliveStatusIdle: '待检测',
      keepaliveStatusPaused: '已暂停',
      keepaliveStatusExpired: '登录已过期',
      keepaliveStatusPermission: '缺少域名权限',
      keepaliveStatusError: '检测异常',
      keepalivePing: '立即检测',
      keepalivePause: '暂停',
      keepaliveResume: '恢复',
      keepaliveRemove: '删除',
      keepaliveAuthorize: '授权域名',
      keepaliveLogin: '去登录',
      keepaliveAddFromAdapter: '加入登录保活',
      keepaliveActiveFromAdapter: '查看登录保活',
      keepaliveAdded: '保活规则已添加',
      keepaliveRemoved: '保活规则已删除',
      keepalivePinged: '保活检测完成',
      keepaliveUpdated: '保活状态已更新',
      keepaliveJustNow: '刚刚',
      keepaliveMinutesAgo: m => `${m} 分钟前`,
      keepaliveHoursAgo: h => `${h} 小时前`,
      keepaliveDaysAgo: d => `${d} 天前`,
    },
    en: {
      search: 'Filter sites or adapters…',
      clear: 'Clear search',
      selectDefault: 'Default',
      install: 'Install community library',
      update: 'Update library',
      empty: 'No OpenCLI adapters yet. Install the community catalog to browse and run 1,200+ commands.',
      none: 'No matching adapters',
      chooseTitle: 'Pick a site adapter to get started',
      chooseHint: 'PUBLIC adapters run directly; signed-in sites reuse your Mearl browser with per-domain permission checks.',
      community: 'Community',
      local: 'Local',
      back: 'Back to list',
      noArgs: 'No extra arguments required. Click Execute to run.',
      execute: 'Execute',
      running: 'Running…',
      runShortcut: 'Execute (Ctrl/⌘ + Enter)',
      reset: 'Reset arguments',
      copy: 'Copy command',
      copyResult: 'Copy JSON',
      copied: 'Command copied',
      copiedResult: 'Result copied',
      result: 'Output',
      resultIdle: 'Not run yet',
      resultSuccess: 'Success',
      resultCollapse: 'Collapse result',
      resultExpand: 'Expand result',
      resultEmptyTitle: 'Fill in arguments and click Execute',
      resultEmptyHint: 'Results appear here with an interactive JSON tree and raw view.',
      viewTree: 'Tree',
      viewRaw: 'Raw',
      truncated: n => `… (${n} chars omitted in preview; Copy copies full output)`,
      treeItems: n => `${n} items`,
      treeKeys: n => `${n} keys`,
      treeShowMore: n => `Show more (${n} remaining)`,
      busy: 'Loading…',
      loaded: 'OpenCLI community catalog is ready',
      failed: 'Operation failed',
      note: 'OpenCLI adapters execute in the local Node.js process; signed-in sites reuse your browser with domain permissions',
      scope: 'Installs and updates from official jackwener/opencli repository',
      unsupported: 'This adapter uses an unsupported local/desktop strategy',
      adaptersCount: n => `${n} adapters`,
      tabAdapters: 'Adapters',
      tabKeepalive: 'Keep-Alive',
      keepaliveTitle: 'Site Session Keep-Alive',
      keepaliveHint: 'Periodically pings configured URLs in the extension background with cookies; auto-pauses on 401/403 or login redirects.',
      keepaliveUrl: 'Keep-alive URL (e.g. https://example.com/api/me)',
      keepaliveName: 'Name (optional)',
      keepaliveAdd: 'Add',
      keepalivePingAll: 'Ping all',
      keepaliveEmptyTitle: 'No keep-alive rules yet',
      keepaliveEmptyHint: 'Add a signed-in endpoint above, or click the keep-alive button on any signed-in site adapter.',
      keepaliveInterval: m => `Every ${m}m`,
      keepaliveStatusOk: 'Active',
      keepaliveStatusIdle: 'Pending',
      keepaliveStatusPaused: 'Paused',
      keepaliveStatusExpired: 'Session expired',
      keepaliveStatusPermission: 'Permission needed',
      keepaliveStatusError: 'Error',
      keepalivePing: 'Ping now',
      keepalivePause: 'Pause',
      keepaliveResume: 'Resume',
      keepaliveRemove: 'Remove',
      keepaliveAuthorize: 'Authorize',
      keepaliveLogin: 'Sign in',
      keepaliveAddFromAdapter: 'Add to keep-alive',
      keepaliveActiveFromAdapter: 'View keep-alive',
      keepaliveAdded: 'Keep-alive rule added',
      keepaliveRemoved: 'Keep-alive rule removed',
      keepalivePinged: 'Keep-alive check complete',
      keepaliveUpdated: 'Keep-alive rule updated',
      keepaliveJustNow: 'just now',
      keepaliveMinutesAgo: m => `${m}m ago`,
      keepaliveHoursAgo: h => `${h}h ago`,
      keepaliveDaysAgo: d => `${d}d ago`,
    },
  };

  function Icon({ name, className = 'icon' }) {
    const nodes = window.opencliIcons?.[name];
    if (!nodes) return null;
    return h(
      'svg',
      {
        class: className,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.9,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
      },
      nodes.map(([tag, attrs]) => h(tag, attrs)),
    );
  }

  function JsonNode({ name, value, depth = 0, dict }) {
    const isArray = Array.isArray(value);
    const isObj = value !== null && typeof value === 'object';
    const size = isObj ? (isArray ? value.length : Object.keys(value).length) : 0;
    const [open, setOpen] = useState(depth === 0 || (depth === 1 && size <= 20));
    const [limit, setLimit] = useState(TREE_PAGE_SIZE);

    if (!isObj) {
      let cls = 'jt-null';
      let display = 'null';
      if (typeof value === 'string') {
        cls = 'jt-string';
        const preview = value.length > MAX_TREE_STRING ? `${value.slice(0, MAX_TREE_STRING)}…` : value;
        display = JSON.stringify(preview);
      } else if (typeof value === 'number') {
        cls = 'jt-number';
        display = String(value);
      } else if (typeof value === 'boolean') {
        cls = 'jt-boolean';
        display = String(value);
      } else if (value === undefined) {
        display = 'undefined';
      }
      return html`<div class="jt-node">
        <span class="jt-row">
          ${name !== undefined && html`<span class="jt-key">${name}</span><span class="jt-colon">:</span>`}
          <span class=${cls}>${display}</span>
        </span>
      </div>`;
    }

    const openBrace = isArray ? '[' : '{';
    const closeBrace = isArray ? ']' : '}';

    if (size === 0 || depth >= MAX_TREE_DEPTH) {
      return html`<div class="jt-node">
        <span class="jt-row">
          ${name !== undefined && html`<span class="jt-key">${name}</span><span class="jt-colon">:</span>`}
          <span class="jt-brace">${openBrace}</span>
          ${size > 0 && html`<span class="jt-summary">${isArray ? dict.treeItems(size) : dict.treeKeys(size)}</span>`}
          <span class="jt-brace">${closeBrace}</span>
        </span>
      </div>`;
    }

    const visibleEntries = open
      ? isArray
        ? value.slice(0, limit).map((item, idx) => [String(idx), item])
        : Object.entries(value).slice(0, limit)
      : [];
    const remaining = size - visibleEntries.length;

    return html`<div class="jt-node">
      <button type="button" class="jt-row" aria-expanded=${open} onClick=${() => setOpen(v => !v)}>
        <span class=${`jt-caret ${open ? 'open' : ''}`}><${Icon} name="chevronRight" className="icon-sm" /></span>
        ${name !== undefined && html`<span class="jt-key">${name}</span><span class="jt-colon">:</span>`}
        <span class="jt-brace">${openBrace}</span>
        ${!open && html`<span class="jt-summary">${isArray ? dict.treeItems(size) : dict.treeKeys(size)}</span><span class="jt-brace">${closeBrace}</span>`}
      </button>
      ${open && html`<div class="jt-children">
        ${visibleEntries.map(([k, v]) => html`<${JsonNode} key=${k} name=${k} value=${v} depth=${depth + 1} dict=${dict} />`)}
        ${remaining > 0 && html`<button type="button" class="jt-more" onClick=${() => setLimit(current => current + TREE_PAGE_SIZE)}>
          ${dict.treeShowMore(remaining)}
        </button>`}
        <span class="jt-brace">${closeBrace}</span>
      </div>`}
    </div>`;
  }

  function App() {
    const [locale, setLocale] = useState(context.locale);
    const [keepaliveModalOpen, setKeepaliveModalOpen] = useState(false);
    const [catalog, setCatalog] = useState({ adapters: [], installed: false });
    const [initialized, setInitialized] = useState(false);
    const [showLoading, setShowLoading] = useState(false);
    const [query, setQuery] = useState('');
    const [selectedId, setSelectedId] = useState(null);
    const [draftsById, setDraftsById] = useState({});
    const [resultsById, setResultsById] = useState({});
    const [resultExpanded, setResultExpanded] = useState(false);
    const [resultView, setResultView] = useState('tree');
    const [commandExpanded, setCommandExpanded] = useState(false);
    const [expandedGroups, setExpandedGroups] = useState({});
    const [copiedKind, setCopiedKind] = useState('');
    const [busy, setBusy] = useState('');
    const [keepaliveRules, setKeepaliveRules] = useState([]);
    const [keepaliveLoaded, setKeepaliveLoaded] = useState(false);
    const [keepaliveUrl, setKeepaliveUrl] = useState('');
    const [keepaliveName, setKeepaliveName] = useState('');
    const [keepaliveInterval, setKeepaliveInterval] = useState('30');

    const locked = useRef(false);
    const mounted = useRef(true);
    const copiedTimer = useRef(null);
    const resultsRef = useRef(resultsById);
    resultsRef.current = resultsById;

    const isZh = String(locale).startsWith('zh');
    const dict = messages[isZh ? 'zh' : 'en'];
    const t = key => dict[key];

    const toast = (message, type = 'success') => bridge.invoke('host.toast', { message, type });

    const clearCopied = () => {
      if (copiedTimer.current !== null) {
        clearTimeout(copiedTimer.current);
        copiedTimer.current = null;
      }
      setCopiedKind('');
    };

    const flashCopied = kind => {
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
      setCopiedKind(kind);
      copiedTimer.current = setTimeout(() => {
        if (mounted.current) setCopiedKind('');
        copiedTimer.current = null;
      }, 1800);
    };

    const act = async (action, work) => {
      if (locked.current) return;
      locked.current = true;
      setBusy(action);
      try {
        await work();
      } catch (error) {
        if (!error.handledByHost) await toast(error.message || t('failed'), 'error');
      } finally {
        locked.current = false;
        if (mounted.current) setBusy('');
      }
    };

    const loadCatalog = async () => {
      const next = await bridge.invoke('catalog', {});
      if (!mounted.current) return;
      setCatalog(next);
      setSelectedId(current => {
        if (current && next.adapters.some(item => item.id === current)) return current;
        const preferred = next.adapters.find(item => item.id === 'hackernews/top') ?? next.adapters[0];
        const fallback =
          preferred && window.innerWidth > NARROW_BREAKPOINT ? preferred.id : null;
        if (fallback !== current) {
          setCommandExpanded(false);
          clearCopied();
          setResultExpanded(Boolean(fallback && resultsRef.current[fallback]));
        }
        return fallback;
      });
    };

    const loadKeepaliveRules = async () => {
      try {
        const res = await bridge.invoke('keepalive', { operation: 'list' });
        if (!mounted.current) return;
        setKeepaliveRules(Array.isArray(res?.rules) ? res.rules : []);
      } catch {
        // Ignore initial load error if the connected backend does not support background schedules.
      } finally {
        if (mounted.current) setKeepaliveLoaded(true);
      }
    };

    useEffect(() => {
      if (initialized) {
        setShowLoading(false);
        return;
      }
      const timer = setTimeout(() => {
        if (mounted.current) setShowLoading(true);
      }, 300);
      return () => clearTimeout(timer);
    }, [initialized]);

    useEffect(() => {
      if (!keepaliveModalOpen) return;
      const onKeyDown = event => {
        if (event.key === 'Escape') setKeepaliveModalOpen(false);
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [keepaliveModalOpen]);

    useEffect(() => {
      mounted.current = true;
      act('load', loadCatalog).finally(() => {
        if (mounted.current) setInitialized(true);
      });
      void loadKeepaliveRules();
      const off = bridge.onContextChange(next => setLocale(next.locale));
      return () => {
        mounted.current = false;
        if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
        off();
      };
    }, []);

    const selected = useMemo(
      () => catalog.adapters.find(item => item.id === selectedId) ?? null,
      [catalog.adapters, selectedId],
    );

    const values = useMemo(
      () => (selected ? draftsById[selected.id] ?? {} : {}),
      [selected, draftsById],
    );

    const execution = selected ? resultsById[selected.id] ?? null : null;

    const groups = useMemo(() => {
      const q = query.trim().toLowerCase();
      const map = new Map();
      for (const adapter of catalog.adapters) {
        if (q && !`${adapter.id} ${adapter.description} ${adapter.domain} ${adapter.strategy}`.toLowerCase().includes(q)) {
          continue;
        }
        const group = adapter.site || (adapter.id.includes('/') ? adapter.id.split('/')[0] : adapter.domain || adapter.id);
        if (!map.has(group)) map.set(group, []);
        map.get(group).push(adapter);
      }
      return [...map].sort((a, b) => a[0].localeCompare(b[0]));
    }, [catalog.adapters, query]);

    const defaultCollapseGroups = groups.length > 8;
    const isGroupOpen = (group, adapters) => {
      if (query.trim()) return true;
      if (Object.hasOwn(expandedGroups, group)) return expandedGroups[group];
      if (!defaultCollapseGroups) return true;
      return Boolean(selected && adapters.some(item => item.id === selected.id));
    };
    const toggleGroup = (group, currentlyOpen) => {
      setExpandedGroups(prev => ({ ...prev, [group]: !currentlyOpen }));
    };

    const command = useMemo(
      () => (selected ? window.opencliCommand(selected, values) : null),
      [selected, values],
    );

    const argDefs = Array.isArray(selected?.args) ? selected.args : [];
    const hasFilledArgs = argDefs.some(def => Boolean(values[def.name]));
    const invalid =
      Boolean(selected) &&
      (!selected.supported ||
        argDefs.some(def => def.required && !values[def.name] && def.default === undefined));

    const choose = adapter => {
      setSelectedId(adapter.id);
      setCommandExpanded(false);
      clearCopied();
      setResultExpanded(Boolean(resultsById[adapter.id]));
    };

    const setFieldValue = (key, value) => {
      if (!selected) return;
      setDraftsById(previous => ({
        ...previous,
        [selected.id]: { ...(previous[selected.id] ?? {}), [key]: value },
      }));
    };

    const resetDraft = () => {
      if (!selected) return;
      setDraftsById(previous => {
        const next = { ...previous };
        delete next[selected.id];
        return next;
      });
    };

    const copyText = async (text, kind, toastMsg) => {
      try {
        await bridge.invoke('host.clipboard.writeText', { text });
        if (!mounted.current) return;
        flashCopied(kind);
        await toast(toastMsg);
      } catch (error) {
        if (!error.handledByHost) await toast(error.message || t('failed'), 'error');
      }
    };

    const execute = () => {
      if (!selected || !command || invalid) return;
      const targetId = selected.id;
      const targetCommand = command.text;
      const targetInput = command.input;
      return act('execute', async () => {
        const startedAt = Date.now();
        const data = await bridge.invoke('execute', targetInput);
        if (data?.success === false) throw new Error(data.error?.message || t('failed'));
        const payload =
          data && typeof data === 'object' && Object.hasOwn(data, 'result') ? data.result : data;
        if (!mounted.current) return;
        setResultsById(previous => ({
          ...previous,
          [targetId]: {
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            data: payload,
            command: targetCommand,
            durationMs: Math.max(1, Date.now() - startedAt),
          },
        }));
        setResultExpanded(true);
      });
    };

    const update = () =>
      act('update', async () => {
        const task = await bridge.invoke('host.task.start', {
          command: 'site',
          input: { tokens: ['update'] },
          executionTimeoutMs: 300000,
        });
        await bridge.waitTask(task.taskId, { timeoutMs: 310000 });
        await loadCatalog();
        await toast(t('loaded'));
      });

    const formatRelativeTime = ts => {
      if (!ts) return '';
      const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
      if (diffSec < 60) return t('keepaliveJustNow');
      const diffMin = Math.floor(diffSec / 60);
      if (diffMin < 60) return dict.keepaliveMinutesAgo(diffMin);
      const diffHours = Math.floor(diffMin / 60);
      if (diffHours < 24) return dict.keepaliveHoursAgo(diffHours);
      return dict.keepaliveDaysAgo(Math.floor(diffHours / 24));
    };

    const addKeepaliveRule = event => {
      event?.preventDefault();
      const url = keepaliveUrl.trim();
      if (!url) return;
      return act('keepalive-add', async () => {
        const res = await bridge.invoke('keepalive', {
          operation: 'add',
          url,
          ...(keepaliveName.trim() ? { name: keepaliveName.trim() } : {}),
          intervalMinutes: Number(keepaliveInterval) || 30,
        });
        if (!mounted.current) return;
        setKeepaliveRules(Array.isArray(res?.rules) ? res.rules : []);
        setKeepaliveUrl('');
        setKeepaliveName('');
        await toast(t('keepaliveAdded'));
      });
    };

    const pingKeepalive = id =>
      act(id ? `keepalive-ping:${id}` : 'keepalive-ping-all', async () => {
        const res = await bridge.invoke('keepalive', { operation: 'ping', ...(id ? { id } : {}) });
        if (!mounted.current) return;
        setKeepaliveRules(Array.isArray(res?.rules) ? res.rules : []);
        await toast(t('keepalivePinged'));
      });

    const toggleKeepaliveRule = rule =>
      act(`keepalive-toggle:${rule.id}`, async () => {
        const res = await bridge.invoke('keepalive', {
          operation: rule.enabled ? 'pause' : 'resume',
          id: rule.id,
        });
        if (!mounted.current) return;
        setKeepaliveRules(Array.isArray(res?.rules) ? res.rules : []);
        await toast(t('keepaliveUpdated'));
      });

    const removeKeepaliveRule = rule =>
      act(`keepalive-remove:${rule.id}`, async () => {
        const res = await bridge.invoke('keepalive', { operation: 'remove', id: rule.id });
        if (!mounted.current) return;
        setKeepaliveRules(Array.isArray(res?.rules) ? res.rules : []);
        await toast(t('keepaliveRemoved'));
      });

    const authorizeKeepaliveRule = rule =>
      act(`keepalive-auth:${rule.id}`, async () => {
        const res = await bridge.invoke('keepalive', { operation: 'authorize', url: rule.url });
        if (!mounted.current) return;
        if (Array.isArray(res?.rules)) setKeepaliveRules(res.rules);
        else await loadKeepaliveRules();
      });

    const openKeepaliveLogin = rule =>
      act(`keepalive-open:${rule.id}`, async () => {
        await bridge.invoke('keepalive', { operation: 'open', url: rule.url });
      });

    const normalizeDomainHost = raw =>
      raw ? String(raw).replace(/^https?:\/\//i, '').replace(/\/.*$/, '') : '';

    const findKeepaliveRuleByDomain = rawDomain => {
      const domain = normalizeDomainHost(rawDomain);
      if (!domain) return null;
      return keepaliveRules.find(rule => {
        try {
          return new URL(rule.url).hostname === domain;
        } catch {
          return false;
        }
      }) ?? null;
    };

    const openKeepaliveForSite = (siteName, rawDomain) => {
      const domain = normalizeDomainHost(rawDomain);
      const existing = findKeepaliveRuleByDomain(domain);
      if (!existing && domain) {
        setKeepaliveUrl(`https://${domain}/`);
        setKeepaliveName(siteName || domain);
      }
      setKeepaliveModalOpen(true);
      void loadKeepaliveRules();
    };

    const openKeepaliveForAdapter = adapter => {
      if (!adapter?.domain) return;
      openKeepaliveForSite(adapter.site, adapter.domain);
    };

    const selectedKeepaliveMatch = useMemo(() => {
      if (!selected?.domain || selected.strategy === 'PUBLIC') return null;
      return findKeepaliveRuleByDomain(selected.domain);
    }, [selected, keepaliveRules]);

    const handleFieldKeyDown = event => {
      if (event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        execute();
      }
    };

    const rawText = useMemo(() => {
      if (!execution) return '';
      if (typeof execution.data === 'string') return execution.data;
      try {
        return JSON.stringify(execution.data, null, 2);
      } catch {
        return String(execution.data);
      }
    }, [execution]);

    const displayRawText = useMemo(() => {
      if (rawText.length <= MAX_RAW_CHARS) return rawText;
      return `${rawText.slice(0, MAX_RAW_CHARS)}\n${dict.truncated(rawText.length - MAX_RAW_CHARS)}`;
    }, [rawText, dict]);

    const isStructured = Boolean(execution && execution.data !== null && typeof execution.data === 'object');
    const effectiveView = isStructured ? resultView : 'raw';
    const isRunning = busy === 'execute';
    const countText = dict.adaptersCount(catalog.adapters.length);
    const cliHint = 'mearl opencli keepalive list';

    const renderKeepaliveModal = () => html`
      <div
        class="modal-backdrop"
        role="presentation"
        onClick=${event => {
          if (event.target === event.currentTarget) setKeepaliveModalOpen(false);
        }}
      >
        <div
          class="modal-dialog"
          role="dialog"
          aria-modal="true"
          aria-label=${t('keepaliveTitle')}
        >
          <div class="modal-header">
            <div class="heading-left">
              <${Icon} name="activity" />
              <h2>${t('keepaliveTitle')}</h2>
            </div>
            <div class="heading-actions">
              <button
                type="button"
                class="secondary-btn compact"
                disabled=${Boolean(busy) || !keepaliveRules.some(rule => rule.enabled)}
                onClick=${() => pingKeepalive()}
              >
                ${busy === 'keepalive-ping-all'
                  ? html`<span class="spinner spinning" aria-hidden="true"></span>`
                  : html`<${Icon} name="refresh" className="icon-sm" />`}
                ${t('keepalivePingAll')}
              </button>
              <button
                type="button"
                class="icon-btn"
                title=${t('clear')}
                aria-label="Close"
                onClick=${() => setKeepaliveModalOpen(false)}
              >
                <${Icon} name="x" />
              </button>
            </div>
          </div>

          <div class="modal-body">
            <p class="desc">${t('keepaliveHint')}</p>

            <form class="keepalive-form" onSubmit=${addKeepaliveRule}>
              <input
                class="keepalive-input keepalive-url-input"
                type="url"
                required
                disabled=${Boolean(busy)}
                placeholder=${t('keepaliveUrl')}
                aria-label=${t('keepaliveUrl')}
                value=${keepaliveUrl}
                onInput=${event => setKeepaliveUrl(event.target.value)}
              />
              <input
                class="keepalive-input keepalive-name-input"
                type="text"
                disabled=${Boolean(busy)}
                placeholder=${t('keepaliveName')}
                aria-label=${t('keepaliveName')}
                value=${keepaliveName}
                onInput=${event => setKeepaliveName(event.target.value)}
              />
              <select
                class="field-select keepalive-interval-select"
                disabled=${Boolean(busy)}
                value=${keepaliveInterval}
                onChange=${event => setKeepaliveInterval(event.target.value)}
              >
                ${[15, 30, 60, 120].map(m => html`<option key=${m} value=${String(m)}>${dict.keepaliveInterval(m)}</option>`)}
              </select>
              <button
                type="submit"
                class="run-btn"
                disabled=${Boolean(busy) || !keepaliveUrl.trim()}
              >
                ${busy === 'keepalive-add'
                  ? html`<span class="spinner spinning" aria-hidden="true"></span>`
                  : html`<${Icon} name="plus" className="icon-sm" />`}
                ${t('keepaliveAdd')}
              </button>
            </form>

            ${!keepaliveLoaded
              ? html`<div class="detail-empty">
                  <span class="spinner spinning" aria-hidden="true"></span>
                  <span>${t('busy')}</span>
                </div>`
              : keepaliveRules.length === 0
                ? html`<div class="detail-empty modal-empty">
                    <${Icon} name="activity" />
                    <div class="detail-empty-title">${t('keepaliveEmptyTitle')}</div>
                    <p class="detail-empty-hint">${t('keepaliveEmptyHint')}</p>
                  </div>`
                : html`<div class="keepalive-list">
                    ${keepaliveRules.map(rule => {
                      const statusKey =
                        rule.status === 'auth_expired'
                          ? 'keepaliveStatusExpired'
                          : rule.status === 'permission_missing'
                            ? 'keepaliveStatusPermission'
                            : rule.status === 'error'
                              ? 'keepaliveStatusError'
                              : !rule.enabled
                                ? 'keepaliveStatusPaused'
                                : rule.status === 'ok'
                                  ? 'keepaliveStatusOk'
                                  : 'keepaliveStatusIdle';
                      const dotClass =
                        rule.status === 'auth_expired' || rule.status === 'permission_missing'
                          ? 'warn'
                          : rule.status === 'error'
                            ? 'err'
                            : !rule.enabled
                              ? 'paused'
                              : rule.status === 'ok'
                                ? 'ok'
                                : 'idle';
                      const metaParts = [dict.keepaliveInterval(rule.intervalMinutes), t(statusKey)];
                      if (rule.lastHttpStatus) metaParts.push(`HTTP ${rule.lastHttpStatus}`);
                      if (rule.lastCheckedAt) metaParts.push(formatRelativeTime(rule.lastCheckedAt));
                      return html`<div class="keepalive-row" key=${rule.id}>
                        <div class="keepalive-row-main">
                          <div class="keepalive-row-title">
                            <span class=${`status-dot ${dotClass}`} aria-hidden="true"></span>
                            <span class="keepalive-row-name" title=${rule.name}>${rule.name}</span>
                          </div>
                          <button
                            type="button"
                            class="keepalive-row-url"
                            title=${rule.url}
                            disabled=${Boolean(busy)}
                            onClick=${() => openKeepaliveLogin(rule)}
                          >
                            ${rule.url}
                          </button>
                          <div class="keepalive-row-meta" title=${rule.lastError || ''}>
                            ${metaParts.join(' · ')}
                            ${rule.lastError ? ` · ${rule.lastError}` : ''}
                          </div>
                        </div>
                        <div class="keepalive-row-actions">
                          ${rule.status === 'auth_expired' && html`<button
                            type="button"
                            class="secondary-btn compact"
                            disabled=${Boolean(busy)}
                            onClick=${() => openKeepaliveLogin(rule)}
                          >
                            <${Icon} name="externalLink" className="icon-sm" />
                            ${t('keepaliveLogin')}
                          </button>`}
                          ${rule.status === 'permission_missing' && html`<button
                            type="button"
                            class="secondary-btn compact"
                            disabled=${Boolean(busy)}
                            onClick=${() => authorizeKeepaliveRule(rule)}
                          >
                            <${Icon} name="shield" className="icon-sm" />
                            ${t('keepaliveAuthorize')}
                          </button>`}
                          <button
                            type="button"
                            class="icon-btn"
                            title=${t('keepalivePing')}
                            aria-label=${t('keepalivePing')}
                            disabled=${Boolean(busy)}
                            onClick=${() => pingKeepalive(rule.id)}
                          >
                            ${busy === `keepalive-ping:${rule.id}`
                              ? html`<span class="spinner spinning" aria-hidden="true"></span>`
                              : html`<${Icon} name="refresh" className="icon-sm" />`}
                          </button>
                          <button
                            type="button"
                            class="icon-btn"
                            title=${t(rule.enabled ? 'keepalivePause' : 'keepaliveResume')}
                            aria-label=${t(rule.enabled ? 'keepalivePause' : 'keepaliveResume')}
                            disabled=${Boolean(busy)}
                            onClick=${() => toggleKeepaliveRule(rule)}
                          >
                            <${Icon} name=${rule.enabled ? 'pause' : 'play'} className="icon-sm" />
                          </button>
                          <button
                            type="button"
                            class="icon-btn danger"
                            title=${t('keepaliveRemove')}
                            aria-label=${t('keepaliveRemove')}
                            disabled=${Boolean(busy)}
                            onClick=${() => removeKeepaliveRule(rule)}
                          >
                            <${Icon} name="trash" className="icon-sm" />
                          </button>
                        </div>
                      </div>`;
                    })}
                  </div>`}

            <div class="command-bar keepalive-cli-bar">
              <span class="command-prompt" aria-hidden="true">$</span>
              <code class="command-code">${cliHint}</code>
              <button
                type="button"
                class=${`icon-btn command-copy ${copiedKind === 'keepalive-cli' ? 'copied' : ''}`}
                title=${copiedKind === 'keepalive-cli' ? t('copied') : t('copy')}
                aria-label=${t('copy')}
                onClick=${() => copyText(cliHint, 'keepalive-cli', t('copied'))}
              >
                <${Icon} name=${copiedKind === 'keepalive-cli' ? 'check' : 'copy'} className="icon-sm" />
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    return html`<main class=${`shell ${selected ? 'has-selection' : ''}`}>
      <aside class="sidebar">
        <div class="sidebar-top">
          <div class="search-box">
            <span class="search-icon"><${Icon} name="search" className="icon-sm" /></span>
            <input
              aria-label=${t('search')}
              placeholder=${t('search')}
              value=${query}
              onInput=${event => setQuery(event.target.value)}
              onKeyDown=${event => {
                if (event.key === 'Escape' && query) {
                  event.stopPropagation();
                  setQuery('');
                }
              }}
            />
            ${query
              ? html`<button type="button" class="search-clear" title=${t('clear')} aria-label=${t('clear')} onClick=${() => setQuery('')}>
                  <${Icon} name="x" className="icon-sm" />
                </button>`
              : html`<span class="catalog-count" title=${countText} aria-label=${countText}>${catalog.adapters.length}</span>`}
          </div>
        </div>

        <nav class="list" aria-label=${t('search')}>
          ${groups.map(([group, adapters]) => {
            const open = isGroupOpen(group, adapters);
            const authAdapter = adapters.find(item => item.strategy !== 'PUBLIC' && item.domain);
            const siteDomain = authAdapter?.domain;
            const siteRule = siteDomain ? findKeepaliveRuleByDomain(siteDomain) : null;
            const siteRuleState = !siteRule
              ? ''
              : siteRule.status === 'auth_expired' || siteRule.status === 'permission_missing'
                ? 'is-warn'
                : siteRule.status === 'error'
                  ? 'is-err'
                  : siteRule.enabled
                    ? 'is-ok'
                    : 'is-paused';
            return html`<section class="group-section" key=${group}>
              <div class="group-row">
                <button
                  type="button"
                  class="group"
                  aria-expanded=${open}
                  onClick=${() => toggleGroup(group, open)}
                >
                  <span class="group-left">
                    <span class=${`group-caret ${open ? 'open' : ''}`}><${Icon} name="chevronRight" className="icon-sm" /></span>
                    <span class="group-name">${group}</span>
                  </span>
                </button>
                ${siteDomain && html`<button
                  type="button"
                  class=${`group-keepalive-btn ${siteRuleState}`}
                  title=${t(siteRule ? 'keepaliveActiveFromAdapter' : 'keepaliveAddFromAdapter')}
                  aria-label=${`${group} ${t('tabKeepalive')}`}
                  disabled=${Boolean(busy)}
                  onClick=${() => openKeepaliveForSite(group, siteDomain)}
                >
                  <${Icon} name="activity" className="icon-sm" />
                </button>`}
                <span class="group-count" onClick=${() => toggleGroup(group, open)}>${adapters.length}</span>
              </div>
              ${open && html`<div class="group-items">
                ${adapters.map(adapter => {
                  const shortName = adapter.command || (adapter.id.startsWith(`${group}/`) ? adapter.id.slice(group.length + 1) : adapter.id);
                  return html`<button
                    type="button"
                    key=${adapter.id}
                    class="adapter"
                    title=${adapter.description ? `${adapter.id} — ${adapter.description}` : adapter.id}
                    disabled=${Boolean(busy)}
                    aria-pressed=${selected?.id === adapter.id}
                    onClick=${() => choose(adapter)}
                  >
                    <span class="adapter-name">${shortName}</span>
                    ${adapter.source === 'local'
                      ? html`<span class="adapter-tag">${t('local')}</span>`
                      : adapter.strategy === 'PUBLIC'
                        ? html`<span class="adapter-tag">PUBLIC</span>`
                        : null}
                  </button>`;
                })}
              </div>`}
            </section>`;
          })}
          ${!groups.length &&
            (initialized
              ? html`<div class="empty">${t(catalog.adapters.length ? 'none' : 'empty')}</div>`
              : showLoading
                ? html`<div class="empty">${t('busy')}</div>`
                : null)}
        </nav>

        <div class="sidebar-footer">
          <button
            type="button"
            class=${`library-btn ${!initialized || catalog.installed ? '' : 'install'}`}
            title=${t('scope')}
            disabled=${!initialized || Boolean(busy)}
            aria-busy=${busy === 'update'}
            onClick=${update}
          >
            ${busy === 'update'
              ? html`<span class="spinner spinning" aria-hidden="true"></span>`
              : html`<${Icon} name=${catalog.installed ? 'refresh' : 'download'} className="icon-sm" />`}
            ${t(catalog.installed ? 'update' : 'install')}
          </button>
        </div>
      </aside>

      <section class="detail">
        ${selected
          ? html`
              <div class=${`form-pane ${resultExpanded ? 'expanded-below' : 'collapsed-below'}`}>
                <div class="heading">
                  <div class="heading-left">
                    <button
                      type="button"
                      class="icon-btn back-btn"
                      title=${t('back')}
                      aria-label=${t('back')}
                      disabled=${Boolean(busy)}
                      onClick=${() => setSelectedId(null)}
                    >
                      <${Icon} name="arrowLeft" />
                    </button>
                    <h2 title=${selected.id}>${selected.id}</h2>
                    ${selected.source === 'local' && html`<span class="badge">${t('local')}</span>`}
                    <span class=${`badge ${selected.strategy === 'PUBLIC' ? 'badge-readonly' : selected.supported ? '' : 'badge-write'}`}>${selected.strategy}</span>
                  </div>

                  <div class="heading-actions">
                    ${selected.strategy !== 'PUBLIC' && selected.domain && html`<button
                      type="button"
                      class=${`icon-btn ${selectedKeepaliveMatch?.enabled ? 'keepalive-active' : ''}`}
                      title=${t(selectedKeepaliveMatch ? 'keepaliveActiveFromAdapter' : 'keepaliveAddFromAdapter')}
                      aria-label=${t(selectedKeepaliveMatch ? 'keepaliveActiveFromAdapter' : 'keepaliveAddFromAdapter')}
                      disabled=${Boolean(busy)}
                      onClick=${() => openKeepaliveForAdapter(selected)}
                    >
                      <${Icon} name="activity" />
                    </button>`}
                    ${hasFilledArgs && html`<button
                      type="button"
                      class="icon-btn"
                      title=${t('reset')}
                      aria-label=${t('reset')}
                      disabled=${Boolean(busy)}
                      onClick=${resetDraft}
                    >
                      <${Icon} name="rotateCcw" />
                    </button>`}
                    <button
                      type="button"
                      class="run-btn"
                      title=${t('runShortcut')}
                      disabled=${Boolean(busy) || invalid}
                      aria-busy=${isRunning}
                      onClick=${execute}
                    >
                      <span class=${`spinner ${isRunning ? 'spinning' : ''}`} aria-hidden="true"></span>
                      ${!isRunning && html`<${Icon} name="play" className="icon-sm" />`}
                      ${t('execute')}
                    </button>
                  </div>
                </div>

                ${(selected.description || t('note')) && html`<p class="desc" title=${t('note')}>${selected.supported ? (selected.description || t('note')) : t('unsupported')}</p>`}

                ${argDefs.length > 0
                  ? html`<div class=${`fields ${argDefs.length > 1 ? 'two-col' : ''}`}>
                      ${argDefs.map(def => {
                        const isReq = Boolean(def.required && def.default === undefined);
                        const hintParts = [];
                        if (def.help || def.description) hintParts.push(def.help || def.description);
                        if (def.default !== undefined) hintParts.push(`default: ${def.default}`);
                        const placeholder = hintParts.join(' · ') || def.name;
                        const hasChoices = Array.isArray(def.choices) && def.choices.length > 0;
                        return html`<label class="field" key=${def.name} title=${placeholder}>
                          <span class="field-label">
                            <span class="field-label-name">${def.name}</span>
                            ${isReq && html`<span class="field-req" aria-hidden="true">*</span>`}
                          </span>
                          ${hasChoices
                            ? html`<select
                                class="field-select"
                                disabled=${Boolean(busy)}
                                required=${isReq}
                                title=${placeholder}
                                value=${values[def.name] ?? ''}
                                onChange=${event => setFieldValue(def.name, event.target.value)}
                              >
                                <option value="">${def.default !== undefined ? `${t('selectDefault')} (${def.default})` : t('selectDefault')}</option>
                                ${def.choices.map(choice => html`<option key=${String(choice)} value=${String(choice)}>${String(choice)}</option>`)}
                              </select>`
                            : html`<textarea
                                rows="1"
                                disabled=${Boolean(busy)}
                                required=${isReq}
                                title=${placeholder}
                                value=${values[def.name] ?? ''}
                                placeholder=${placeholder}
                                onKeyDown=${handleFieldKeyDown}
                                onInput=${event => setFieldValue(def.name, event.target.value)}
                              />`}
                        </label>`;
                      })}
                    </div>`
                  : html`<div class="fields"></div><p class="no-args">${t('noArgs')}</p>`}

                <div class=${`command-bar ${commandExpanded ? 'expanded' : ''}`}>
                  <span class="command-prompt" aria-hidden="true">$</span>
                  <code
                    role="button"
                    tabIndex="0"
                    aria-expanded=${commandExpanded}
                    title=${command.text}
                    class=${`command-code ${commandExpanded ? 'expanded' : ''}`}
                    onClick=${() => {
                      if (!window.getSelection()?.toString()) setCommandExpanded(v => !v);
                    }}
                    onKeyDown=${event => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setCommandExpanded(v => !v);
                      }
                    }}
                  >
                    ${command.text}
                  </code>
                  <button
                    type="button"
                    class=${`icon-btn command-copy ${copiedKind === 'command' ? 'copied' : ''}`}
                    title=${copiedKind === 'command' ? t('copied') : t('copy')}
                    aria-label=${t('copy')}
                    onClick=${() => copyText(command.text, 'command', t('copied'))}
                  >
                    ${copiedKind === 'command'
                      ? html`<${Icon} name="check" className="icon-sm" />`
                      : html`<${Icon} name="copy" className="icon-sm" />`}
                  </button>
                </div>
              </div>

              <div class=${`result-drawer ${resultExpanded ? 'expanded' : 'collapsed'}`}>
                <div class="result-bar">
                  <button
                    type="button"
                    class="result-toggle"
                    aria-expanded=${resultExpanded}
                    title=${t(resultExpanded ? 'resultCollapse' : 'resultExpand')}
                    onClick=${() => setResultExpanded(v => !v)}
                  >
                    ${isRunning
                      ? html`<span class="result-status running">
                          <span class="spinner spinning" aria-hidden="true"></span>
                          ${t('running')}
                        </span>`
                      : execution
                        ? html`<span class="result-status ok">
                            <${Icon} name="checkCircle" />
                            ${t('resultSuccess')}
                          </span>`
                        : html`<span class="result-status idle-title">
                            <${Icon} name="terminal" />
                            ${t('result')}
                          </span>
                          <span class="result-idle-hint">· ${t('resultIdle')}</span>`}
                    ${execution && html`<span class="result-meta">${execution.durationMs}ms</span>`}
                  </button>

                  <div class="result-tools">
                    ${resultExpanded && isStructured && html`<div class="segmented">
                      <button
                        type="button"
                        aria-pressed=${effectiveView === 'tree'}
                        onClick=${() => setResultView('tree')}
                      >
                        ${t('viewTree')}
                      </button>
                      <button
                        type="button"
                        aria-pressed=${effectiveView === 'raw'}
                        onClick=${() => setResultView('raw')}
                      >
                        ${t('viewRaw')}
                      </button>
                    </div>`}

                    ${execution && html`
                      <button
                        type="button"
                        class=${`icon-btn ${copiedKind === 'exec-command' ? 'copied' : ''}`}
                        title=${copiedKind === 'exec-command' ? t('copied') : t('copy')}
                        aria-label=${t('copy')}
                        onClick=${() => copyText(execution.command, 'exec-command', t('copied'))}
                      >
                        <${Icon} name=${copiedKind === 'exec-command' ? 'check' : 'terminal'} />
                      </button>
                      <button
                        type="button"
                        class=${`icon-btn ${copiedKind === 'result' ? 'copied' : ''}`}
                        title=${copiedKind === 'result' ? t('copiedResult') : t('copyResult')}
                        aria-label=${t('copyResult')}
                        onClick=${() => copyText(rawText, 'result', t('copiedResult'))}
                      >
                        <${Icon} name=${copiedKind === 'result' ? 'check' : 'copy'} />
                      </button>
                    `}

                    <button
                      type="button"
                      class="icon-btn"
                      aria-expanded=${resultExpanded}
                      aria-label=${t(resultExpanded ? 'resultCollapse' : 'resultExpand')}
                      title=${t(resultExpanded ? 'resultCollapse' : 'resultExpand')}
                      onClick=${() => setResultExpanded(v => !v)}
                    >
                      <${Icon} name=${resultExpanded ? 'chevronDown' : 'chevronUp'} />
                    </button>
                  </div>
                </div>

                ${resultExpanded && html`<div class=${`result-body ${isRunning && execution ? 'dimmed' : ''}`}>
                  ${!execution && !isRunning
                    ? html`<div class="detail-empty">
                        <${Icon} name="terminal" />
                        <div class="detail-empty-title">${t('resultEmptyTitle')}</div>
                        <p class="detail-empty-hint">${t('resultEmptyHint')}</p>
                      </div>`
                    : !execution
                      ? html`<div class="detail-empty">
                          <span class="spinner spinning" aria-hidden="true"></span>
                          <span>${t('running')}</span>
                        </div>`
                      : effectiveView === 'tree'
                        ? html`<div class="json-tree"><${JsonNode} key=${execution.id} value=${execution.data} dict=${dict} /></div>`
                        : html`<pre class="result-pre">${displayRawText}</pre>`}
                </div>`}
              </div>
            `
          : !initialized
            ? showLoading
              ? html`<div class="detail-empty">
                  <span class="spinner spinning" aria-hidden="true"></span>
                  <span>${t('busy')}</span>
                </div>`
              : null
            : html`<div class="detail-empty">
                <${Icon} name="terminal" />
                <div class="detail-empty-title">${t(catalog.adapters.length ? 'chooseTitle' : 'install')}</div>
                <p class="detail-empty-hint">${t(catalog.adapters.length ? 'chooseHint' : 'empty')}</p>
                ${!catalog.installed && !catalog.adapters.length && html`<button
                  type="button"
                  class="primary-cta"
                  disabled=${Boolean(busy)}
                  onClick=${update}
                >
                  <${Icon} name="download" className="icon-sm" />
                  ${t('install')}
                </button>`}
              </div>`}
      </section>
      ${keepaliveModalOpen && renderKeepaliveModal()}
    </main>`;
  }

  render(html`<${App} />`, document.getElementById('app'));
})();

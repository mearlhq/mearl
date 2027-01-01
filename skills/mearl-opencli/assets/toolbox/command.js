(() => {
  const quote = value => "'" + String(value).replace(/'/g, "'\\''") + "'";
  const word = value => (/^[a-zA-Z0-9_./:@%+=,-]+$/.test(value) ? value : quote(value));
  const toKebab = key => key.replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`);

  window.opencliCommand = (adapter, values) => {
    const defs = Array.isArray(adapter.args) ? adapter.args : [];
    const args = {};
    for (const def of defs) {
      const val = values[def.name];
      if (val !== undefined && val !== '') args[def.name] = val;
    }
    const input = { tokens: ['run', adapter.id], args };
    const filledKeys = Object.keys(args);
    const parts = adapter.id.includes('/') ? adapter.id.split('/') : [adapter.id];
    const simpleName =
      !parts[0].startsWith('-') &&
      !['list', 'search', 'info', 'update', 'run', 'probe', 'site'].includes(parts[0]);
    const canInlineFlags =
      simpleName &&
      filledKeys.every(
        key =>
          /^[a-zA-Z][\w]*$/.test(key) &&
          !['browser', 'session', 'timeout', 'output', 'payload', 'compact', 'tab'].includes(key),
      );
    const text = canInlineFlags
      ? [
          'mearl opencli',
          ...parts.map(word),
          ...filledKeys.flatMap(key => [`--${toKebab(key)}`, word(String(args[key]))]),
        ].join(' ')
      : `mearl opencli --payload ${quote(JSON.stringify({ command: 'site', input }))}`;
    return { input, text };
  };
})();

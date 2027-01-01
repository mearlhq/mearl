import { mapConcurrent, sleep } from './shim.mjs';

function evalExpression(expr, scope) {
  const keys = Object.keys(scope);
  const values = Object.values(scope);
  const fn = new Function(...keys, `return (${expr});`);
  return fn(...values);
}

function interpolateTemplate(value, scope) {
  if (typeof value !== 'string') return value;
  const exact = value.match(/^\$\{\{([\s\S]+?)\}\}$/);
  if (exact) {
    return evalExpression(exact[1].trim(), scope);
  }
  return value.replace(/\$\{\{([\s\S]+?)\}\}/g, (_match, expr) => {
    const out = evalExpression(expr.trim(), scope);
    return out === undefined || out === null ? '' : String(out);
  });
}

function getPath(obj, path) {
  if (!path) return obj;
  return String(path)
    .split('.')
    .reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
}

async function performFetch(spec, scope, page) {
  const rawUrl = typeof spec === 'string' ? spec : spec.url;
  const url = String(interpolateTemplate(rawUrl, scope));
  const method = String((typeof spec === 'object' && spec.method) || 'GET').toUpperCase();
  const headers = {};
  if (typeof spec === 'object' && spec.headers && typeof spec.headers === 'object') {
    for (const [k, v] of Object.entries(spec.headers)) {
      headers[k] = String(interpolateTemplate(v, scope));
    }
  }
  const body =
    typeof spec === 'object' && spec.body !== undefined
      ? interpolateTemplate(spec.body, scope)
      : undefined;

  if (page && typeof page.request === 'function') {
    const res = await page.request(url, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      responseType: 'text',
    });
    const text = typeof res.body === 'string' ? res.body : JSON.stringify(res.body ?? '');
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  const res = await fetch(url, {
    method,
    headers,
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function executePipeline(steps, page, args) {
  let data = undefined;

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;

    if ('navigate' in step) {
      if (!page) throw new Error('Pipeline navigate step requires a browser page');
      const url = String(interpolateTemplate(step.navigate, { args, data }));
      await page.goto(url);
      continue;
    }

    if ('wait' in step) {
      const val = Number(interpolateTemplate(step.wait, { args, data })) || 0;
      if (page && typeof page.wait === 'function') await page.wait(val);
      else await sleep(val * 1000);
      continue;
    }

    if ('evaluate' in step) {
      if (!page) throw new Error('Pipeline evaluate step requires a browser page');
      const code = String(interpolateTemplate(step.evaluate, { args, data }));
      data = await page.evaluate(code);
      continue;
    }

    if ('fetch' in step) {
      const spec = step.fetch;
      const rawUrl = typeof spec === 'string' ? spec : spec?.url ?? '';
      if (Array.isArray(data) && /\bitem\b/.test(rawUrl)) {
        data = await mapConcurrent(data, 6, (item, index) =>
          performFetch(spec, { args, data, item, index }, page),
        );
      } else {
        data = await performFetch(spec, { args, data }, page);
      }
      if (typeof spec === 'object' && spec.select) {
        data = getPath(data, spec.select);
      }
      continue;
    }

    if ('select' in step) {
      const path = String(step.select);
      data = Array.isArray(data) ? data.map(item => getPath(item, path)) : getPath(data, path);
      continue;
    }

    if ('filter' in step) {
      const expr = String(step.filter);
      if (Array.isArray(data)) {
        data = data.filter((item, index) => Boolean(evalExpression(expr, { item, index, args, data })));
      }
      continue;
    }

    if ('map' in step) {
      const mapping = step.map;
      const mapItem = (item, index) => {
        if (typeof mapping === 'string') {
          return interpolateTemplate(mapping, { item, index, args, data });
        }
        const out = {};
        for (const [k, v] of Object.entries(mapping)) {
          out[k] = interpolateTemplate(v, { item, index, args, data });
        }
        return out;
      };
      data = Array.isArray(data) ? data.map(mapItem) : mapItem(data, 0);
      continue;
    }

    if ('sort' in step) {
      if (Array.isArray(data)) {
        const spec = typeof step.sort === 'string' ? { by: step.sort, order: 'asc' } : step.sort;
        const dir = String(spec?.order || 'asc').toLowerCase() === 'desc' ? -1 : 1;
        data = [...data].sort((a, b) => {
          const av = spec?.by ? getPath(a, spec.by) : a;
          const bv = spec?.by ? getPath(b, spec.by) : b;
          if (av === bv) return 0;
          return av > bv ? dir : -dir;
        });
      }
      continue;
    }

    if ('limit' in step) {
      const n = Number(interpolateTemplate(step.limit, { args, data }));
      if (Array.isArray(data) && Number.isFinite(n) && n >= 0) {
        data = data.slice(0, Math.floor(n));
      }
      continue;
    }

    if ('count' in step) {
      data = Array.isArray(data) ? data.length : data ? 1 : 0;
      continue;
    }

    const op = Object.keys(step)[0] ?? 'unknown';
    throw new Error(`Unsupported OpenCLI pipeline step: ${op}`);
  }

  return data;
}

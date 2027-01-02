globalThis.mearlFormatCodec = (() => {
  const MAX_BYTES = 8 * 1024 * 1024;
  const fail = code => { const error = new Error(code); error.code = code; throw error; };
  const bytesToBase64 = bytes => {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
    return btoa(binary);
  };
  const base64Bytes = value => {
    const normalized = value.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1 || (normalized.includes('=') && normalized.length % 4)) fail('INVALID_BASE64');
    let binary;
    try { binary = atob(normalized); } catch { fail('INVALID_BASE64'); }
    if (binary.length > MAX_BYTES) fail('TOO_LARGE');
    if (btoa(binary).replace(/=+$/, '') !== normalized.replace(/=+$/, '')) fail('INVALID_BASE64');
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  };
  const imageFromBytes = bytes => {
    if (!(bytes instanceof Uint8Array) || !bytes.length) fail('INVALID_IMAGE');
    if (bytes.length > MAX_BYTES) fail('TOO_LARGE');
    const starts = values => values.every((value, index) => bytes[index] === value);
    const ascii = (start, end) => String.fromCharCode(...bytes.subarray(start, end));
    let mime;
    if (bytes.length >= 24 && starts([137, 80, 78, 71, 13, 10, 26, 10])) mime = 'image/png';
    else if (starts([255, 216, 255])) mime = 'image/jpeg';
    else if (['GIF87a', 'GIF89a'].includes(ascii(0, 6))) mime = 'image/gif';
    else if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') mime = 'image/webp';
    else fail('INVALID_IMAGE');
    const base64 = bytesToBase64(bytes), value = `data:${mime};base64,${base64}`;
    return { value, image: { mime, bytes: bytes.length, base64 } };
  };
  const imageFromText = value => {
    const trimmed = value.trim();
    if (!/^data:/i.test(trimmed)) return imageFromBytes(base64Bytes(trimmed));
    const match = trimmed.match(/^data:([^,]*);base64,([\s\S]*)$/i);
    if (!match) fail('INVALID_IMAGE');
    return imageFromBytes(base64Bytes(match[2]));
  };
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  function dateText(date, zone) {
    const get = part => date[`${zone === 'utc' ? 'getUTC' : 'get'}${part}`]();
    const year = get('FullYear');
    if (year < 0 || year > 9999) fail('INVALID_TIMESTAMP');
    return `${pad(year, 4)}-${pad(get('Month') + 1)}-${pad(get('Date'))} ${pad(get('Hours'))}:${pad(get('Minutes'))}:${pad(get('Seconds'))}.${pad(get('Milliseconds'), 3)}`;
  }
  function parseDate(value, zone) {
    const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?(Z|[+-]\d{2}:?\d{2})?$/i);
    if (!match) fail('INVALID_DATE');
    const [, y, mo, d, h = '0', mi = '0', s = '0', fraction = '0', offset] = match;
    const parts = [+y, +mo - 1, +d, +h, +mi, +s, +(fraction.padEnd(3, '0'))];
    const date = new Date(0), utc = offset || zone === 'utc';
    date[utc ? 'setUTCFullYear' : 'setFullYear'](parts[0], parts[1], parts[2]);
    date[utc ? 'setUTCHours' : 'setHours'](...parts.slice(3));
    const get = part => date[`${utc ? 'getUTC' : 'get'}${part}`]();
    if (['FullYear', 'Month', 'Date', 'Hours', 'Minutes', 'Seconds', 'Milliseconds'].some((part, index) => get(part) !== parts[index])) fail('INVALID_DATE');
    if (offset && offset.toUpperCase() !== 'Z') {
      const digits = offset.slice(1).replace(':', ''), hours = +digits.slice(0, 2), minutes = +digits.slice(2);
      if (hours > 23 || minutes > 59) fail('INVALID_DATE');
      date.setTime(date.getTime() - (offset[0] === '+' ? 1 : -1) * (hours * 60 + minutes) * 60000);
    }
    return date;
  }
  function isUrl(value) {
    if (!/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) return false;
    try { new URL(value, 'https://example.invalid'); return true; } catch { return false; }
  }
  function encodeUrl(value) {
    if (!isUrl(value)) return encodeURIComponent(value);
    // URL separators, IPv6 brackets and existing escapes carry structural meaning.
    return encodeURI(value).replace(/%25([a-f\d]{2})/gi, '%$1').replace(/%5B/gi, '[').replace(/%5D/gi, ']');
  }

  // --- Unicode ---
  function encodeUnicode(value) {
    let out = '';
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      out += code > 0x7f ? `\\u${code.toString(16).padStart(4, '0')}` : value[i];
    }
    return out;
  }
  function decodeUnicode(value) {
    if (!/\\u(?:\{[0-9a-fA-F]+\}|[0-9a-fA-F]{4})/.test(value)) fail('INVALID_UNICODE');
    return value.replace(/\\u\{([0-9a-fA-F]+)\}|\\u([0-9a-fA-F]{4})/g, (_m, braced, quad) => {
      const code = parseInt(braced || quad, 16);
      if (!Number.isFinite(code) || code > 0x10ffff) fail('INVALID_UNICODE');
      return String.fromCodePoint(code);
    });
  }

  // --- HTML entities ---
  const HTML_ENCODE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const HTML_DECODE_MAP = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  function encodeHtml(value) {
    return value.replace(/[&<>"']/g, ch => HTML_ENCODE_MAP[ch]);
  }
  function decodeHtml(value) {
    return value.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (match, hex, dec, named) => {
      if (hex) {
        const code = parseInt(hex, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      if (dec) {
        const code = parseInt(dec, 10);
        return code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return HTML_DECODE_MAP[named.toLowerCase()] ?? match;
    });
  }

  // --- Hex (UTF-8) ---
  function encodeHex(value) {
    const bytes = new TextEncoder().encode(value);
    if (bytes.length > MAX_BYTES) fail('TOO_LARGE');
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  function decodeHex(value) {
    const clean = value.replace(/\s+/g, '').replace(/^0x/i, '');
    if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) fail('INVALID_HEX');
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { fail('INVALID_UTF8'); }
  }

  // --- JWT ---
  function tryParseJwt(trimmed) {
    const parts = trimmed.split('.');
    if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
    try {
      const decodePart = part => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base64Bytes(part)));
      const header = decodePart(parts[0]);
      const payload = decodePart(parts[1]);
      if (!header || typeof header !== 'object' || Array.isArray(header) || !payload || typeof payload !== 'object') return null;
      const meta = {};
      if (typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
        meta.exp = payload.exp;
        meta.expired = payload.exp * 1000 < Date.now();
      }
      return {
        header: JSON.stringify(header, null, 2),
        payload: JSON.stringify(payload, null, 2),
        signature: parts[2],
        meta,
      };
    } catch {
      return null;
    }
  }

  // --- Color (HEX / RGB / RGBA / HSL / HSLA) ---
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  function rgbToHsl(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
    }
    return [Math.round(h) % 360, Math.round(s * 100), Math.round(l * 100)];
  }
  function hslToRgb(h, s, l) {
    const hn = ((h % 360) + 360) % 360;
    const sn = clamp(s, 0, 100) / 100, ln = clamp(l, 0, 100) / 100;
    const c = (1 - Math.abs(2 * ln - 1)) * sn;
    const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
    const m = ln - c / 2;
    let r = 0, g = 0, b = 0;
    if (hn < 60) [r, g, b] = [c, x, 0];
    else if (hn < 120) [r, g, b] = [x, c, 0];
    else if (hn < 180) [r, g, b] = [0, c, x];
    else if (hn < 240) [r, g, b] = [0, x, c];
    else if (hn < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function parseColor(trimmed) {
    const hexMatch = trimmed.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
    if (hexMatch) {
      let raw = hexMatch[1];
      if (raw.length === 3 || raw.length === 4) raw = [...raw].map(c => c + c).join('');
      const r = parseInt(raw.slice(0, 2), 16);
      const g = parseInt(raw.slice(2, 4), 16);
      const b = parseInt(raw.slice(4, 6), 16);
      const a = raw.length === 8 ? Math.round((parseInt(raw.slice(6, 8), 16) / 255) * 1000) / 1000 : 1;
      return { r, g, b, a };
    }
    const rgbMatch = trimmed.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+|1\.0+))?\s*\)$/i);
    if (rgbMatch) {
      const r = +rgbMatch[1], g = +rgbMatch[2], b = +rgbMatch[3];
      if (r > 255 || g > 255 || b > 255) return null;
      const a = rgbMatch[4] === undefined ? 1 : clamp(Number(rgbMatch[4]), 0, 1);
      return { r, g, b, a };
    }
    const hslMatch = trimmed.match(/^hsla?\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)%\s*,\s*(\d{1,3}(?:\.\d+)?)%(?:\s*,\s*(0|1|0?\.\d+|1\.0+))?\s*\)$/i);
    if (hslMatch) {
      const h = Number(hslMatch[1]), s = Number(hslMatch[2]), l = Number(hslMatch[3]);
      if (s > 100 || l > 100) return null;
      const [r, g, b] = hslToRgb(h, s, l);
      const a = hslMatch[4] === undefined ? 1 : clamp(Number(hslMatch[4]), 0, 1);
      return { r, g, b, a };
    }
    return null;
  }
  function formatColorFields({ r, g, b, a }) {
    const hexBase = `#${pad(r.toString(16))}${pad(g.toString(16))}${pad(b.toString(16))}`;
    const hex = a < 1 ? `${hexBase}${pad(Math.round(a * 255).toString(16))}` : hexBase;
    const rgb = a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : `rgb(${r}, ${g}, ${b})`;
    const [h, s, l] = rgbToHsl(r, g, b);
    const hsl = a < 1 ? `hsla(${h}, ${s}%, ${l}%, ${a})` : `hsl(${h}, ${s}%, ${l}%)`;
    return { hex, rgb, hsl, css: rgb };
  }

  // --- Radix (BigInt lossless) ---
  function parsePrefixedRadix(trimmed) {
    const match = trimmed.match(/^(-?)(0x[0-9a-fA-F]+|0b[01]+|0o[0-7]+)$/i);
    if (!match) return null;
    try {
      const negative = match[1] === '-';
      const big = BigInt(match[2].toLowerCase());
      return negative ? -big : big;
    } catch {
      return null;
    }
  }
  function formatRadixFields(big) {
    const sign = big < 0n ? '-' : '';
    const abs = big < 0n ? -big : big;
    return [
      { id: 'dec', value: `${sign}${abs.toString(10)}` },
      { id: 'radixHex', value: `${sign}0x${abs.toString(16)}` },
      { id: 'bin', value: `${sign}0b${abs.toString(2)}` },
      { id: 'oct', value: `${sign}0o${abs.toString(8)}` },
    ];
  }

  // --- Pure JS MD5 (UTF-8) ---
  const MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
  function md5(value) {
    const src = new TextEncoder().encode(value);
    const bitLen = src.length * 8;
    const paddedLen = (((src.length + 8) >> 6) + 1) << 6;
    const buf = new Uint8Array(paddedLen);
    buf.set(src);
    buf[src.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, bitLen >>> 0, true);
    view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let offset = 0; offset < paddedLen; offset += 64) {
      const M = new Uint32Array(16);
      for (let j = 0; j < 16; j++) M[j] = view.getUint32(offset + j * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        const sum = (F + A + MD5_K[i] + M[g]) >>> 0;
        A = D; D = C; C = B;
        B = (B + ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i])))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, a0, true); outView.setUint32(4, b0, true);
    outView.setUint32(8, c0, true); outView.setUint32(12, d0, true);
    return Array.from(out, b => b.toString(16).padStart(2, '0')).join('');
  }
  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  function sha256(value) {
    const src = new TextEncoder().encode(value);
    const bitLen = src.length * 8;
    const paddedLen = (((src.length + 9) + 63) >> 6) << 6;
    const buf = new Uint8Array(paddedLen);
    buf.set(src);
    buf[src.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    const rotr = (n, x) => (x >>> n) | (x << (32 - n));
    for (let offset = 0; offset < paddedLen; offset += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
        const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(v => v.toString(16).padStart(8, '0')).join('');
  }
  function randomUuid() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function convert(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['format', 'direction', 'value', 'unit', 'zone'].includes(key))) fail('INVALID_OPTIONS');
    const { format, direction: rawDirection, value, unit = 'auto', zone = 'local' } = input;
    const direction = rawDirection ?? (['jwt', 'color', 'radix', 'md5', 'sha256'].includes(format) ? 'decode' : undefined);
    if (!['timestamp', 'base64', 'image', 'url', 'unicode', 'html', 'hex', 'jwt', 'color', 'radix', 'md5', 'sha256'].includes(format) || !['encode', 'decode'].includes(direction) || !['auto', 'seconds', 'milliseconds'].includes(unit) || !['local', 'utc'].includes(zone) || typeof value !== 'string') fail('INVALID_OPTIONS');
    if (value.length > MAX_BYTES * (format === 'url' && direction === 'decode' ? 3 : 1.5)) fail('TOO_LARGE');
    if (!value) return { value: '' };
    if (format === 'image') return imageFromText(value);
    if (format === 'base64') {
      if (direction === 'decode') {
        const bytes = base64Bytes(value);
        try { return { value: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }; } catch { fail('INVALID_UTF8'); }
      }
      const bytes = new TextEncoder().encode(value);
      if (bytes.length > MAX_BYTES) fail('TOO_LARGE');
      return { value: bytesToBase64(bytes) };
    }
    if (format === 'url') {
      let result;
      try { result = direction === 'encode' ? encodeUrl(value) : isUrl(value) ? decodeURI(value) : decodeURIComponent(value); } catch { fail('INVALID_URL'); }
      if (new TextEncoder().encode(direction === 'encode' ? value : result).length > MAX_BYTES) fail('TOO_LARGE');
      return { value: result };
    }
    if (format === 'unicode') return { value: direction === 'encode' ? encodeUnicode(value) : decodeUnicode(value) };
    if (format === 'html') return { value: direction === 'encode' ? encodeHtml(value) : decodeHtml(value) };
    if (format === 'hex') return { value: direction === 'encode' ? encodeHex(value) : decodeHex(value) };
    if (format === 'md5') return { value: md5(value) };
    if (format === 'sha256') return { value: sha256(value) };
    if (format === 'jwt') {
      const parsed = tryParseJwt(value.trim());
      if (!parsed) fail('INVALID_JWT');
      return { value: parsed.payload, header: parsed.header, signature: parsed.signature, meta: parsed.meta };
    }
    if (format === 'color') {
      const parsed = parseColor(value.trim());
      if (!parsed) fail('INVALID_COLOR');
      const formatted = formatColorFields(parsed);
      return { value: formatted.hex, ...formatted };
    }
    if (format === 'radix') {
      const big = parsePrefixedRadix(value.trim()) ?? (/^-?\d+$/.test(value.trim()) ? BigInt(value.trim()) : null);
      if (big === null) fail('INVALID_RADIX');
      return { value: big.toString(10), fields: formatRadixFields(big) };
    }
    if (direction === 'decode') {
      const numeric = value.trim();
      if (numeric.length > 24 || !/^-?\d+(?:\.\d{1,3})?$/.test(numeric)) fail('INVALID_TIMESTAMP');
      const timestamp = Number(numeric), detectedUnit = unit === 'auto' ? Math.abs(timestamp) < 1e11 ? 'seconds' : 'milliseconds' : unit;
      const [whole, fraction = ''] = numeric.split('.');
      const milliseconds = detectedUnit === 'seconds' ? Number(BigInt(whole) * 1000n + (numeric.startsWith('-') ? -1n : 1n) * BigInt(fraction.padEnd(3, '0'))) : timestamp;
      if (!Number.isSafeInteger(milliseconds) || Math.abs(milliseconds) > 8.64e15) fail('INVALID_TIMESTAMP');
      const date = new Date(milliseconds);
      return { value: dateText(date, zone), unit: detectedUnit, milliseconds, iso: date.toISOString(), offset: zone === 'utc' ? 0 : -date.getTimezoneOffset() };
    }
    const date = parseDate(value, zone), detectedUnit = unit === 'seconds' ? 'seconds' : 'milliseconds';
    return { value: String(date.getTime() / (detectedUnit === 'seconds' ? 1000 : 1)), unit: detectedUnit, milliseconds: date.getTime(), iso: date.toISOString(), offset: zone === 'utc' ? 0 : -date.getTimezoneOffset() };
  }
  function textResults(value) {
    const unicode = encodeUnicode(value);
    const fields = [
      { id: 'base64', value: convert({ format: 'base64', direction: 'encode', value }).value },
      { id: 'url', value: convert({ format: 'url', direction: 'encode', value }).value },
    ];
    if (unicode !== value) fields.push({ id: 'unicode', value: unicode });
    if (value.length <= 4096) fields.push({ id: 'hex', value: encodeHex(value) });
    return {
      kind: 'text',
      fields,
      meta: value.length <= 65536 ? { md5: md5(value), sha256: sha256(value) } : undefined,
    };
  }
  function analyze(input) {
    if (!input || Object.keys(input).some(key => !['value', 'zone'].includes(key)) || typeof input.value !== 'string' || !['local', 'utc'].includes(input.zone ?? 'local')) fail('INVALID_OPTIONS');
    const { value, zone = 'local' } = input, trimmed = value.trim();
    if (value.length > MAX_BYTES * 3) fail('TOO_LARGE');
    if (!value) return { kind: 'text', fields: [] };
    if (!trimmed) return textResults(value);
    if (/^-?(?:\d{9,13}(?:\.\d{1,3})?|0(?:\.\d{1,3})?|\d+\.\d{1,3})$/.test(trimmed)) {
      const result = convert({ format: 'timestamp', direction: 'decode', value, zone });
      return { kind: 'timestamp', fields: [{ id: 'date', value: result.value }], meta: result };
    }
    if (/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(trimmed)) {
      const result = convert({ format: 'timestamp', direction: 'encode', value, zone });
      return { kind: 'date', fields: [{ id: 'seconds', value: String(result.milliseconds / 1000) }, { id: 'milliseconds', value: result.value }], meta: result };
    }
    if (/^data:/i.test(trimmed)) {
      const result = imageFromText(trimmed);
      return { kind: 'image', fields: [], image: result.value, meta: result.image };
    }
    const color = parseColor(trimmed);
    if (color) {
      const formatted = formatColorFields(color);
      return {
        kind: 'color',
        fields: [
          { id: 'colorHex', value: formatted.hex },
          { id: 'colorRgb', value: formatted.rgb },
          { id: 'colorHsl', value: formatted.hsl },
        ],
        meta: { css: formatted.css },
      };
    }
    const radix = parsePrefixedRadix(trimmed);
    if (radix !== null) {
      return { kind: 'radix', fields: formatRadixFields(radix) };
    }
    const jwt = tryParseJwt(trimmed);
    if (jwt) {
      return {
        kind: 'jwt',
        fields: [
          { id: 'jwtHeader', value: jwt.header },
          { id: 'jwtPayload', value: jwt.payload },
          { id: 'jwtSignature', value: jwt.signature },
        ],
        meta: jwt.meta,
      };
    }
    if (/\\u(?:\{[0-9a-fA-F]+\}|[0-9a-fA-F]{4})/.test(trimmed)) {
      try {
        return { kind: 'unicode', fields: [{ id: 'text', value: decodeUnicode(value) }] };
      } catch { /* Fall back to plain text when escape code point is out of Unicode range. */ }
    }
    if (/&(?:#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/i.test(trimmed)) {
      const decoded = decodeHtml(value);
      if (decoded !== value) return { kind: 'html', fields: [{ id: 'text', value: decoded }] };
    }
    if (/%[a-f0-9]{2}/i.test(trimmed)) return { kind: 'url', fields: [{ id: 'text', value: convert({ format: 'url', direction: 'decode', value }).value }] };
    let bytes;
    try { bytes = base64Bytes(trimmed); } catch (error) { if (error.code === 'TOO_LARGE') throw error; }
    if (bytes?.length) {
      try {
        const result = imageFromBytes(bytes);
        return { kind: 'image', fields: [], image: result.value, meta: result.image };
      } catch (error) { if (error.code === 'TOO_LARGE') throw error; }
      try {
        const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        if (!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(decoded)) return { kind: 'base64', fields: [{ id: 'text', value: decoded }] };
      } catch { /* Unpadded words may also be plain text, so binary data needs stronger evidence. */ }
      if (/=\s*$/.test(trimmed)) fail('INVALID_UTF8');
    }
    return textResults(value);
  }
  function reverse({ kind, field, value, zone = 'local', unit = 'milliseconds' }) {
    if (typeof value !== 'string') fail('INVALID_OPTIONS');
    if (kind === 'text' && ['base64', 'url', 'unicode', 'hex'].includes(field)) {
      const input = convert({ format: field, direction: 'decode', value }).value;
      return { input, analysis: textResults(input) };
    }
    if (['base64', 'url', 'unicode', 'html'].includes(kind) && field === 'text') {
      const input = convert({ format: kind, direction: 'encode', value }).value;
      return { input, analysis: { kind, fields: [{ id: field, value }] } };
    }
    if (kind === 'color' && ['colorHex', 'colorRgb', 'colorHsl'].includes(field)) {
      const parsed = parseColor(value.trim());
      if (!parsed) fail('INVALID_COLOR');
      const formatted = formatColorFields(parsed);
      return {
        input: formatted.hex,
        analysis: {
          kind: 'color',
          fields: [
            { id: 'colorHex', value: formatted.hex },
            { id: 'colorRgb', value: formatted.rgb },
            { id: 'colorHsl', value: formatted.hsl },
          ],
          meta: { css: formatted.css },
        },
      };
    }
    if (kind === 'radix' && ['dec', 'radixHex', 'bin', 'oct'].includes(field)) {
      const trimmed = value.trim();
      let big = null;
      if (field === 'dec' && /^-?\d+$/.test(trimmed)) big = BigInt(trimmed);
      else if (field === 'radixHex' && /^-?(?:0x)?[0-9a-fA-F]+$/i.test(trimmed)) {
        const neg = trimmed.startsWith('-');
        const body = trimmed.replace(/^-?(?:0x)?/i, '');
        big = neg ? -BigInt(`0x${body}`) : BigInt(`0x${body}`);
      } else if (field === 'bin' && /^-?(?:0b)?[01]+$/i.test(trimmed)) {
        const neg = trimmed.startsWith('-');
        const body = trimmed.replace(/^-?(?:0b)?/i, '');
        big = neg ? -BigInt(`0b${body}`) : BigInt(`0b${body}`);
      } else if (field === 'oct' && /^-?(?:0o)?[0-7]+$/i.test(trimmed)) {
        const neg = trimmed.startsWith('-');
        const body = trimmed.replace(/^-?(?:0o)?/i, '');
        big = neg ? -BigInt(`0o${body}`) : BigInt(`0o${body}`);
      }
      if (big === null) fail('INVALID_RADIX');
      const fields = formatRadixFields(big);
      return { input: fields[1].value, analysis: { kind: 'radix', fields } };
    }
    if (kind === 'timestamp' && field === 'date') {
      const result = convert({ format: 'timestamp', direction: 'encode', value, zone, unit });
      return { input: result.value, analysis: { kind, fields: [{ id: field, value }], meta: result.value ? result : { unit } } };
    }
    if (kind === 'date' && ['seconds', 'milliseconds'].includes(field)) {
      const result = convert({ format: 'timestamp', direction: 'decode', value, zone, unit: field });
      return { input: result.value, analysis: result.value ? analyze({ value: result.value, zone }) : { kind, fields: [{ id: 'seconds', value: '' }, { id: 'milliseconds', value: '' }] } };
    }
    fail('INVALID_OPTIONS');
  }
  return { convert, analyze, reverse, imageFromBytes, md5, sha256, randomUuid, MAX_BYTES };
})();

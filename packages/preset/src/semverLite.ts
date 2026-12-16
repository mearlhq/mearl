/**
 * Lightweight SemVer 2.0 parser, range evaluator, and subset checker for Preset/Bundle compatibility.
 * Supports exact versions, prereleases, wildcards (x/X/*), carets (^), tildes (~),
 * comparators (>=, >, <=, <, =), hyphen ranges (a - b), AND (whitespace), and OR (||).
 */

export interface SemverOptions {
  includePrerelease?: boolean;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: readonly (number | string)[];
  raw: string;
}

type ComparatorOp = '' | '=' | '>' | '>=' | '<' | '<=';

interface Comparator {
  op: ComparatorOp;
  version: ParsedSemver | null; // null represents ANY (*)
}

const SEMVER_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

const PARTIAL_RE =
  /^v?(0|[1-9]\d*|[xX*])(?:\.(0|[1-9]\d*|[xX*])(?:\.(0|[1-9]\d*|[xX*])(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?)?)?$/;

const ZERO_PRE: readonly (number | string)[] = [0];

function isWildcard(part: string | undefined): boolean {
  return !part || part === '*' || part === 'x' || part === 'X';
}

function parsePrerelease(pre: string | undefined): readonly (number | string)[] {
  if (!pre) return [];
  return pre.split('.').map(id => {
    if (/^(0|[1-9]\d*)$/.test(id)) {
      const num = Number(id);
      if (Number.isSafeInteger(num)) return num;
    }
    return id;
  });
}

function makeVersion(
  major: number,
  minor: number,
  patch: number,
  prerelease: readonly (number | string)[] = [],
): ParsedSemver {
  const suffix = prerelease.length ? `-${prerelease.join('.')}` : '';
  return { major, minor, patch, prerelease, raw: `${major}.${minor}.${patch}${suffix}` };
}

function parseVersion(input: unknown): ParsedSemver | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (trimmed.length > 256) return null;
  const m = SEMVER_RE.exec(trimmed);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  return makeVersion(major, minor, patch, parsePrerelease(m[4]));
}

function compareCore(a: ParsedSemver, b: ParsedSemver): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

function compareVersions(a: ParsedSemver, b: ParsedSemver): number {
  const core = compareCore(a, b);
  if (core !== 0) return core;
  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;
  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = typeof ai === 'number';
    const bNum = typeof bi === 'number';
    if (aNum && bNum) return (ai as number) - (bi as number);
    if (aNum !== bNum) return aNum ? -1 : 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
}

function expandToken(token: string, includePrerelease: boolean): Comparator[] | null {
  if (token === '*' || token === 'x' || token === 'X') {
    return [{ op: '', version: null }];
  }

  const opMatch = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(token);
  if (!opMatch) return null;
  const rawOp = opMatch[1] ?? '';
  const body = opMatch[2];
  const m = PARTIAL_RE.exec(body);
  if (!m) return null;

  const majW = isWildcard(m[1]);
  const minW = isWildcard(m[2]);
  const patW = isWildcard(m[3]);
  // Reject concrete segments after a wildcard (e.g. 1.x.3, *.1.0)
  if ((majW && m[2] && !minW) || (minW && m[3] && !patW)) return null;

  const maj = majW ? 0 : Number(m[1]);
  const min = minW ? 0 : Number(m[2]);
  const pat = patW ? 0 : Number(m[3]);
  if (!Number.isSafeInteger(maj) || !Number.isSafeInteger(min) || !Number.isSafeInteger(pat)) {
    return null;
  }
  const pre = parsePrerelease(m[4]);
  if (pre.length && (majW || minW || patW)) return null;
  const lowerPre = includePrerelease ? ZERO_PRE : [];

  if (rawOp === '^') {
    if (majW) return [{ op: '', version: null }];
    const lower = makeVersion(maj, min, pat, pre.length ? pre : minW || patW ? lowerPre : []);
    let upper: ParsedSemver;
    if (maj > 0) upper = makeVersion(maj + 1, 0, 0, ZERO_PRE);
    else if (minW) upper = makeVersion(1, 0, 0, ZERO_PRE);
    else if (min > 0) upper = makeVersion(0, min + 1, 0, ZERO_PRE);
    else if (patW) upper = makeVersion(0, 1, 0, ZERO_PRE);
    else upper = makeVersion(0, 0, pat + 1, ZERO_PRE);
    return [
      { op: '>=', version: lower },
      { op: '<', version: upper },
    ];
  }

  if (rawOp === '~') {
    if (majW) return [{ op: '', version: null }];
    const lower = makeVersion(maj, min, pat, pre.length ? pre : minW || patW ? lowerPre : []);
    const upper = minW
      ? makeVersion(maj + 1, 0, 0, ZERO_PRE)
      : makeVersion(maj, min + 1, 0, ZERO_PRE);
    return [
      { op: '>=', version: lower },
      { op: '<', version: upper },
    ];
  }

  if (majW) {
    if (rawOp === '>' || rawOp === '<')
      return [{ op: '<', version: makeVersion(0, 0, 0, ZERO_PRE) }];
    return [{ op: '', version: null }];
  }

  if (minW) {
    if (rawOp === '>') return [{ op: '>=', version: makeVersion(maj + 1, 0, 0, lowerPre) }];
    if (rawOp === '<=') return [{ op: '<', version: makeVersion(maj + 1, 0, 0, ZERO_PRE) }];
    if (rawOp === '<') return [{ op: '<', version: makeVersion(maj, 0, 0, ZERO_PRE) }];
    if (rawOp === '>=') return [{ op: '>=', version: makeVersion(maj, 0, 0, lowerPre) }];
    return [
      { op: '>=', version: makeVersion(maj, 0, 0, lowerPre) },
      { op: '<', version: makeVersion(maj + 1, 0, 0, ZERO_PRE) },
    ];
  }

  if (patW) {
    if (rawOp === '>') return [{ op: '>=', version: makeVersion(maj, min + 1, 0, lowerPre) }];
    if (rawOp === '<=') return [{ op: '<', version: makeVersion(maj, min + 1, 0, ZERO_PRE) }];
    if (rawOp === '<') return [{ op: '<', version: makeVersion(maj, min, 0, ZERO_PRE) }];
    if (rawOp === '>=') return [{ op: '>=', version: makeVersion(maj, min, 0, lowerPre) }];
    return [
      { op: '>=', version: makeVersion(maj, min, 0, lowerPre) },
      { op: '<', version: makeVersion(maj, min + 1, 0, ZERO_PRE) },
    ];
  }

  const v = makeVersion(maj, min, pat, pre);
  return [{ op: (rawOp || '=') as ComparatorOp, version: v }];
}

function parseComparatorSet(rawSet: string, includePrerelease: boolean): Comparator[] | null {
  const trimmed = rawSet.trim();
  if (!trimmed) return [{ op: '', version: null }];

  // Hyphen range: "a - b"
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed);
  if (hyphen) {
    const left = expandToken(`>=${hyphen[1]}`, includePrerelease);
    const right = expandToken(`<=${hyphen[2]}`, includePrerelease);
    if (!left || !right) return null;
    return [...left, ...right];
  }

  // Collapse space between a standalone operator and its version (but reject split operators like "> = 1.0.0")
  const rawTokens = trimmed.split(/\s+/);
  const tokens: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if (/^(>=|<=|>|<|=|\^|~)$/.test(tok)) {
      const next = rawTokens[i + 1];
      if (!next || /^(>=|<=|>|<|=|\^|~)/.test(next)) return null;
      tokens.push(`${tok}${next}`);
      i++;
    } else {
      tokens.push(tok);
    }
  }

  const comparators: Comparator[] = [];
  for (const token of tokens) {
    const expanded = expandToken(token, includePrerelease);
    if (!expanded) return null;
    comparators.push(...expanded);
  }
  return comparators;
}

function parseRange(range: unknown, includePrerelease = false): Comparator[][] | null {
  if (typeof range !== 'string' || range.length > 1024) return null;
  const parts = range.split('||');
  const sets: Comparator[][] = [];
  for (const part of parts) {
    const parsed = parseComparatorSet(part, includePrerelease);
    if (!parsed) return null;
    sets.push(parsed);
  }
  return sets.length ? sets : null;
}

function testComparator(v: ParsedSemver, c: Comparator): boolean {
  if (!c.version) return true;
  const cmp = compareVersions(v, c.version);
  switch (c.op) {
    case '':
    case '=':
      return cmp === 0;
    case '>':
      return cmp > 0;
    case '>=':
      return cmp >= 0;
    case '<':
      return cmp < 0;
    case '<=':
      return cmp <= 0;
  }
}

function testSet(v: ParsedSemver, set: Comparator[], includePrerelease: boolean): boolean {
  for (const c of set) {
    if (!testComparator(v, c)) return false;
  }
  if (v.prerelease.length && !includePrerelease) {
    return set.some(
      c => c.version !== null && c.version.prerelease.length > 0 && compareCore(v, c.version) === 0,
    );
  }
  return true;
}

export function valid(version: unknown): string | null {
  const parsed = parseVersion(version);
  return parsed ? parsed.raw : null;
}

export function validRange(range: unknown, options?: SemverOptions): string | null {
  const parsed = parseRange(range, options?.includePrerelease === true);
  if (!parsed) return null;
  return parsed
    .map(set =>
      set.map(c => (c.version ? `${c.op === '=' ? '' : c.op}${c.version.raw}` : '*')).join(' '),
    )
    .join(' || ');
}

export function satisfies(version: unknown, range: unknown, options?: SemverOptions): boolean {
  const v = parseVersion(version);
  const includePrerelease = options?.includePrerelease === true;
  const sets = parseRange(range, includePrerelease);
  if (!v || !sets) return false;
  return sets.some(set => testSet(v, set, includePrerelease));
}

interface Bounds {
  lower: { version: ParsedSemver; inclusive: boolean } | null;
  upper: { version: ParsedSemver; inclusive: boolean } | null;
  empty: boolean;
}

function setToBounds(set: Comparator[]): Bounds {
  let lower: { version: ParsedSemver; inclusive: boolean } | null = null;
  let upper: { version: ParsedSemver; inclusive: boolean } | null = null;

  for (const c of set) {
    if (!c.version) continue;
    const v = c.version;
    if (c.op === '' || c.op === '=') {
      if (!lower || compareVersions(v, lower.version) > 0) lower = { version: v, inclusive: true };
      if (!upper || compareVersions(v, upper.version) < 0) upper = { version: v, inclusive: true };
    } else if (c.op === '>' || c.op === '>=') {
      const inc = c.op === '>=';
      const cmp = lower ? compareVersions(v, lower.version) : 1;
      if (!lower || cmp > 0 || (cmp === 0 && !inc)) lower = { version: v, inclusive: inc };
    } else if (c.op === '<' || c.op === '<=') {
      const inc = c.op === '<=';
      const cmp = upper ? compareVersions(v, upper.version) : -1;
      if (!upper || cmp < 0 || (cmp === 0 && !inc)) upper = { version: v, inclusive: inc };
    }
  }

  let empty = false;
  if (lower && upper) {
    const cmp = compareVersions(lower.version, upper.version);
    if (cmp > 0 || (cmp === 0 && (!lower.inclusive || !upper.inclusive))) {
      empty = true;
    }
  }
  return { lower, upper, empty };
}

function boundsSubset(
  sub: Bounds,
  subSet: Comparator[],
  dom: Bounds,
  domSet: Comparator[],
  includePrerelease: boolean,
): boolean {
  if (sub.empty) return true;
  if (dom.empty) return false;

  if (dom.lower) {
    if (!sub.lower) return false;
    const cmp = compareVersions(sub.lower.version, dom.lower.version);
    if (cmp < 0 || (cmp === 0 && sub.lower.inclusive && !dom.lower.inclusive)) return false;
  }

  if (dom.upper) {
    if (!sub.upper) return false;
    const cmp = compareVersions(sub.upper.version, dom.upper.version);
    if (cmp > 0 || (cmp === 0 && sub.upper.inclusive && !dom.upper.inclusive)) return false;
  }

  // When includePrerelease is false, any prerelease allowed by subSet must also be allowed by domSet.
  if (!includePrerelease) {
    for (const c of subSet) {
      if (c.version && c.version.prerelease.length && testSet(c.version, subSet, false)) {
        if (!testSet(c.version, domSet, false)) return false;
      }
    }
  }

  return true;
}

export function subset(subRange: unknown, domRange: unknown, options?: SemverOptions): boolean {
  const includePrerelease = options?.includePrerelease === true;
  const subSets = parseRange(subRange, includePrerelease);
  const domSets = parseRange(domRange, includePrerelease);
  if (!subSets || !domSets) return false;
  const domEntries = domSets.map(set => ({ set, bounds: setToBounds(set) }));
  return subSets.every(subSet => {
    const sb = setToBounds(subSet);
    return domEntries.some(dom => boundsSubset(sb, subSet, dom.bounds, dom.set, includePrerelease));
  });
}

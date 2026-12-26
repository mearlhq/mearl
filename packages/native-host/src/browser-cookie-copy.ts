export interface TransferableCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  expires?: number;
  priority?: 'Low' | 'Medium' | 'High';
  sameParty?: boolean;
  sourceScheme?: 'Unset' | 'NonSecure' | 'Secure';
  sourcePort?: number;
  partitionKey?: {
    topLevelSite: string;
    hasCrossSiteAncestor?: boolean;
  };
}

const PUBLIC_TWO_LABEL_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'gov.uk',
  'ac.uk',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'com.hk',
  'com.tw',
  'com.au',
  'com.sg',
  'co.jp',
  'ne.jp',
  'or.jp',
  'co.kr',
  'com.br',
]);

export function normalizeCookieDomain(input: string): string {
  const value = input.trim();
  if (!value) throw new Error('Cookie domain must be a non-empty string');

  let hostname: string;
  try {
    hostname = new URL(value.includes('://') ? value : `https://${value}`).hostname;
  } catch {
    throw new Error(`Invalid cookie domain: ${input}`);
  }
  hostname = hostname.toLowerCase().replace(/^\.+/, '').replace(/\.+$/, '');
  if (
    !hostname ||
    !hostname.includes('.') ||
    PUBLIC_TWO_LABEL_SUFFIXES.has(hostname) ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) ||
    hostname.includes(':')
  ) {
    throw new Error(`Invalid cookie domain: ${input}`);
  }
  return hostname;
}

export function normalizeCookieDomains(inputs: unknown): string[] {
  if (!Array.isArray(inputs)) throw new Error('domains must be an array of domains');
  return [...new Set(inputs.map(value => normalizeCookieDomain(String(value))))];
}

export function cookieMatchesDomain(cookieDomain: string, requestedDomain: string): boolean {
  const cookieHost = cookieDomain.toLowerCase().replace(/^\.+/, '');
  return (
    cookieHost === requestedDomain ||
    cookieHost.endsWith(`.${requestedDomain}`) ||
    requestedDomain.endsWith(`.${cookieHost}`)
  );
}

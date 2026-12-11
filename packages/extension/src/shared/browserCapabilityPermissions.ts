export function browserDomainPermissionError(url: URL): string {
  return `Browser domain permission required: ${url.hostname}`;
}

export function browserHostPermissionError(url: URL): string {
  return `Browser host permission required: ${url.origin}`;
}

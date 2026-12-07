import { CONNECTOR_AUTOSTART_FRAGMENT } from '@mearl/cloud-types';

const CLOUD_CONNECTOR_URL_PATTERN =
  /\b(?!(?:https?|file|data|javascript|chrome):)[a-z][a-z0-9+-]*:\/\/[^\s"']+/i;
const START_COMMAND =
  /^\s*npx\s+(?:(?:--yes|-y|--@mearl:registry=\S+)\s+)*@mearl\/cloud-connector(?:@[\w.-]+)?\s+start\s+(?:(--autostart)\s+)?(?:"([^"]*)"|('(?:[^']|'\\'')*')|([^\s'"]+))(?:\s+(--autostart))?\s*$/;

/** Accept either a connector URL or the full command copied from a cloud Agent. */
export const extractCloudConnectorUrl = (value: string): string => {
  const command = START_COMMAND.exec(value);
  if (command) {
    const [, firstFlag, doubleQuoted, singleQuoted, bare, lastFlag] = command;
    const url = doubleQuoted ?? singleQuoted?.slice(1, -1).replaceAll("'\\''", "'") ?? bare;
    if (url && /^wss?:\/\//i.test(url)) {
      return (firstFlag || lastFlag) && !url.includes('#')
        ? url + CONNECTOR_AUTOSTART_FRAGMENT
        : url;
    }
  }
  const input = value.trim();
  const quoted = /^(["'])(.*)\1$/.exec(input);
  const literal = quoted?.[2] ?? input;
  if (/^wss?:\/\/[^\s"]+$/i.test(literal)) return literal;
  const match = value.match(CLOUD_CONNECTOR_URL_PATTERN);
  return match ? match[0] : value;
};

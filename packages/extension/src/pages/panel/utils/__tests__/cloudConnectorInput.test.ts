import { describe, expect, it } from 'vitest';
import { extractCloudConnectorUrl } from '../cloudConnectorInput';

describe('extractCloudConnectorUrl', () => {
  it.each([
    [
      'npx @mearl/cloud-connector@3.4.8-beta.1 start --autostart "wss://cloud.example.com/ws?token=test"',
      'wss://cloud.example.com/ws?token=test#autostart',
    ],
    [
      'npx @mearl/cloud-connector@3.4.8 start "wss://cloud.example.com/ws?token=test" --autostart',
      'wss://cloud.example.com/ws?token=test#autostart',
    ],
    [
      String.raw`npx @mearl/cloud-connector start --autostart 'wss://cloud.example.com/$path/it'\''s/ws?token=test'`,
      "wss://cloud.example.com/$path/it's/ws?token=test#autostart",
    ],
    [
      '"wss://cloud.example.com/ws?token=test#autostart"',
      'wss://cloud.example.com/ws?token=test#autostart',
    ],
    [
      "wss://cloud.example.com/it's/ws?token=test#autostart",
      "wss://cloud.example.com/it's/ws?token=test#autostart",
    ],
    [
      'npx @mearl/cloud-connector start "wss://cloud.example.com/ws?token=--autostart"',
      'wss://cloud.example.com/ws?token=--autostart',
    ],
    [
      'npx --@mearl:registry=https://registry.npmjs.org @mearl/cloud-connector start "wss://cloud.example.com/ws?token=test"',
      'wss://cloud.example.com/ws?token=test',
    ],
    [
      'npx --@mearl:registry=https://registry.npmjs.org @mearl/cloud-connector start "qoder://pair/abcdefghijklmnop?created=1786729177143"',
      'qoder://pair/abcdefghijklmnop?created=1786729177143',
    ],
    [
      'npx --@mearl:registry=https://registry.npmjs.org @mearl/cloud-connector "qoder://pair/abcdefghijklmnop?created=1786729177143',
      'qoder://pair/abcdefghijklmnop?created=1786729177143',
    ],
    [
      'qoder://pair/abcdefghijklmnop?created=1786729177143',
      'qoder://pair/abcdefghijklmnop?created=1786729177143',
    ],
  ])('extracts a supported URL from %s', (input, expected) => {
    expect(extractCloudConnectorUrl(input)).toBe(expected);
  });

  it('keeps partial input editable until it contains a supported URL', () => {
    expect(extractCloudConnectorUrl('qoder://pa')).toBe('qoder://pa');
  });
});

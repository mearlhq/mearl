import { callHost } from './mearl';

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await callHost('host.clipboard.writeText', { text });
    return true;
  } catch {
    return false;
  }
}

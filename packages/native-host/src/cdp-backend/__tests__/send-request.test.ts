import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prepareBrowserRequest } from '../send-request.js';

describe('prepareBrowserRequest', () => {
  it('prepares exact raw file bytes and content type for Chrome', async () => {
    const bytes = Buffer.from([0, 255, 128, 13, 10]);
    const request = await prepareBrowserRequest({
      url: 'https://api.example.test/upload#fragment',
      method: 'POST',
      withCookies: false,
      params: { size: 'full' },
      bodyFile: { base64: bytes.toString('base64'), contentType: 'application/custom' },
    });

    expect(request.url).toBe('https://api.example.test/upload?size=full');
    expect(request.withCookies).toBe(false);
    expect(request.headers['Content-Type']).toBe('application/custom');
    expect(Buffer.from(request.body!, 'base64')).toEqual(bytes);
  });

  it('prepares multipart fields and binary files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mearl-send-request-'));
    try {
      const filePath = join(directory, 'pixel.png');
      const bytes = Buffer.from([0, 255, 13, 10, 65, 66, 67]);
      await writeFile(filePath, bytes);
      const request = await prepareBrowserRequest({
        url: 'https://api.example.test/upload',
        method: 'POST',
        formData: { folder: '', isPrivate: false },
        files: [{ fieldName: 'file', filePath }],
      });

      const body = Buffer.from(request.body!, 'base64');
      expect(request.headers['Content-Type']).toContain('multipart/form-data; boundary=----mearl-');
      expect(body.includes(bytes)).toBe(true);
      expect(body.toString('latin1')).toContain(
        'Content-Disposition: form-data; name="isPrivate"\r\n\r\nfalse',
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects relative file paths and malformed base64', async () => {
    const fileRequest = { url: 'https://api.example.test/upload', method: 'POST' };
    await expect(
      prepareBrowserRequest({
        ...fileRequest,
        files: [{ fieldName: 'file', filePath: 'relative.png' }],
      }),
    ).rejects.toThrow('filePath must be an absolute path');
    await expect(
      prepareBrowserRequest({
        ...fileRequest,
        files: [{ fieldName: 'file', filename: 'file.txt', base64: 'YQ=' }],
      }),
    ).rejects.toThrow('files[0].base64 must be valid base64');
  });

  it('leaves request cookies under browser control', async () => {
    await expect(
      prepareBrowserRequest({
        url: 'https://api.example.test',
        headers: { cookie: 'test=caller' },
      }),
    ).rejects.toThrow('manages Cookie headers in Chrome');
    await expect(prepareBrowserRequest({ url: 'file:///etc/hosts' })).rejects.toThrow(
      'requires an HTTP(S) URL',
    );
  });
});

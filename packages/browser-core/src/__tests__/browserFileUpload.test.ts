import { describe, expect, it, vi } from 'vitest';
import { setBrowserFileInputFiles } from '../browserFileUpload.js';

describe('CDP file selection', () => {
  it('rejects unreadable paths without assigning files to the application input', async () => {
    const paths = ['/browser/file.txt', '/browser/missing.txt'];
    const send = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'Runtime.evaluate') return { result: { objectId: 'probe' } };
      if (method === 'Runtime.callFunctionOn') {
        return params.objectId === 'application'
          ? { result: { value: 'file' } }
          : { result: { value: 2 } };
      }
      return {};
    });

    await expect(setBrowserFileInputFiles(send, 17, 'application', paths)).rejects.toMatchObject({
      pageActionFailureStage: 'precondition',
      message: expect.stringContaining('could not read the requested file #2'),
    });
    expect(send.mock.calls.filter(([method]) => method === 'DOM.setFileInputFiles')).toEqual([
      ['DOM.setFileInputFiles', { objectId: 'probe', files: paths }],
    ]);
    expect(send).toHaveBeenLastCalledWith('Runtime.releaseObject', { objectId: 'probe' });
  });

  it('lets Chrome enumerate directory inputs through its native selection path', async () => {
    const send = vi.fn(async () => ({ result: { value: 'directory' } }));
    await setBrowserFileInputFiles(send, 17, 'directory-input', ['/browser/folder']);
    expect(send).toHaveBeenLastCalledWith('DOM.setFileInputFiles', {
      objectId: 'directory-input',
      files: ['/browser/folder'],
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('cannot report success if the input was replaced during validation', async () => {
    const paths = ['/browser/file.txt'];
    let checkedInput = false;
    const send = vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'Runtime.evaluate') return { result: { objectId: 'probe' } };
      if (method !== 'Runtime.callFunctionOn') return {};
      if (params.objectId === 'probe') return { result: { value: -1 } };
      const value = checkedInput ? 'invalid-input' : 'file';
      checkedInput = true;
      return { result: { value } };
    });

    await expect(setBrowserFileInputFiles(send, 17, 'application', paths)).rejects.toMatchObject({
      pageActionFailureStage: 'precondition',
      message: expect.stringContaining('connected <input type="file">'),
    });
    expect(send.mock.calls.filter(([method]) => method === 'DOM.setFileInputFiles')).toEqual([
      ['DOM.setFileInputFiles', { objectId: 'probe', files: paths }],
    ]);
  });
});

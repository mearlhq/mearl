import { PageActionPreconditionError } from './pageAct.js';

type SendCommand = (method: string, params: Record<string, unknown>) => Promise<unknown>;

interface RuntimeResult {
  result?: { objectId?: string; value?: unknown };
  exceptionDetails?: unknown;
}

function fileInputKind(this: HTMLInputElement, count: number) {
  if (this.localName !== 'input' || this.type !== 'file' || !this.isConnected)
    return 'invalid-input';
  if (this.webkitdirectory) return 'directory';
  return count > 1 && !this.multiple ? 'single-file' : 'file';
}

function createFileProbe() {
  const probe = document.createElement('input');
  probe.type = 'file';
  probe.multiple = true;
  return probe;
}

async function firstUnreadableFile(this: HTMLInputElement, count: number) {
  if (this.files?.length !== count) return 0;
  for (let index = 0; index < count; index++) {
    const file = this.files[index]!;
    try {
      // A zero-byte slice cannot distinguish a missing file from a real empty file.
      await (file.size === 0 ? file : file.slice(0, 1)).arrayBuffer();
    } catch {
      return index + 1;
    }
  }
  return -1;
}

async function requireFileInput(send: SendCommand, objectId: string, count: number) {
  const { result, exceptionDetails } = (await send('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: fileInputKind.toString(),
    arguments: [{ value: count }],
    returnByValue: true,
  })) as RuntimeResult;
  if (!exceptionDetails && (result?.value === 'file' || result?.value === 'directory'))
    return result.value;
  if (!exceptionDetails && result?.value === 'single-file') {
    throw new PageActionPreconditionError('The file input does not allow multiple files');
  }
  throw new PageActionPreconditionError(
    'page_upload: selector must point to a connected <input type="file"> element.',
  );
}

export async function getBrowserFileUploadContext(
  send: SendCommand,
  frameId?: string,
): Promise<number> {
  if (!frameId) {
    const { frameTree } = (await send('Page.getFrameTree', {})) as {
      frameTree: { frame: { id: string } };
    };
    frameId = frameTree.frame.id;
  }
  const { executionContextId } = (await send('Page.createIsolatedWorld', {
    frameId,
    worldName: 'mearl-page-upload',
  })) as { executionContextId?: number };
  if (executionContextId === undefined) {
    throw new PageActionPreconditionError('Could not prepare browser file validation');
  }
  return executionContextId;
}

/** Check files in Chrome's filesystem before dispatching file selection to the application. */
export async function setBrowserFileInputFiles(
  send: SendCommand,
  contextId: number,
  objectId: string,
  files: string[],
): Promise<void> {
  const kind = await requireFileInput(send, objectId, files.length);
  // Chromium enumerates directory selections asynchronously, including empty directories.
  if (kind === 'file') {
    const { result } = (await send('Runtime.evaluate', {
      expression: `(${createFileProbe.toString()})()`,
      contextId,
    })) as RuntimeResult;
    const probeId = result?.objectId;
    if (!probeId)
      throw new PageActionPreconditionError('Could not prepare browser file validation');
    try {
      // Keep the detached probe out of the application's DOM and JavaScript environment.
      await send('DOM.setFileInputFiles', { objectId: probeId, files });
      const checked = (await send('Runtime.callFunctionOn', {
        objectId: probeId,
        functionDeclaration: firstUnreadableFile.toString(),
        arguments: [{ value: files.length }],
        awaitPromise: true,
        returnByValue: true,
      })) as RuntimeResult;
      const failedFile = checked.result?.value;
      if (checked.exceptionDetails || failedFile !== -1) {
        const file = typeof failedFile === 'number' && failedFile > 0 ? ` #${failedFile}` : '';
        throw new PageActionPreconditionError(
          `The browser could not read the requested file${file}. Use a path available on the browser host.`,
        );
      }
    } finally {
      await send('Runtime.releaseObject', { objectId: probeId }).catch(() => {});
    }
    if ((await requireFileInput(send, objectId, files.length)) !== kind)
      throw new PageActionPreconditionError(
        'The file input selection mode changed during validation',
      );
  }
  await send('DOM.setFileInputFiles', { objectId, files });
}

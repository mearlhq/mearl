import { useCallback, useEffect, useRef, useState } from 'react';
import { requestExtensionService } from '../../../shared/extensionServiceRequest';
import { Button } from '../../options/components/Button';
import { copyToClipboard } from '../utils/clipboard';
import { t } from '../utils/i18n';
import { CopyButton } from './CopyButton';

type Endpoint = { status: 'loading' | 'closed' | 'unavailable' } | { status: 'open'; url: string };
type Operation = 'export_cdp' | 'revoke_cdp' | 'copy';

const CONNECTION_EXAMPLES = [
  ['agent-browser', "agent-browser connect '<URL>'"],
  ['Playwright', "await chromium.connectOverCDP('<URL>')"],
] as const;

async function readEndpoint(): Promise<Endpoint> {
  const { browserAccess } = await requestExtensionService('get_browser_access_url', {});
  return browserAccess ? { status: 'open', url: browserAccess.url } : { status: 'closed' };
}

export function AgentCdpPanel({ agentConnected }: { agentConnected: boolean }) {
  const [endpoint, setEndpoint] = useState<Endpoint>({ status: 'loading' });
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState('');
  const requestGeneration = useRef(0);
  const operationInProgress = useRef(false);
  const connectedView = useRef(false);

  const refresh = useCallback(async () => {
    if (!connectedView.current || operationInProgress.current) return;
    const generation = ++requestGeneration.current;
    try {
      const current = await readEndpoint();
      if (generation === requestGeneration.current) setEndpoint(current);
    } catch {
      if (generation === requestGeneration.current) setEndpoint({ status: 'unavailable' });
    }
  }, []);

  useEffect(() => {
    setEndpoint({ status: 'loading' });
    setError('');
    if (!agentConnected) return;
    connectedView.current = true;
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      connectedView.current = false;
      requestGeneration.current++;
      window.removeEventListener('focus', refresh);
    };
  }, [agentConnected, refresh]);

  const perform = async (next: Operation): Promise<boolean> => {
    if (operationInProgress.current) return false;
    operationInProgress.current = true;
    const generation = ++requestGeneration.current;
    setOperation(next);
    setError('');
    try {
      if (next === 'copy') {
        const current = await readEndpoint();
        if (generation !== requestGeneration.current) return false;
        setEndpoint(current);
        if (current.status !== 'open') return false;
        if (!(await copyToClipboard(current.url))) throw new Error('Clipboard write failed');
        return generation === requestGeneration.current;
      } else if (next === 'export_cdp') {
        const { webSocketUrl } = await requestExtensionService('browser_manage', {
          operation: 'export_cdp',
        });
        if (generation === requestGeneration.current)
          setEndpoint({ status: 'open', url: webSocketUrl });
      } else {
        await requestExtensionService('browser_manage', { operation: 'revoke_cdp' });
        if (generation === requestGeneration.current) setEndpoint({ status: 'closed' });
      }
      return generation === requestGeneration.current;
    } catch {
      if (generation === requestGeneration.current)
        setError(
          next === 'export_cdp'
            ? t('agentCdpExportFailed')
            : next === 'revoke_cdp'
              ? t('agentCdpRevokeFailed')
              : t('agentCdpCopyFailed'),
        );
    } finally {
      operationInProgress.current = false;
      setOperation(null);
      if (generation !== requestGeneration.current) void refresh();
    }
    return false;
  };

  const { status } = endpoint;
  const url = agentConnected && endpoint.status === 'open' ? endpoint.url : null;
  const canToggle = agentConnected && (status === 'closed' || status === 'open');
  const toggling = operation === 'export_cdp' || operation === 'revoke_cdp';
  let statusText = t('agentCdpClosed');
  if (!agentConnected) statusText = t('agentCdpConnectService');
  else if (status === 'loading') statusText = t('agentCdpChecking');
  else if (status === 'open') statusText = t('agentCdpOpen');
  else if (status === 'unavailable') statusText = t('agentCdpUnavailable');

  return (
    <div className="space-y-2.5 text-xs">
      <p className="text-text-secondary">{t('agentCdpDescription')}</p>
      <div className="space-y-2">
        <div className="flex min-h-5 items-center justify-between gap-2">
          <p className="font-medium text-text-primary">{t('agentCdpEndpoint')}</p>
          <div className="flex h-5 shrink-0 items-center">
            {canToggle && (
              <Button
                size="sm"
                type="button"
                className="transition-opacity duration-150 aria-disabled:opacity-50 aria-disabled:delay-150 motion-reduce:transition-none motion-reduce:aria-disabled:opacity-100"
                aria-busy={toggling || undefined}
                aria-disabled={toggling || undefined}
                disabled={operation === 'copy'}
                onKeyDown={event => {
                  if (event.key === 'Enter' && event.repeat) event.preventDefault();
                }}
                onClick={() => void perform(status === 'open' ? 'revoke_cdp' : 'export_cdp')}
              >
                {status === 'open' ? t('agentCdpRevoke') : t('agentCdpExport')}
              </Button>
            )}
            {agentConnected && status === 'unavailable' && (
              <Button
                size="sm"
                type="button"
                onClick={() => {
                  setEndpoint({ status: 'loading' });
                  void refresh();
                }}
              >
                {t('retry')}
              </Button>
            )}
          </div>
        </div>
        <div className="flex min-h-10 items-center justify-between gap-2 rounded border border-border bg-bg-primary px-2.5 py-1.5">
          <p
            className={url ? 'sr-only' : 'min-w-0 flex-1 break-words text-text-secondary'}
            role="status"
          >
            {statusText}
          </p>
          {url && (
            <>
              <code className="min-w-0 flex-1 break-all font-mono text-text-primary">{url}</code>
              <CopyButton
                copy={() => perform('copy')}
                size="sm"
                iconOnly
                disabled={operation !== null}
              />
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="break-words text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <p className="font-medium text-text-primary">{t('agentCdpExamples')}</p>
        <dl className="divide-y divide-border rounded border border-border bg-bg-primary">
          {CONNECTION_EXAMPLES.map(([client, example]) => (
            <div
              key={client}
              className="grid gap-1 px-2.5 py-2 sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-baseline sm:gap-2"
            >
              <dt className="text-2xs font-medium text-text-secondary">{client}</dt>
              <dd className="min-w-0 break-words font-mono text-text-primary">
                <code>{example}</code>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

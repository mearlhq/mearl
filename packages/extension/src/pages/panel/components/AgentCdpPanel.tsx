import { useCallback, useEffect, useRef, useState } from 'react';
import { requestExtensionService } from '../../../shared/extensionServiceRequest';
import { Button } from '../../options/components/Button';
import { copyToClipboard } from '../utils/clipboard';
import { t } from '../utils/i18n';
import { showToast } from '../utils/toast';

type Status = 'loading' | 'closed' | 'open' | 'unavailable';
type Operation = 'export_cdp' | 'revoke_cdp' | 'copy';

export function AgentCdpPanel({ agentConnected }: { agentConnected: boolean }) {
  const [status, setStatus] = useState<Status>('loading');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState('');
  const requestGeneration = useRef(0);
  const operationInProgress = useRef(false);
  const connectedView = useRef(false);

  const refresh = useCallback(async () => {
    if (!connectedView.current || operationInProgress.current) return;
    const generation = ++requestGeneration.current;
    try {
      const { browserAccess } = await requestExtensionService('get_browser_access_url', {});
      if (generation === requestGeneration.current) setStatus(browserAccess ? 'open' : 'closed');
    } catch {
      if (generation === requestGeneration.current) setStatus('unavailable');
    }
  }, []);

  useEffect(() => {
    if (!agentConnected) return;
    connectedView.current = true;
    setStatus('loading');
    setError('');
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      connectedView.current = false;
      requestGeneration.current++;
      window.removeEventListener('focus', refresh);
    };
  }, [agentConnected, refresh]);

  const perform = async (next: Operation) => {
    if (operationInProgress.current) return;
    operationInProgress.current = true;
    const generation = ++requestGeneration.current;
    setOperation(next);
    setError('');
    try {
      if (next === 'copy') {
        const { browserAccess } = await requestExtensionService('get_browser_access_url', {});
        if (generation !== requestGeneration.current) return;
        setStatus(browserAccess ? 'open' : 'closed');
        if (browserAccess) {
          if (!(await copyToClipboard(browserAccess.url)))
            throw new Error('Clipboard write failed');
          showToast(t('agentCdpCopied'), 'success');
        }
      } else {
        await requestExtensionService('browser_manage', { operation: next });
        if (generation === requestGeneration.current)
          setStatus(next === 'export_cdp' ? 'open' : 'closed');
      }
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
  };

  let statusText = t('agentCdpClosed');
  if (!agentConnected) statusText = t('agentCdpConnectService');
  else if (status === 'loading') statusText = t('agentCdpChecking');
  else if (status === 'open') statusText = t('agentCdpOpen');
  else if (status === 'unavailable') statusText = t('agentCdpUnavailable');

  return (
    <div className="space-y-2.5 text-xs">
      <p className="text-text-secondary">{t('agentCdpDescription')}</p>
      <div className="space-y-2">
        <p className="flex min-h-5 items-center font-medium text-text-primary">
          {t('agentCdpEndpoint')}
        </p>
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded border border-border bg-bg-primary px-2.5 py-1.5">
          <p className="min-w-0 flex-1 break-words text-text-secondary" role="status">
            {statusText}
          </p>
          {agentConnected && status === 'closed' && (
            <Button
              size="sm"
              type="button"
              loading={operation === 'export_cdp'}
              onClick={() => void perform('export_cdp')}
            >
              {t('agentCdpExport')}
            </Button>
          )}
          {agentConnected && status === 'open' && (
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                type="button"
                loading={operation === 'copy'}
                disabled={operation === 'revoke_cdp'}
                onClick={() => void perform('copy')}
              >
                {t('agentCdpCopy')}
              </Button>
              <Button
                size="sm"
                type="button"
                loading={operation === 'revoke_cdp'}
                disabled={operation === 'copy'}
                onClick={() => void perform('revoke_cdp')}
              >
                {t('agentCdpRevoke')}
              </Button>
            </div>
          )}
          {agentConnected && status === 'unavailable' && (
            <Button
              size="sm"
              type="button"
              onClick={() => {
                setStatus('loading');
                void refresh();
              }}
            >
              {t('retry')}
            </Button>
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
        <div className="space-y-1 rounded border border-border bg-bg-primary p-2.5 font-mono text-text-primary">
          <code className="block break-words">agent-browser connect &lt;URL&gt;</code>
          <code className="block break-words">chromium.connectOverCDP(url)</code>
        </div>
      </div>
    </div>
  );
}

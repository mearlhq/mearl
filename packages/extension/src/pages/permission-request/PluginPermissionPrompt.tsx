import { Cookie } from 'lucide-react';
import { t } from '../panel/utils/i18n';
import { PermissionPrompt } from './PermissionPrompt';

interface PluginPermissionPromptProps {
  plugin: string;
  title: string;
  permission: string;
  onDecision: (granted: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}

export function PluginPermissionPrompt({
  plugin,
  title,
  permission,
  onDecision,
  onBusyChange,
}: PluginPermissionPromptProps) {
  const displayName = title.trim() || plugin;
  const permissionTitle =
    permission === 'cookies.read' ? t('toolboxPermissionCookiesReadTitle') : permission;
  const permissionDesc =
    permission === 'cookies.read' ? t('toolboxPermissionCookiesReadDesc') : permission;

  return (
    <PermissionPrompt
      title={`${displayName} · ${t('toolboxPermissionsTitle')}`}
      description={permissionDesc}
      allowLabel={t('toolboxPermissionGrant')}
      requestPermission={() => Promise.resolve(true)}
      onDecision={onDecision}
      onBusyChange={onBusyChange}
    >
      <div className="flex items-center gap-2 rounded-lg border border-border bg-bg-secondary px-3 py-2">
        <Cookie className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
        <span className="text-xs font-medium text-text-primary break-all">{permissionTitle}</span>
      </div>
    </PermissionPrompt>
  );
}

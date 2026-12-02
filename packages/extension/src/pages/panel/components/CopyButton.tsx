import { FC, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { t } from '../utils/i18n';
import { copyToClipboard } from '../utils/clipboard';

type CopyButtonProps = {
  onCopy?: () => void;
  iconOnly?: boolean;
  size?: 'sm' | 'md';
  disabled?: boolean;
} & ({ text: string; copy?: never } | { copy: () => Promise<boolean>; text?: never });

export const CopyButton: FC<CopyButtonProps> = ({
  text,
  copy,
  onCopy,
  iconOnly = false,
  size = 'md',
  disabled,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const success = copy ? await copy() : await copyToClipboard(text);
    if (success) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onCopy?.();
    } else if (!copy) {
      console.error('复制失败');
    }
  };

  const iconSize = size === 'sm' ? 12 : 14;

  if (iconOnly) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={handleCopy}
        className="p-1 hover:bg-bg-secondary rounded transition-colors shrink-0 disabled:opacity-50"
        title={t('copy')}
      >
        {copied ? <Check className="w-3 h-3 text-green-500" /> : <Copy className="w-3 h-3" />}
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={handleCopy}
      className="px-2 py-0.5 rounded transition-colors cursor-pointer text-2xs bg-bg-secondary text-text-primary hover:bg-bg-hover min-w-11.25 h-5 flex items-center justify-center disabled:opacity-50"
    >
      {copied ? <Check size={iconSize} className="text-green-500" /> : t('copy')}
    </button>
  );
};

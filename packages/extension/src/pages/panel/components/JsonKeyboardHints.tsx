import { FC, ReactNode, useEffect } from 'react';
import { Command, Keyboard } from 'lucide-react';
import { clsx } from 'clsx';
import { t } from '../utils/i18n';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { KeyboardHint } from './KeyboardHint';

type JsonKeyboardHintsMode = 'tree' | 'code';

interface JsonKeyboardHintsProps {
  storageKey?: string;
  mode?: JsonKeyboardHintsMode;
  compact?: boolean;
  showEnterNavigateHint?: boolean;
  showDiffHint?: boolean;
  showPasteHint?: boolean;
  showUndoHint?: boolean;
  onPaste?: () => void;
  onUndo?: () => void;
  onEnterNavigate?: () => void;
  onDiff?: () => void;
  rightSlot?: ReactNode;
}

export const JsonKeyboardHints: FC<JsonKeyboardHintsProps> = ({
  storageKey = 'json-shortcuts-visible',
  mode = 'tree',
  compact = false,
  showEnterNavigateHint = false,
  showDiffHint = false,
  showPasteHint = true,
  showUndoHint = false,
  onPaste,
  onUndo,
  onEnterNavigate,
  onDiff,
  rightSlot,
}) => {
  const [showShortcuts, setShowShortcuts, shortcutsLoaded] = useLocalStorage(
    storageKey,
    (() => {
      try {
        const cached = window.localStorage.getItem(`mearl.ui.${storageKey}`);
        if (cached === '0') return false;
        if (cached === '1') return true;
      } catch {
        // 忽略存储不可用
      }
      return true;
    })(),
  );

  useEffect(() => {
    if (!shortcutsLoaded) return;
    try {
      window.localStorage.setItem(`mearl.ui.${storageKey}`, showShortcuts ? '1' : '0');
    } catch {
      // 忽略存储不可用
    }
  }, [shortcutsLoaded, showShortcuts, storageKey]);

  const clickableClassName =
    'cursor-pointer hover:bg-bg-hover hover:border-border-hover transition-colors';
  const commandClassName = compact ? 'w-2 h-2' : 'w-2.5 h-2.5';

  const treeHints = (
    <>
      {(showPasteHint || showUndoHint) && (
        <KeyboardHint className={clsx('gap-2', (onPaste || onUndo) && clickableClassName)}>
          {showPasteHint && (
            <span
              className="flex items-center"
              onClick={onPaste}
              role={onPaste ? 'button' : undefined}
            >
              <Command className={commandClassName} />+{t('hintPaste')}
            </span>
          )}
          {showUndoHint && (
            <span
              className="flex items-center"
              onClick={onUndo}
              role={onUndo ? 'button' : undefined}
            >
              <Command className={commandClassName} />+{t('hintUndo')}
            </span>
          )}
        </KeyboardHint>
      )}
      {showEnterNavigateHint && (
        <KeyboardHint
          className={onEnterNavigate ? clickableClassName : undefined}
          onClick={onEnterNavigate}
          role={onEnterNavigate ? 'button' : undefined}
        >
          {t('hintEnterNavigate')}
        </KeyboardHint>
      )}
      {showDiffHint && (
        <KeyboardHint
          className={onDiff ? clickableClassName : undefined}
          onClick={onDiff}
          role={onDiff ? 'button' : undefined}
          title={t('hintDiffTooltip')}
        >
          {t('hintDiff')}
        </KeyboardHint>
      )}
    </>
  );

  const codeHints = (
    <KeyboardHint>
      <Command className={commandClassName} />+{t('hintCodeSearch')}
    </KeyboardHint>
  );

  return (
    <div
      className={clsx(
        'flex w-full items-center justify-between',
        compact ? 'min-h-[calc(1rem+2px)]' : 'min-h-[calc(0.875rem+2px)]',
      )}
    >
      <div
        className={clsx(
          'text-text-secondary/80 flex items-center gap-1',
          compact ? 'text-3xs leading-3' : 'text-2xs leading-2.5',
        )}
      >
        {showShortcuts && (mode === 'tree' ? treeHints : codeHints)}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {rightSlot}
        <button
          onClick={() => setShowShortcuts(!showShortcuts)}
          className="inline-flex items-center justify-center p-0.5 rounded transition-colors cursor-pointer hover:bg-bg-secondary text-text-secondary/60 hover:text-text-secondary"
          title={showShortcuts ? t('hideShortcuts') : t('showShortcuts')}
        >
          <Keyboard className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};

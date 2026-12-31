import { CSSProperties, FC, ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { clsx } from 'clsx';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  onExited?: () => void;
  children: ReactNode;
  size?: 'compact' | 'default' | 'fullscreen';
  contentStyle?: CSSProperties;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  topLayer?: boolean;
}

export const Modal: FC<ModalProps> = ({
  isOpen,
  onClose,
  onExited,
  children,
  size = 'fullscreen',
  contentStyle,
  ariaLabel,
  ariaLabelledBy,
  topLayer = false,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const [shouldRender, setShouldRender] = useState(isOpen);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const exitCallback = useRef(onExited);
  exitCallback.current = onExited;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [shouldRender, topLayer]);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      // 等待 DOM 绘制初始不可见态后再切到可见态，避免进入过渡被跳帧。
      let enterFrame: number | undefined;
      const renderFrame = requestAnimationFrame(() => {
        enterFrame = requestAnimationFrame(() => setIsVisible(true));
      });
      return () => {
        cancelAnimationFrame(renderFrame);
        if (enterFrame !== undefined) cancelAnimationFrame(enterFrame);
      };
    }
    setIsVisible(false);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen || !shouldRender) return;
    const timer = setTimeout(() => {
      setShouldRender(false);
      exitCallback.current?.();
    }, 200);
    return () => clearTimeout(timer);
  }, [isOpen, shouldRender]);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    if (isOpen && !topLayer) {
      document.addEventListener('keydown', handleEscape);
      return () => document.removeEventListener('keydown', handleEscape);
    }
  }, [isOpen, onClose, topLayer]);

  if (!shouldRender) return null;

  const sizeClasses = {
    compact: 'max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] max-w-lg',
    default: 'max-w-2xl w-full mx-4',
    fullscreen: 'w-full h-full md:w-[90%] md:h-[90%]',
  }[size];
  const panelMotion = clsx(
    'transition-[opacity,scale] duration-200 motion-reduce:transition-none',
    isVisible ? 'opacity-100 scale-100' : 'opacity-0 scale-95',
  );

  if (topLayer) {
    return (
      <dialog
        ref={dialogRef}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        className={clsx(
          'fixed inset-0 m-auto max-h-none max-w-none flex-col bg-bg-primary text-text-primary shadow-2xl open:flex',
          'backdrop:transition-colors backdrop:duration-200 motion-reduce:backdrop:transition-none',
          isVisible ? 'backdrop:bg-black/50' : 'backdrop:bg-transparent',
          sizeClasses,
          panelMotion,
        )}
        style={contentStyle}
        onCancel={event => {
          event.preventDefault();
          if (isOpen) onClose();
        }}
        onKeyDown={event => {
          if (event.key === 'Escape') event.stopPropagation();
        }}
      >
        {children}
      </dialog>
    );
  }

  const backdrop = (
    <div
      className={clsx(
        'fixed inset-0 z-50 mb-0 flex items-center justify-center transition-colors duration-200 motion-reduce:transition-none',
        isVisible ? 'bg-black/50' : 'bg-black/0',
      )}
      onClick={onClose}
      onContextMenu={event => event.stopPropagation()}
    >
      <div
        role={ariaLabel || ariaLabelledBy ? 'dialog' : undefined}
        aria-modal={ariaLabel || ariaLabelledBy ? true : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        className={clsx(
          size === 'fullscreen' ? 'md:rounded-lg' : 'rounded-lg',
          'shadow-2xl flex flex-col bg-bg-primary',
          panelMotion,
          sizeClasses,
        )}
        style={contentStyle}
        onClick={e => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );

  return typeof document !== 'undefined' && document.body
    ? createPortal(backdrop, document.body)
    : backdrop;
};

interface ModalHeaderProps {
  title: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
}

export const ModalHeader: FC<ModalHeaderProps> = ({ title, onClose, actions }) => {
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1 border-b border-border bg-toolbar min-h-8">
      <h2 className="min-w-0 font-medium text-xs text-text-primary">{title}</h2>
      <div className="flex shrink-0 items-center gap-2 min-h-5">
        {actions}
        <button
          onClick={onClose}
          className="transition-colors cursor-pointer text-text-secondary hover:text-text-primary"
          title="Close (ESC)"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

interface ModalContentProps {
  children: ReactNode;
}

export const ModalContent: FC<ModalContentProps> = ({ children }) => {
  return <div className="flex-1 overflow-y-auto p-3 bg-bg-secondary flex flex-col">{children}</div>;
};

interface ModalFooterProps {
  children: ReactNode;
}

export const ModalFooter: FC<ModalFooterProps> = ({ children }) => {
  return (
    <div className="border-t border-toolbar-border bg-toolbar text-text-secondary p-1 flex items-center justify-between">
      {children}
    </div>
  );
};

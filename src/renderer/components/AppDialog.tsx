import { useEffect, useRef } from 'react';
import clsx from 'clsx';
import { createPortal } from 'react-dom';
import { useAnimatedPresence } from '../utils/use-mounted-enter';

export type AppDialogButtonVariant = 'primary' | 'danger' | 'ghost';

export interface AppDialogButton {
  value: string;
  label: string;
  variant?: AppDialogButtonVariant;
}

export interface AppDialogOptions {
  title: string;
  message: string;
  detail?: string;
  buttons: AppDialogButton[];
  cancelValue?: string;
  onResolve: (value: string) => void;
}

interface AppDialogProps {
  open?: boolean;
  title?: string;
  message?: string;
  detail?: string;
  buttons?: AppDialogButton[];
  cancelValue?: string;
  onResolve: (value: string) => void;
}

interface DialogSnapshot {
  title: string;
  message: string;
  detail?: string;
  buttons: AppDialogButton[];
  cancelValue?: string;
}

export default function AppDialog({
  open = true,
  title,
  message,
  detail,
  buttons,
  cancelValue,
  onResolve,
}: AppDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const snapshotRef = useRef<DialogSnapshot | null>(null);

  if (open && title !== undefined && message !== undefined && buttons) {
    snapshotRef.current = { title, message, detail, buttons, cancelValue };
  }

  const { mounted, entering, closing } = useAnimatedPresence(open, 180);

  useEffect(() => {
    if (!open) {
      return;
    }

    const preferred = dialogRef.current?.querySelector<HTMLButtonElement>(
      '.app-dialog__button.is-primary, .app-dialog__button.is-danger, .app-dialog__button',
    );
    preferred?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && cancelValue) {
        event.preventDefault();
        event.stopPropagation();
        onResolve(cancelValue);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [cancelValue, onResolve, open]);

  const current = snapshotRef.current;
  if (!mounted || !current) {
    return null;
  }

  return createPortal(
    <div
      aria-hidden={closing || undefined}
      className={clsx('app-dialog-overlay', entering && 'is-entering', closing && 'is-closing')}
      ref={dialogRef}
    >
      <section
        aria-label={current.title}
        aria-modal="true"
        className={clsx('app-dialog', entering && 'is-entering', closing && 'is-closing')}
        role="alertdialog"
      >
        <h2 className="app-dialog__title">{current.title}</h2>
        <p className="app-dialog__message">{current.message}</p>
        {current.detail ? <p className="app-dialog__detail">{current.detail}</p> : null}
        <div className="app-dialog__actions">
          {current.buttons.map((button) => (
            <button
              className={clsx(
                'app-dialog__button',
                button.variant === 'danger' && 'is-danger',
                button.variant === 'primary' && 'is-primary',
                (!button.variant || button.variant === 'ghost') && 'is-ghost',
              )}
              key={button.value}
              onClick={() => {
                if (!closing) {
                  onResolve(button.value);
                }
              }}
              type="button"
            >
              {button.label}
            </button>
          ))}
        </div>
      </section>
    </div>,
    document.body,
  );
}

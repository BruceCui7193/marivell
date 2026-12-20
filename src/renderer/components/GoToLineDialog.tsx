import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { translate, useAppLanguage } from '../i18n';
import { useAnimatedPresence } from '../utils/use-mounted-enter';

interface GoToLineDialogProps {
  open?: boolean;
  defaultValue: string;
  onCancel: () => void;
  onSubmit: (line: number) => void;
}

export default function GoToLineDialog({
  open = true,
  defaultValue,
  onCancel,
  onSubmit,
}: GoToLineDialogProps) {
  useAppLanguage();
  const [value, setValue] = useState(defaultValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { mounted, entering, closing } = useAnimatedPresence(open, 180);

  useEffect(() => {
    if (!open) {
      return;
    }
    setValue(defaultValue);
    inputRef.current?.focus();
    inputRef.current?.select();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [defaultValue, onCancel, open]);

  if (!mounted) {
    return null;
  }

  const submit = () => {
    if (closing) {
      return;
    }
    const parsed = Number.parseInt(value, 10);
    if (!Number.isNaN(parsed)) {
      onSubmit(Math.max(1, parsed));
    }
  };

  return createPortal(
    <div
      aria-hidden={closing || undefined}
      className={clsx('app-dialog-overlay', entering && 'is-entering', closing && 'is-closing')}
      onMouseDown={(event) => {
        if (!closing && event.target === event.currentTarget) {
          onCancel();
        }
      }}
    >
      <section
        aria-label={translate('goToLineTitle')}
        aria-modal="true"
        className={clsx('app-dialog', entering && 'is-entering', closing && 'is-closing')}
        role="dialog"
      >
        <h2 className="app-dialog__title">{translate('goToLineTitle')}</h2>
        <p className="app-dialog__message">{translate('goToLineMessage')}</p>
        <input
          className="app-dialog__input"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
          ref={inputRef}
          spellCheck={false}
          type="text"
          value={value}
        />
        <div className="app-dialog__actions">
          <button
            className="app-dialog__button"
            onClick={() => {
              if (!closing) {
                onCancel();
              }
            }}
            type="button"
          >
            {translate('cancel')}
          </button>
          <button className="app-dialog__button is-primary" onClick={submit} type="button">
            {translate('jump')}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

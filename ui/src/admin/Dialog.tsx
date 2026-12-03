import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * A modal `<dialog>`: the browser keeps focus inside it, closes only the top
 * one on Escape and gives focus back. `onClosed` runs once its closing
 * transition has ended, which is when the caller stops rendering it.
 */
export function Dialog({
  className,
  label,
  onClosed,
  children,
}: {
  className: string;
  label: string;
  onClosed: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  const close = () => ref.current?.close();

  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      // The content fills the dialog, so a click on the dialog itself is on its backdrop.
      onClick={(e) => e.target === e.currentTarget && close()}
      onClose={(e) => {
        const leaving = e.currentTarget.getAnimations();
        void Promise.allSettled(leaving.map((a) => a.finished)).then(onClosed);
      }}
    >
      <div className="dialog-body">{children(close)}</div>
    </dialog>
  );
}

/** Asks before something that can't be undone. `run` answers what went wrong, or null when it worked. */
export function ConfirmDialog({
  title,
  confirm,
  busy: busyLabel,
  cancel,
  run,
  onClosed,
  children,
}: {
  title: string;
  confirm: string;
  busy: string;
  cancel: string;
  run: () => Promise<string | null>;
  onClosed: () => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(close: () => void) {
    setBusy(true);
    setError(null);
    const problem = await run();
    setBusy(false);
    if (problem) setError(problem);
    else close();
  }

  return (
    <Dialog className="confirm" label={title} onClosed={onClosed}>
      {(close) => (
        <>
          <h2>{title}</h2>
          {children}
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          <div className="confirm-actions">
            <button className="button ghost" onClick={close} autoFocus>
              {cancel}
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() => void submit(close)}
            >
              {busy ? busyLabel : confirm}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

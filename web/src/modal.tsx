import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** Native top-layer modality makes the rest of the document inert, including
 * a running game iframe. Escape is an explicit dismissal request, never an
 * approval. Preserve the invoking element across StrictMode and nested modals. */
export function Modal({ label, variant = 'dialog', onDismiss, children }: {
  label: string;
  variant?: 'dialog' | 'palette';
  onDismiss?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pointerOutside = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    const preferred = dialog.querySelector<HTMLElement>('[data-initial-focus]:not(:disabled)');
    preferred?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  // Replacing a wallet step may remove the currently focused control. Give a
  // keyboard user a safe way to continue without focusing an approval button.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog?.open || !dialog.matches(':modal') || dialog.contains(document.activeElement)) return;
    const preferred = dialog.querySelector<HTMLElement>('[data-initial-focus]:not(:disabled)');
    (preferred ?? dialog).focus({ preventScroll: true });
  });

  return <dialog ref={ref} className={`modal-layer modal-${variant}`} aria-label={label}
    onCancel={(event) => { event.preventDefault(); onDismiss?.(); }}
    onKeyDown={(event) => {
      if (event.key !== 'Tab') return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]')]
        .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible');
      const first = controls[0], last = controls.at(-1), active = document.activeElement;
      if (!first || !last) { event.preventDefault(); event.currentTarget.focus(); }
      else if (event.shiftKey && (active === first || active === event.currentTarget)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (active === last || active === event.currentTarget)) { event.preventDefault(); first.focus(); }
    }}
    onPointerDown={(event) => { pointerOutside.current = event.target === event.currentTarget; }}
    onClick={(event) => {
      if (variant === 'palette' && pointerOutside.current && event.target === event.currentTarget) onDismiss?.();
      pointerOutside.current = false;
    }}>{children}</dialog>;
}

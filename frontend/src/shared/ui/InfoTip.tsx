import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Info } from 'lucide-react';

/**
 * A small "i" button that shows an explanation only when clicked.
 * The note floats above the page (fixed position), so it never moves the layout or gets clipped by a dialog.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const width = panel.current?.offsetWidth ?? 0, tall = panel.current?.offsetHeight ?? 0;
    const left = Math.max(12, Math.min(r.left + r.width / 2 - width / 2, window.innerWidth - width - 12));
    const below = r.bottom + 6;
    const top = below + tall > window.innerHeight - 12 && r.top - tall - 6 > 12 ? r.top - tall - 6 : below;
    setStyle({ left, top });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const outside = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); button.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return <span className="info-tip">
    <button ref={button} type="button" className="info-tip-button" aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => { setStyle(undefined); setOpen(o => !o); }}><Info size={14} aria-hidden="true" /></button>
    {open && <div ref={panel} id={id} role="note" className="info-tip-panel" style={style ?? { visibility: 'hidden' }}>{children}</div>}
  </span>;
}

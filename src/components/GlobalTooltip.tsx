import { useEffect, useState } from 'react';

interface TooltipState {
  text: string;
  x: number;
  y: number;
  placement: 'top' | 'bottom';
}

export function GlobalTooltip() {
  const [tip, setTip] = useState<TooltipState | null>(null);

  useEffect(() => {
    let activeEl: Element | null = null;

    const showFor = (el: Element) => {
      const text = el.getAttribute('data-tip')?.trim();
      if (!text) {
        setTip(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setTip(null);
        return;
      }

      const preferred = el.getAttribute('data-tip-pos');
      const placement: 'top' | 'bottom' =
        preferred === 'bottom' || (preferred !== 'top' && rect.top < 40) ? 'bottom' : 'top';

      const vw = window.innerWidth;
      const centerX = Math.min(Math.max(rect.left + rect.width / 2, 64), vw - 64);
      const y = placement === 'top' ? rect.top - 7 : rect.bottom + 7;

      activeEl = el;
      setTip({ text, x: centerX, y, placement });
    };

    const handlePointerOver = (e: Event) => {
      const target = e.target instanceof Element ? e.target.closest('[data-tip]') : null;
      if (!target) {
        if (activeEl) {
          activeEl = null;
          setTip(null);
        }
        return;
      }
      if (target !== activeEl) {
        showFor(target);
      }
    };

    const handlePointerOut = (e: MouseEvent) => {
      if (!activeEl) return;
      const related =
        e.relatedTarget instanceof Element ? e.relatedTarget.closest('[data-tip]') : null;
      if (related !== activeEl) {
        activeEl = null;
        setTip(null);
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target instanceof Element ? e.target.closest('[data-tip]') : null;
      if (target) showFor(target);
    };

    const handleHide = () => {
      activeEl = null;
      setTip(null);
    };

    document.addEventListener('mouseover', handlePointerOver, true);
    document.addEventListener('mouseout', handlePointerOut, true);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleHide, true);
    document.addEventListener('pointerdown', handleHide, true);
    window.addEventListener('scroll', handleHide, true);
    window.addEventListener('resize', handleHide);

    return () => {
      document.removeEventListener('mouseover', handlePointerOver, true);
      document.removeEventListener('mouseout', handlePointerOut, true);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleHide, true);
      document.removeEventListener('pointerdown', handleHide, true);
      window.removeEventListener('scroll', handleHide, true);
      window.removeEventListener('resize', handleHide);
    };
  }, []);

  if (!tip) return null;

  return (
    <div
      role="tooltip"
      style={{
        left: tip.x,
        top: tip.y,
        transform:
          tip.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
      }}
      className="pointer-events-none fixed z-[120] max-w-[260px] truncate rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 font-sans text-[11px] font-medium text-white shadow-md dark:border-zinc-700 dark:bg-zinc-100 dark:text-zinc-900"
    >
      {tip.text}
    </div>
  );
}

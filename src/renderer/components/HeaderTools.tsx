import { useEffect, useRef, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { LanguagePreference } from '../language';

const label = {
  de: 'Schnelleinstellungen', en: 'Quick settings', fr: 'Réglages rapides',
  'zh-CN': '快捷设置', ru: 'Быстрые настройки',
};

export function HeaderTools({ language, active, children }: {
  language: LanguagePreference; active: boolean; children: ReactNode;
}) {
  if (!active) return children;
  // The header follows the visual order on narrow windows. Chromium skips the summary there unless the details element has its own box around it.
  return <div><ToolbarMenu className="header-tools" listClassName="header-tools-list" label={label[language]}
    summary={<SlidersHorizontal size={17} aria-hidden />}>{children}</ToolbarMenu></div>;
}

export function ToolbarMenu({ className, listClassName, label, summary, children }: {
  className: string; listClassName: string; label?: string; summary: ReactNode; children: ReactNode;
}) {
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    const dismiss = (e: Event) => {
      if (node.open && !node.contains(e.target as Node)) node.open = false;
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);
  return <details ref={panel} className={className} onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary className={label ? 'icon-button' : undefined} aria-label={label} title={label}>{summary}</summary>
    <div className={listClassName} onClick={event => {
      if ((event.target as Element).closest('button') && panel.current?.open) {
        panel.current.open = false;
        panel.current.querySelector('summary')?.focus();
      }
    }}>{children}</div>
  </details>;
}

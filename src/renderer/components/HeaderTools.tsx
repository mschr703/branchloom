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
  }, [active]);
  if (!active) return children;
  return <details ref={panel} className="header-tools" onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary className="icon-button" aria-label={label[language]} title={label[language]}>
      <SlidersHorizontal size={17} aria-hidden />
    </summary>
    <div className="header-tools-list" onClick={event => {
      if ((event.target as Element).closest('button') && panel.current?.open) {
        panel.current.open = false;
        panel.current.querySelector('summary')?.focus();
      }
    }}>{children}</div>
  </details>;
}

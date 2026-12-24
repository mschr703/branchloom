import { SquareKanban, Table2 } from 'lucide-react';
import { boardLabels } from '../board-language';
import type { BoardLayout } from '../board-view-preference';
import type { LanguagePreference } from '../language';
import '../board-layout-switch.css';

export function BoardLayoutSwitch({ value, onChange, language = 'de', saving = false }: {
  value: BoardLayout; onChange(layout: BoardLayout): void; language?: LanguagePreference; saving?: boolean;
}) {
  const t = boardLabels(language);
  return <div className="board-layout-switch" role="group" aria-label={t('layout')} aria-busy={saving || undefined} title={saving ? t('saving') : undefined}>
    <button type="button" disabled={saving} aria-pressed={value === 'kanban'} onClick={() => onChange('kanban')}><SquareKanban size={15} aria-hidden />{t('kanban')}</button>
    <button type="button" disabled={saving} aria-pressed={value === 'table'} onClick={() => onChange('table')}><Table2 size={15} aria-hidden />{t('table')}</button>
  </div>;
}

import { boardLabels } from '../board-language';
import type { BoardLayout } from '../board-view-preference';
import type { LanguagePreference } from '../language';
import '../board-layout-switch.css';

export function BoardLayoutSwitch({ value, onChange, language = 'de', saving = false }: {
  value: BoardLayout; onChange(layout: BoardLayout): void; language?: LanguagePreference; saving?: boolean;
}) {
  const t = boardLabels(language);
  return <div className="board-layout-switch" role="group" aria-label={t('layout')} aria-busy={saving || undefined} title={saving ? t('saving') : undefined}>
    <span className="board-layout-label" aria-hidden="true">{t('view')}</span>
    <button type="button" disabled={saving} aria-pressed={value === 'kanban'} onClick={() => onChange('kanban')}>{t('kanban')}</button>
    <button type="button" disabled={saving} aria-pressed={value === 'table'} onClick={() => onChange('table')}>{t('table')}</button>
  </div>;
}

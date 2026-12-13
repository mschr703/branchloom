import type { BoardLayout } from '../board-view-preference';
import type { LanguagePreference } from '../language';
import '../board-layout-switch.css';

export function BoardLayoutSwitch({ value, onChange, language = 'de' }: {
  value: BoardLayout; onChange(layout: BoardLayout): void; language?: LanguagePreference;
}) {
  const english = language === 'en';
  return <div className="board-layout-switch" role="group" aria-label={english ? 'Board layout' : 'Boarddarstellung'}>
    <span className="board-layout-label" aria-hidden="true">{english ? 'View' : 'Ansicht'}</span>
    <button type="button" aria-pressed={value === 'kanban'} onClick={() => onChange('kanban')}>Kanban</button>
    <button type="button" aria-pressed={value === 'table'} onClick={() => onChange('table')}>{english ? 'Table' : 'Tabelle'}</button>
  </div>;
}

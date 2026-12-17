import './project-view-tabs.css';
import type { LanguagePreference } from '../language';
import { viewName } from '../project-views';
import { useUiLanguage } from '../ui-language';

export type PlanningView = 'board' | 'ideas' | 'workflows';

const views: PlanningView[] = ['board', 'ideas', 'workflows'];
const labels: Record<LanguagePreference, string> = {
  de: 'Projektansichten', en: 'Project views', fr: 'Vues du projet', 'zh-CN': '项目视图', ru: 'Разделы проекта',
};

export function ProjectViewTabs({ active, onNavigate, disabled = false, language: preference }: {
  active: PlanningView;
  onNavigate: (view: PlanningView) => void;
  disabled?: boolean;
  language?: LanguagePreference;
}) {
  const current = useUiLanguage();
  const language = preference ?? current;
  return <div className="planning-view-tabs-row">
    <nav className="board-view-tabs project-view-tabs" data-planning-view={active} aria-label={labels[language]}>
      {views.map((view) => view === active
        ? <span className="is-active" aria-current="page" key={view}>{viewName(view, language)}</span>
        : <button type="button" key={view} disabled={disabled} onClick={() => onNavigate(view)}>{viewName(view, language)}</button>)}
    </nav>
  </div>;
}

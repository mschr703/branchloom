import type { LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import { historyViews, navigationDestination, viewName, type View } from '../project-views';
import './project-history.css';

const overview = { de: 'Übersicht', en: 'Overview', fr: 'Vue d’ensemble', 'zh-CN': '概览', ru: 'Обзор' };

export function ProjectHistoryNavigation({ view, language, onView, cardId, onClearCard }: {
  view: View; language: LanguagePreference; onView: (view: View) => void;
  cardId?: string; onClearCard?: () => void;
}) {
  if (navigationDestination(view) !== 'changelog') return null;
  return <nav className="project-history-nav" aria-label={viewName('changelog', language)}>
    {historyViews.map(id => <button key={id} type="button" data-history-view={id}
      aria-current={id === view ? 'page' : undefined} onClick={() => { if (id !== view) onView(id); }}>
      {id === 'changelog' ? overview[language] : viewName(id, language)}
    </button>)}
    {cardId && onClearCard && <button className="history-card-filter" type="button" onClick={onClearCard}>
      #{cardId.slice(0, 6)} · {boardLabels(language)('allCards')}
    </button>}
  </nav>;
}

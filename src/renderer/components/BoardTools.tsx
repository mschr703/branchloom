import { MoreHorizontal, UsersRound, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { boardCount, boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { cardTrashText } from './card-trash-language';
import './board-tools.css';

const text = {
  de: { reset: 'Alle Filter zurücksetzen', hints: 'Hinweise' },
  en: { reset: 'Clear all filters', hints: 'Notices' },
  fr: { reset: 'Effacer tous les filtres', hints: 'Signalements' },
  'zh-CN': { reset: '清除所有筛选条件', hints: '提示' },
  ru: { reset: 'Сбросить все фильтры', hints: 'Уведомления' },
};

export const boardNoticesLabel = (language: LanguagePreference) => text[language].hints;

export function BoardTools({ language, team, status, statusLabel, pendingArchive, pendingTrash, children }: {
  language: LanguagePreference; team?: boolean; status?: ReactNode; statusLabel?: string; pendingArchive?: boolean; pendingTrash?: boolean; children: ReactNode;
}) {
  const t = boardLabels(language);
  const label = statusLabel ?? (team ? t('team') : t('moreActions'));
  return <details className={'board-more-tools' + (team ? ' board-team-tools' : status ? ' board-status-tools' : '')}
    onBlur={event => {
      if (event.currentTarget.contains(event.relatedTarget) || event.currentTarget.querySelector('dialog[open]')) return;
      event.currentTarget.open = false;
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open ||
        (event.target as Element).closest('dialog, details') !== event.currentTarget) return;
      event.stopPropagation();
      event.preventDefault();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }}>
    <summary title={label}>
      {status ?? (team ? <><UsersRound size={16} aria-hidden />{label}</>
        : <><MoreHorizontal size={17} aria-hidden /><span className="sr-only">{label}</span></>)}
      {(pendingArchive || pendingTrash) && <span className="board-archive-pending">
        {[pendingArchive && t('archive'), pendingTrash && cardTrashText[language].label].filter(Boolean).join(', ')} · {t('reviewNeeded')}</span>}
    </summary>
    <div className="board-more-tools-content">{children}</div>
  </details>;
}

export function ResetBoardFilters({ language, count, labels, reset }: {
  language: LanguagePreference; count: number; labels: string[]; reset: () => void;
}) {
  const detail = labels.filter(Boolean).join(' · ');
  const action = text[language].reset;
  return <span className="board-filter-count board-active-filters">
    <span role="status" aria-live="polite">{boardCount(language, 'matches', count)}</span>
    {detail && <bdi title={detail}>{detail}</bdi>}
    <button type="button" className="icon-button" aria-label={action} title={action} onClick={reset}><X size={15} aria-hidden /></button>
  </span>;
}

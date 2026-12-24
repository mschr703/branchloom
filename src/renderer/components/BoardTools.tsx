import { MoreHorizontal, UsersRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { cardTrashText } from './card-trash-language';
import './board-tools.css';

const notices: Record<LanguagePreference, string> = { de: 'Hinweise', en: 'Notices', fr: 'Signalements', 'zh-CN': '提示', ru: 'Уведомления' };

export const boardNoticesLabel = (language: LanguagePreference) => notices[language];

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

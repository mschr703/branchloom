import { Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { Column, ProjectSnapshot, Session } from '../../shared/types';
import { boardLabels } from '../board-language';
import { languageLocale, type LanguagePreference } from '../language';
import { PhaseRulesSettings } from './PhaseRules';
import type { Mutate } from './shared';
import './column-settings-sheet.css';

interface Props {
  language?: LanguagePreference;
  column: Column;
  snapshot: ProjectSnapshot;
  mutate: Mutate;
  onSelectCard: (cardId: string) => void;
  children: ReactNode;
}

/** Agent, rules and sessions of one column of this device. Every choice is saved at once. */
export function ColumnFlowSettings({ language = 'de', column, snapshot, mutate, onSelectCard, children }: Props) {
  const t = boardLabels(language);
  const sessionState: Record<Session['state'], string> = {
    running: t('running'), exited: t('exited'), failed: t('failedState'), stopped: t('stoppedState'),
  };
  const sessions = useMemo(() => {
    const cardIds = new Set(snapshot.cards.filter((card) => card.columnId === column.id).map((card) => card.id));
    return snapshot.sessions.filter((session) => cardIds.has(session.cardId)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [snapshot.cards, snapshot.sessions, column.id]);

  return <>
    <section className="column-settings-section" aria-label={t('agent')}>{children}</section>
    <PhaseRulesSettings key={column.id} language={language} column={column} snapshot={snapshot} mutate={mutate} />
    {sessions.length > 0 && <section className="column-settings-section" aria-labelledby="column-sessions-title"><h3 id="column-sessions-title">{t('sessionCards')} <span>{sessions.length}</span></h3><ul className="column-settings-sessions">{sessions.slice(0, 5).map((session) => { const card = snapshot.cards.find((item) => item.id === session.cardId); return <li key={session.id}><button type="button" onClick={() => onSelectCard(session.cardId)}>{card?.title ?? t('card')}<small>{sessionState[session.state]} · {new Date(session.startedAt).toLocaleDateString(languageLocale(language))}</small></button></li>; })}</ul>{sessions.length > 5 ? <p>{t('sessionLimit')}</p> : null}</section>}
  </>;
}

/** Removing a column asks once and cannot be undone, so it stands apart from the fields that wait for the review. */
export function ColumnRemoval({ language = 'de', column, mutate, deleteReason }: Pick<Props, 'language' | 'column' | 'mutate'> & { deleteReason: string }) {
  const t = boardLabels(language);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function deleteColumn() {
    if (busy || deleteReason) return;
    setBusy(true);
    try { await mutate(() => window.studio.deleteColumn(column.id)); }
    finally { setBusy(false); }
  }

  return <div className="column-settings-danger">{confirmDelete
    ? <div className="column-settings-confirm"><strong>{t('deleteConfirm', column.name)}</strong><button className="danger-button small" type="button" disabled={busy || Boolean(deleteReason)} onClick={() => void deleteColumn()}>{t('deleteColumn')}</button><button className="secondary-button small" type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>{t('cancel')}</button></div>
    : <button className="secondary-button small" type="button" disabled={busy || Boolean(deleteReason)} aria-label={t('deleteNamed', column.name)} title={deleteReason || t('deleteEmpty')} onClick={() => setConfirmDelete(true)}><Trash2 size={15} /> {t('deleteColumn')}</button>}
    {deleteReason && <p>{deleteReason}</p>}</div>;
}

import { Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { Column, ProjectSnapshot, Session } from '../../shared/types';
import { boardLabels } from '../board-language';
import { languageLocale, type LanguagePreference } from '../language';
import { AgentIdentity } from './AgentIdentity';
import type { Mutate } from './shared';
import './column-settings-sheet.css';

interface Props {
  language?: LanguagePreference;
  column: Column;
  snapshot: ProjectSnapshot;
  mutate: Mutate;
  onSelectCard: (cardId: string) => void;
  deleteReason: string;
  children: ReactNode;
}

/** Agent, automatic start, sessions and removal of one column of this device. Every step is saved at once. */
export function ColumnFlowSettings({ language = 'de', column, snapshot, mutate, onSelectCard, deleteReason, children }: Props) {
  const t = boardLabels(language);
  const sessionState: Record<Session['state'], string> = {
    running: t('running'), exited: t('exited'), failed: t('failedState'), stopped: t('stoppedState'),
  };
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const agent = snapshot.agents.find((item) => item.id === column.agentId);
  const sessions = useMemo(() => {
    const cardIds = new Set(snapshot.cards.filter((card) => card.columnId === column.id).map((card) => card.id));
    return snapshot.sessions.filter((session) => cardIds.has(session.cardId)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [snapshot.cards, snapshot.sessions, column.id]);

  async function deleteColumn() {
    if (busy || deleteReason) return;
    setBusy(true);
    try { await mutate(() => window.studio.deleteColumn(column.id)); }
    finally { setBusy(false); }
  }

  return <>
    <section className="column-settings-section" aria-labelledby="column-agent-title"><h3 id="column-agent-title">{t('agent')}</h3><p>{agent ? <><AgentIdentity agent={agent} /> · {column.autoStart ? t('automatic') : t('manualMode')}</> : t('noAgentYet')}</p>{children}</section>
    <section className="column-settings-section" aria-labelledby="column-automation-title"><h3 id="column-automation-title">{t('automation')}</h3><label className="column-settings-switch"><input type="checkbox" checked={column.autoStart} disabled={!column.agentId || busy} onChange={(event) => void mutate(() => window.studio.updateColumn({ id: column.id, autoStart: event.target.checked }))} /> {t('autoOnMove')}</label><p>{t('autoInfo')}</p></section>
    <section className="column-settings-section" aria-labelledby="column-sessions-title"><h3 id="column-sessions-title">{t('sessionCards')} <span>{sessions.length}</span></h3>{sessions.length ? <ul className="column-settings-sessions">{sessions.slice(0, 5).map((session) => { const card = snapshot.cards.find((item) => item.id === session.cardId); return <li key={session.id}><button type="button" onClick={() => onSelectCard(session.cardId)}>{card?.title ?? t('card')}<small>{sessionState[session.state]} · {new Date(session.startedAt).toLocaleDateString(languageLocale(language))}</small></button></li>; })}</ul> : <p>{t('emptySessions')}</p>}{sessions.length > 5 ? <p>{t('sessionLimit')}</p> : null}</section>
    <section className="column-settings-section column-settings-danger" aria-labelledby="column-delete-title"><h3 id="column-delete-title">{t('removeColumn')}</h3><p>{deleteReason || t('removalHint')}</p>{confirmDelete ? <div className="column-settings-confirm"><strong>{t('deleteConfirm', column.name)}</strong><button className="danger-button small" type="button" disabled={busy || Boolean(deleteReason)} onClick={() => void deleteColumn()}>{t('deleteColumn')}</button><button className="secondary-button small" type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>{t('cancel')}</button></div> : <button className="secondary-button small" type="button" disabled={busy || Boolean(deleteReason)} aria-label={t('deleteNamed', column.name)} title={deleteReason || t('deleteEmpty')} onClick={() => setConfirmDelete(true)}><Trash2 size={15} /> {t('deleteColumn')}</button>}</section>
  </>;
}

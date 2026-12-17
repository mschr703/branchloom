import { languageLocale, type LanguagePreference } from '../language';
import { boardLabels } from '../board-language';
import { AgentIdentity } from './AgentIdentity';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Trash2, X } from 'lucide-react';
import type { Column, ColumnTint, ProjectSnapshot, Session } from '../../shared/types';
import type { Mutate } from './shared';
import './column-settings-sheet.css';

interface Props {
  language?: LanguagePreference;
  column: Column;
  columns: Column[];
  snapshot: ProjectSnapshot;
  mutate: Mutate;
  onClose: () => void;
  onSelectCard: (cardId: string) => void;
  onReorderColumn: (column: Column, direction: 'left' | 'right') => Promise<void>;
  renameLocked: boolean;
  deleteReason: string;
  children: ReactNode;
}

export function ColumnSettingsSheet({ language = 'de', column, columns, snapshot, mutate, onClose, onSelectCard, onReorderColumn, renameLocked, deleteReason, children }: Props) {
  const t = boardLabels(language);
  const sessionState: Record<Session['state'], string> = {
    running: t('running'), exited: t('exited'), failed: t('failedState'), stopped: t('stoppedState'),
  };
  const columnTints: Array<{ value: ColumnTint; label: string }> = [
    { value: 'default', label: t('default') },
    { value: 'lilac', label: t('lilac') },
    { value: 'blue', label: t('blue') },
    { value: 'sand', label: t('sand') },
    { value: 'coral', label: t('coral') },
  ];
  const [name, setName] = useState(column.name);
  const [busy, setBusy] = useState(false);
  const [colorBusy, setColorBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dialog = useRef<HTMLElement>(null);
  const position = columns.findIndex((item) => item.id === column.id);
  const nameChanged = name.trim() !== column.name && Boolean(name.trim());
  const agent = snapshot.agents.find((item) => item.id === column.agentId);
  const sessions = useMemo(() => {
    const cardIds = new Set(snapshot.cards.filter((card) => card.columnId === column.id).map((card) => card.id));
    return snapshot.sessions.filter((session) => cardIds.has(session.cardId)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [snapshot.cards, snapshot.sessions, column.id]);

  useEffect(() => { dialog.current?.focus(); }, []);
  useEffect(() => { setName(column.name); }, [column.name]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
    if (event.key !== 'Tab' || !dialog.current) return;
    const focusable = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])')];
    const first = focusable[0]; const last = focusable[focusable.length - 1];
    if (document.activeElement === dialog.current) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); return; }
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

  async function saveName(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || renameLocked || !nameChanged) return;
    setBusy(true);
    try { await mutate(() => window.studio.updateColumn({ id: column.id, name: name.trim() })); }
    finally { setBusy(false); }
  }

  async function changeTint(tint: ColumnTint) {
    if (colorBusy || tint === (column.tint ?? 'default')) return;
    setColorBusy(true);
    try { await mutate(() => window.studio.updateColumn({ id: column.id, tint })); }
    finally { setColorBusy(false); }
  }

  async function deleteColumn() {
    if (busy || deleteReason) return;
    setBusy(true);
    try {
      const result = await mutate(() => window.studio.deleteColumn(column.id));
      if (result !== null) onClose();
    } finally { setBusy(false); }
  }

  return <div className="column-settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section ref={dialog} className="column-settings-sheet" role="dialog" aria-modal="true" aria-labelledby="column-settings-title" tabIndex={-1} onKeyDown={handleKeyDown}>
      <header className="column-settings-sheet-head"><div><small>{t('settings')}</small><h2 id="column-settings-title">{column.name}</h2></div><button type="button" className="icon-button" aria-label={t('closeSettings')} onClick={onClose} disabled={busy}><X size={19} /></button></header>
      <div className="column-settings-sheet-content">
        <section className="column-settings-section" aria-labelledby="column-general-title"><h3 id="column-general-title">{t('general')}</h3>
          <form className="column-settings-name" onSubmit={(event) => void saveName(event)}><label>{t('name')}<input value={name} maxLength={80} required disabled={busy || renameLocked} aria-label={t('rename', column.name)} onChange={(event) => setName(event.target.value)} /></label><button className="secondary-button small" type="submit" disabled={busy || renameLocked || !nameChanged}>{t('saveName')}</button></form>
          {renameLocked ? <p className="column-settings-help">{t('cannotRename')}</p> : null}
          <div className="column-settings-colors" role="group" aria-label={t('colorFor', column.name)}><span>{t('color')}</span><div>{columnTints.map((item) => <button key={item.value} type="button" data-tint={item.value} aria-label={t('tint', item.label, column.name)} aria-pressed={(column.tint ?? 'default') === item.value} disabled={busy || colorBusy} onClick={() => void changeTint(item.value)}><span className="column-settings-swatch" aria-hidden="true" />{item.label}</button>)}</div></div>
          <div className="column-settings-order"><span>{t('order')}</span><div><button className="secondary-button small" type="button" disabled={busy || position <= 0} aria-label={t('moveColumnLeft', column.name)} title={position <= 0 ? t('firstColumn') : t('beforeColumn', columns[position - 1]?.name)} onClick={() => void onReorderColumn(column, 'left')}><ArrowLeft size={15} /> {t('leftButton')}</button><button className="secondary-button small" type="button" disabled={busy || position >= columns.length - 1} aria-label={t('moveColumnRight', column.name)} title={position >= columns.length - 1 ? t('lastColumn') : t('afterColumn', columns[position + 1]?.name)} onClick={() => void onReorderColumn(column, 'right')}>{t('rightButton')} <ArrowRight size={15} /></button></div></div>
        </section>
        <section className="column-settings-section" aria-labelledby="column-agent-title"><h3 id="column-agent-title">{t('agent')}</h3><p>{agent ? <><AgentIdentity agent={agent} /> · {column.autoStart ? t('automatic') : t('manualMode')}</> : t('noAgentYet')}</p>{children}</section>
        <section className="column-settings-section" aria-labelledby="column-automation-title"><h3 id="column-automation-title">{t('automation')}</h3><label className="column-settings-switch"><input type="checkbox" checked={column.autoStart} disabled={!column.agentId || busy} onChange={(event) => void mutate(() => window.studio.updateColumn({ id: column.id, autoStart: event.target.checked }))} /> {t('autoOnMove')}</label><p>{t('autoInfo')}</p></section>
        <section className="column-settings-section" aria-labelledby="column-sessions-title"><h3 id="column-sessions-title">{t('sessionCards')} <span>{sessions.length}</span></h3>{sessions.length ? <ul className="column-settings-sessions">{sessions.slice(0, 5).map((session) => { const card = snapshot.cards.find((item) => item.id === session.cardId); return <li key={session.id}><button type="button" onClick={() => onSelectCard(session.cardId)}>{card?.title ?? t('card')}<small>{sessionState[session.state]} · {new Date(session.startedAt).toLocaleDateString(languageLocale(language))}</small></button></li>; })}</ul> : <p>{t('emptySessions')}</p>}{sessions.length > 5 ? <p>{t('sessionLimit')}</p> : null}</section>
        <section className="column-settings-section column-settings-danger" aria-labelledby="column-delete-title"><h3 id="column-delete-title">{t('removeColumn')}</h3><p>{deleteReason || t('removalHint')}</p>{confirmDelete ? <div className="column-settings-confirm"><strong>{t('deleteConfirm', column.name)}</strong><button className="danger-button small" type="button" disabled={busy || Boolean(deleteReason)} onClick={() => void deleteColumn()}>{t('deleteColumn')}</button><button className="secondary-button small" type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>{t('cancel')}</button></div> : <button className="secondary-button small" type="button" disabled={busy || Boolean(deleteReason)} aria-label={t('deleteNamed', column.name)} title={deleteReason || t('deleteEmpty')} onClick={() => setConfirmDelete(true)}><Trash2 size={15} /> {t('deleteColumn')}</button>}</section>
      </div>
    </section>
  </div>;
}

import { Pencil, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { TEAM_COLUMN_TINTS, validColumnRevision, validColumnTint, type TeamBoardColumn, type TeamColumnChange } from '../../shared/team-board-column';
import type { ColumnTint } from '../../shared/types';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { teamColumnText } from './team-column-language';
import './column-settings-sheet.css';
import './team-column-settings.css';

type Props = {
  scope: Pick<TeamColumnChange, 'workspaceId' | 'projectId' | 'expectedMemberId'>;
  column: TeamBoardColumn;
  language: LanguagePreference;
  queueOff: boolean;
  offline: boolean;
  reload: () => Promise<void>;
};

export function TeamColumnSettings({ column, language, offline, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const t = boardLabels(language);
  if (!validColumnRevision(column.revision) || !validColumnTint(column.tint) ||
    typeof window.studio.changeTeamColumn !== 'function') return null;
  return <>
    <button className="column-settings-trigger" type="button" aria-label={t('configure', column.name)}
      aria-haspopup="dialog" aria-expanded={open} disabled={offline}
      title={offline ? teamColumnText[language].offline : t('configureColumn')} onClick={() => setOpen(true)}>
      <Pencil size={16} aria-hidden="true" />
    </button>
    {open && createPortal(<Sheet {...rest} language={language} offline={offline} onClose={() => setOpen(false)}
      column={{ ...column, revision: column.revision, tint: column.tint }} />, document.body)}
  </>;
}

function Sheet({ column, scope, language, queueOff, offline, reload, onClose }: Omit<Props, 'column'> & {
  column: TeamBoardColumn & { revision: number; tint: ColumnTint }; onClose: () => void;
}) {
  const t = boardLabels(language);
  const copy = teamColumnText[language];
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [base, setBase] = useState(column);
  const [name, setName] = useState(column.name);
  const [tint, setTint] = useState(column.tint);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const stale = column.revision !== base.revision;
  const locked = !queueOff && base.name.toLowerCase() === 'to do';
  const renamed = name.trim() !== base.name;
  const blocked = busy || offline || stale;
  const canSave = !blocked && (renamed || tint !== base.tint) && (!renamed || (!locked && !!name.trim() &&
    (queueOff || name.trim().toLowerCase() !== 'to do')));

  useLayoutEffect(() => {
    const node = dialog.current!;
    if (typeof node.showModal === 'function') node.showModal();
    else node.open = true;
    return () => { if (node.open) node.close?.(); };
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setFailed(false);
    try {
      await window.studio.changeTeamColumn({ ...scope, columnId: base.id, expectedRevision: base.revision,
        ...(renamed && { name: name.trim() }), ...(tint !== base.tint && { tint }) });
      onClose();
    } catch { setFailed(true); }
    finally { setBusy(false); }
    await reload();
  }

  return <dialog ref={dialog} className="column-settings-sheet team-column-settings" aria-modal="true" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="column-settings-sheet-head">
      <div><small>{t('settings')}</small><h2 id={heading}>{column.name}</h2></div>
      <button className="icon-button" type="button" aria-label={t('closeSettings')} disabled={busy} onClick={onClose}>
        <X aria-hidden="true" size={19} />
      </button>
    </header>
    <form className="column-settings-sheet-content" onSubmit={event => void save(event)}>
      <section className="column-settings-section">
        <h3>{t('general')}</h3>
        <div className="column-settings-name">
          <label>{t('name')}<input aria-label={t('rename', base.name)} maxLength={80} required value={name}
            disabled={blocked || locked} onChange={event => setName(event.target.value)} /></label>
        </div>
        {!queueOff && (locked || name.trim().toLowerCase() === 'to do') && <p>{t('cannotRename')}</p>}
        <div className="column-settings-colors" role="group" aria-label={t('colorFor', base.name)}>
          <span>{t('color')}</span>
          <div>{TEAM_COLUMN_TINTS.map(value => <button key={value} type="button" data-tint={value}
            aria-label={t('tint', t(value), base.name)} aria-pressed={tint === value}
            disabled={blocked} onClick={() => setTint(value)}>
            <span className="column-settings-swatch" aria-hidden="true" />{t(value)}
          </button>)}</div>
        </div>
      </section>
      {column.startsAgent && <p>{copy.auto}</p>}
      {offline ? <p role="status">{copy.offline}</p> : stale ? <>
        <p role="alert">{copy.changed} <bdi>{column.name}</bdi> · {t(column.tint)}</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => {
          setBase(column); setName(column.name); setTint(column.tint); setFailed(false);
        }}>{copy.reset}</button>
      </> : failed && <p role="alert">{copy.failure}</p>}
      <button type="submit" className="primary-button" disabled={!canSave}>{copy.save}</button>
    </form>
  </dialog>;
}

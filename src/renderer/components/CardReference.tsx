import { BookOpen, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardReferences, ReferencePreview, ReferenceRequest } from '../../shared/card-reference';
import type { Card, ProjectSnapshot } from '../../shared/types';
import { boardLabels } from '../board-language';
import { hostedTrashScope } from '../card-trash-source';
import type { LanguagePreference } from '../language';
import { CardKnowledgeState, knowledgeSource } from './CardKnowledge';
import { referenceText } from './card-reference-language';
import type { Mutate } from './shared';
import './card-reference.css';

export type ReferenceAction = 'convert' | 'restore';

export function ReferenceMark({ language, id }: { language: LanguagePreference; id?: string }) {
  return <span className="card-reference-mark" id={id}><BookOpen size={13} aria-hidden />{referenceText(language)('reference')}</span>;
}

type Host = {
  /** Set where this device hosts the team of the project and holds its owner access. */
  ownerMemberId?: string;
  /** The team server saved a change. The board reads the project again. */
  onTeamChange?: () => void;
};

/** A shared project needs its confirmed owner on this device. Everyone else decides in the team view. */
export const canChangeReferences = (snapshot: ProjectSnapshot, ownerMemberId?: string) =>
  !snapshot.team || !!hostedTrashScope(snapshot, ownerMemberId);

export function CardReferenceDialog({ snapshot, mutate, ownerMemberId, onTeamChange, onDone, ...props }: Host & {
  snapshot: ProjectSnapshot; cardIds: string[]; action: ReferenceAction; language: LanguagePreference; mutate: Mutate;
  onDone: (notice: string) => void; dismiss: () => void;
}) {
  const scope = hostedTrashScope(snapshot, ownerMemberId);
  const send = (request: ReferenceRequest) => scope
    ? window.studio.teamCardReferences({ workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId, request })
    : request.action === 'preview' ? window.studio.localCardReferences(request)
      : mutate(() => window.studio.localCardReferences(request));
  return <ReferenceDialog {...props} projectId={snapshot.project.id} queueRunning={snapshot.queue?.state === 'running'} shared={!!scope} send={send}
    onDone={notice => { onDone(notice); if (scope) onTeamChange?.(); }} />;
}

// Converting checks the card snapshot. Restoring removes the exact reference marker shown in the same response.
function confirmationRows({ preview, items }: CardReferences, ids: string[], action: ReferenceAction) {
  if (!preview || preview.length !== ids.length) return;
  if (action === 'convert') return preview;

  const wanted = new Set(ids);
  const markers = new Map(items.map(item => [item.id, item.stamp]));
  if (markers.size !== items.length) return;
  const rows: ReferencePreview[] = [];
  for (const row of preview) {
    if (!wanted.delete(row.id) || row.reference !== markers.has(row.id)) return;
    if (!row.reference) continue;
    const stamp = markers.get(row.id);
    if (!stamp) return;
    rows.push({ ...row, stamp });
  }
  return rows;
}

type ReferenceDialogProps = {
  projectId: string; cardIds: string[]; action: ReferenceAction; language: LanguagePreference; queueRunning: boolean;
  /** The change applies to everyone in a team project. */
  shared?: boolean; send: (request: ReferenceRequest) => Promise<CardReferences | null | undefined>;
  onDone: (notice: string) => void; dismiss: () => void;
};

/** One preview for a single card and for a selection. Only the exact state shown here can be confirmed. */
export function ReferenceDialog(props: ReferenceDialogProps) {
  return <ReferenceDecision key={JSON.stringify([props.projectId, props.action, props.shared, props.cardIds])} {...props} />;
}

function ReferenceDecision({ projectId, cardIds, action, language, queueRunning, shared, send, onDone, dismiss }: ReferenceDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<ReferencePreview[]>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ids] = useState(cardIds);
  const t = referenceText(language);
  const paused = action === 'convert' || !queueRunning;
  const request = useRef(send);
  request.current = send;
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setRows(undefined); setFailed(false);
    void request.current({ action: 'preview', projectId, cardIds: ids }).then(result => {
      if (!active) return;
      const current = result?.projectId === projectId && confirmationRows(result, ids, action);
      if (current) setRows(current);
      else setFailed(true);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [projectId, ids, action, attempt]);

  const changing = rows?.filter(row => action === 'restore' ? row.reference : !row.reference && !row.protection) ?? [];
  const kept = action === 'convert' ? rows?.filter(row => !row.reference && row.protection) ?? [] : [];
  const already = action === 'convert' ? rows?.filter(row => row.reference).length ?? 0 : 0;

  async function save() {
    if (saving || !changing.length || !paused) return;
    setSaving(true);
    try {
      const result = await send({ action, projectId, confirmed: true, cards: changing.map(({ id, stamp }) => ({ id, stamp })) });
      if (result?.projectId !== projectId) { setFailed(true); return; }
      onDone(t(action === 'convert' ? 'converted' : 'restored', { n: changing.length }));
      dialog.current?.close();
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }

  return createPortal(<dialog ref={dialog} className="card-reference" aria-labelledby="card-reference-title"
    onCancel={event => { if (saving) event.preventDefault(); }} onClose={dismiss}>
    <header>
      <h2 id="card-reference-title">{t(action)}</h2>
      <button className="icon-button" type="button" disabled={saving} aria-label={boardLabels(language)('cancel')}
        onClick={() => dialog.current?.close()}><X size={18} aria-hidden /></button>
    </header>
    <p>{t(action === 'convert' ? 'convertHint' : 'restoreHint')}{shared && ' ' + t('shared')}</p>
    {!failed && !!(kept.length || already) && <p className="card-reference-summary">{[t('changing') + ': ' + changing.length,
      kept.length && t('kept') + ': ' + kept.length, already && t('already') + ': ' + already].filter(Boolean).join(' · ')}</p>}
    {failed ? <p role="alert">{t('failed')}</p> : !rows ? <p role="status">{t('checking')}</p> : <div className="card-reference-lists">
      {!!changing.length && <section><h3>{t('changing')} · {changing.length}</h3>
        <ul>{changing.map(row => <li key={row.id}><bdi>{row.title}</bdi><small>{row.columnName}</small>
          {action === 'convert' && !!row.waiting.length && <small className="card-reference-consequence">
            {t('waiting', { cards: row.waiting.map(card => card.title).join(', ') })}</small>}
          {action === 'convert' && !!row.runs && <small>{t('runs', { n: row.runs })}</small>}
        </li>)}</ul></section>}
      {!!kept.length && <section data-kept><h3>{t('kept')} · {kept.length}</h3>
        <ul>{kept.map(row => <li key={row.id}><bdi>{row.title}</bdi><small>{t(row.protection!)}</small></li>)}</ul></section>}
    </div>}
    {!paused && <p role="status">{t('queue')}</p>}
    <footer>
      <button className="secondary-button" type="button" disabled={saving} onClick={() => dialog.current?.close()}>{boardLabels(language)('cancel')}</button>
      {failed ? <button className="primary-button" type="button" onClick={() => setAttempt(value => value + 1)}>{t('again')}</button>
        : <button className="primary-button" type="button" disabled={saving || !changing.length || !paused} onClick={() => void save()}>
          {t(action)} ({changing.length})</button>}
    </footer>
  </dialog>, document.body);
}

/** Shown on the opened card, where the start button stays disabled. */
export function CardReferenceNotice({ card, snapshot, language, mutate, ...host }: Host & {
  card: Card; snapshot: ProjectSnapshot; language: LanguagePreference; mutate: Mutate;
}) {
  const [open, setOpen] = useState(false);
  const t = referenceText(language);
  if (!snapshot.references?.includes(card.id)) return null;
  const knowledge = !card.archivedAt && knowledgeSource(snapshot, host.ownerMemberId);
  return <div className="card-reference-notice" role="note">
    <ReferenceMark language={language} /><span>{t('locked')}</span>
    {canChangeReferences(snapshot, host.ownerMemberId) && <button className="secondary-button small" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>{t('restore')} …</button>}
    {open && <CardReferenceDialog {...host} snapshot={snapshot} cardIds={[card.id]} action="restore" language={language} mutate={mutate}
      onDone={() => undefined} dismiss={() => setOpen(false)} />}
    {knowledge && <CardKnowledgeState source={knowledge} cardId={card.id} version={card.updatedAt} language={language} />}
  </div>;
}

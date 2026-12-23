import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardKnowledge, KnowledgeCard, KnowledgeRequest } from '../../shared/card-knowledge';
import type { ProjectSnapshot } from '../../shared/types';
import { boardLabels } from '../board-language';
import { hostedTrashScope } from '../card-trash-source';
import { languageLocale, type LanguagePreference } from '../language';
import { knowledgeText } from './card-knowledge-language';
import { referenceText } from './card-reference-language';
import './card-reference.css';

export type KnowledgeSource = {
  projectId: string;
  /** The decision applies to everyone in a team project. */
  shared: boolean;
  /** No answer means that the team server is too old for this. */
  send: (request: KnowledgeRequest) => Promise<CardKnowledge | undefined>;
};

/** `team` asks the team server of a shared project as this member. */
export function openKnowledge(projectId: string, team?: { workspaceId: string; expectedMemberId: string }): KnowledgeSource | undefined {
  if (typeof globalThis.window?.studio?.cardKnowledge !== 'function') return undefined;
  return { projectId, shared: !!team, send: request => window.studio.cardKnowledge({ request, ...(team && { team }) }) };
}

/** A shared project asks its team server as the confirmed owner of this device. */
export function knowledgeSource(snapshot: ProjectSnapshot, ownerMemberId?: string): KnowledgeSource | undefined {
  const scope = hostedTrashScope(snapshot, ownerMemberId);
  if (snapshot.team && !scope) return undefined;
  return openKnowledge(snapshot.project.id, scope && { workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId });
}

const chosen = (cards: KnowledgeCard[]) => cards.map(({ id, stamp }) => ({ id, stamp }));

/** The person confirms exactly the passages shown here. Any later change of a text needs a new look. */
export function KnowledgeDialog({ source, cardIds, language, onDone, dismiss }: {
  source: KnowledgeSource; cardIds: string[]; language: LanguagePreference;
  onDone: (cards: KnowledgeCard[], notice: string) => void; dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<KnowledgeCard[]>();
  const [failed, setFailed] = useState(false);
  const [old, setOld] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ids] = useState(cardIds);
  const { projectId, shared } = source;
  const latest = useRef(source);
  latest.current = source;
  const t = knowledgeText(language), common = referenceText(language), cancel = boardLabels(language)('cancel');
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setRows(undefined); setFailed(false);
    void latest.current.send({ action: 'knowledge', projectId, cardIds: ids }).then(result => {
      if (active) { if (result) setRows(result.cards); else setOld(true); }
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [projectId, ids, attempt]);

  const releasing = rows?.filter(row => row.text !== null && (row.state === 'open' || row.state === 'changed')) ?? [];
  const kept = rows?.filter(row => row.state === 'protected' || row.state !== 'released' && row.text === null) ?? [];
  const already = rows?.filter(row => row.state === 'released').length ?? 0;

  async function save() {
    if (saving || !releasing.length) return;
    setSaving(true);
    try {
      const result = await source.send({ action: 'release', projectId, confirmed: true, cards: chosen(releasing) });
      if (!result) { setFailed(true); return; }
      onDone(result.cards, t('done', { n: result.cards.length }));
      dialog.current?.close();
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }

  return createPortal(<dialog ref={dialog} className="card-reference" aria-labelledby="card-knowledge-title"
    onCancel={event => { if (saving) event.preventDefault(); }} onClose={dismiss}>
    <header>
      <h2 id="card-knowledge-title">{t('release')}</h2>
      <button className="icon-button" type="button" disabled={saving} aria-label={cancel} onClick={() => dialog.current?.close()}><X size={18} aria-hidden /></button>
    </header>
    <p>{t('hint')}{shared && ' ' + common('shared')}</p>
    {!failed && !!(kept.length || already) && <p className="card-reference-summary">{[t('releasing') + ': ' + releasing.length,
      kept.length && t('kept') + ': ' + kept.length, already && t('already') + ': ' + already].filter(Boolean).join(' · ')}</p>}
    {old ? <p role="alert">{t('old')}</p> : failed ? <p role="alert">{common('failed')}</p> : !rows ? <p role="status">{common('checking')}</p>
      : <div className="card-reference-lists" tabIndex={0} role="group" aria-labelledby="card-knowledge-title">
        {!!releasing.length && <ul>{releasing.map(row => <li key={row.id}><bdi>{row.title}</bdi>
          {row.text !== row.title && <p className="card-knowledge-text">{row.text}</p>}
          {row.truncated && <small>{t('shortened')}</small>}</li>)}</ul>}
        {!!kept.length && <section data-kept><h3>{t('kept')} · {kept.length}</h3>
          <ul>{kept.map(row => <li key={row.id}><bdi>{row.title}</bdi><small>{t(row.state === 'protected' ? 'protected' : 'unreadable')}</small></li>)}</ul></section>}
      </div>}
    <footer>
      <button className="secondary-button" type="button" disabled={saving} onClick={() => dialog.current?.close()}>{cancel}</button>
      {failed ? <button className="primary-button" type="button" onClick={() => setAttempt(value => value + 1)}>{common('again')}</button>
        : <button className="primary-button" type="button" disabled={saving || !releasing.length} onClick={() => void save()}>
          {t('confirm')} ({releasing.length})</button>}
    </footer>
  </dialog>, document.body);
}

/** The state of one reference on its opened card. `version` changes with the card. */
export function CardKnowledgeState({ source, cardId, version, language, canDecide = true }: {
  source: KnowledgeSource; cardId: string; version: string | number; language: LanguagePreference;
  /** Everyone in a team sees the state. Only an owner or admin changes it. */
  canDecide?: boolean;
}) {
  const { projectId, shared } = source;
  const [card, setCard] = useState<KnowledgeCard>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(source), turn = useRef(0), box = useRef<HTMLDivElement>(null), decided = useRef(false);
  latest.current = source;
  useEffect(() => {
    const current = ++turn.current;
    setFailed(false);
    void latest.current.send({ action: 'knowledge', projectId, cardIds: [cardId] })
      .then(result => { if (current === turn.current) setCard(result?.cards[0]); }, () => { if (current === turn.current) setFailed(true); });
    return () => { turn.current++; };
  }, [projectId, cardId, version, shared, attempt]);
  // The button of a decision disappears with it. Without a new place the keyboard would leave the card.
  useEffect(() => {
    if (busy || !decided.current) return;
    decided.current = false;
    if (document.activeElement === document.body) box.current?.querySelector('button')?.focus();
  }, [card, failed, busy]);
  const t = knowledgeText(language), common = referenceText(language);

  async function withdraw() {
    if (!card || busy) return;
    const current = ++turn.current;
    decided.current = true; setBusy(true);
    try {
      const result = await source.send({ action: 'withdraw', projectId, confirmed: true, cards: chosen([card]) });
      if (current === turn.current) { if (result) setCard(result.cards[0]); else setFailed(true); }
    } catch { if (current === turn.current) setFailed(true); }
    finally { setBusy(false); }
  }

  if (failed) return <div className="card-knowledge-state" ref={box}><span role="alert">{common('failed')}</span>
    <button type="button" className="secondary-button small" onClick={() => { decided.current = true; setAttempt(value => value + 1); }}>{common('again')}</button></div>;
  if (!card) return null;
  const date = card.releasedAt ? new Intl.DateTimeFormat(languageLocale(language), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(card.releasedAt)) : '';
  return <div className="card-knowledge-state" ref={box}><span role="status">{t(card.state, { date })}</span><div>
    {canDecide && (card.state === 'open' || card.state === 'changed') && card.text !== null &&
      <button type="button" className="secondary-button small" disabled={busy} aria-haspopup="dialog" onClick={() => setOpen(true)}>{t('release')} …</button>}
    {canDecide && card.releasedAt !== null && (card.text !== null || card.state === 'protected') && <button type="button" className="secondary-button small" disabled={busy} onClick={() => void withdraw()}>{t('withdraw')}</button>}</div>
    {open && <KnowledgeDialog source={source} cardIds={[cardId]} language={language} dismiss={() => setOpen(false)}
      onDone={cards => { turn.current++; decided.current = true; setCard(cards[0]); }} />}
  </div>;
}

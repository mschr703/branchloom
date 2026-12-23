import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { changedDescription, type CardChange } from '../../shared/card-change';
import type { ProjectChatSuggestion } from '../../shared/project-chat';
import type { TaskRevision } from '../../shared/task-revisions';
import type { ProjectSnapshot } from '../../shared/types';
import { useSessionInputMode } from '../session-input-mode';
import { useUiLanguage } from '../ui-language';
import { useCardText } from './card-phrases-language';
import { ReferenceDialog } from './CardReference';
import { referenceText } from './card-reference-language';
import { ChatCardPlan } from './ChatCardPlan';
import { cardChangeText } from './chat-card-change-language';
import { projectChatText } from './project-chat-language';
import './chat-card-change.css';

/** The store keeps no longer text together with its reason and its earlier wording. */
const MAX_DESCRIPTION = 6_000, MAX_REASON = 1_000, MAX_TITLE = 160;

interface Props {
  draft: ProjectChatSuggestion;
  change: CardChange;
  /** The words of the person that led to this draft. They are kept as the reason. */
  request: string;
  snapshot: ProjectSnapshot;
  disabled: boolean;
  onEdit: (draft: ProjectChatSuggestion) => void;
  onSaved: (saved: boolean) => void;
  onDiscard: () => void;
  /** The board reads the project again. */
  onChanged?: () => unknown;
  onOpenCard?: (id: string) => void;
}

/** One proposal of the manager. The card stays as it is until the person confirms the exact text shown here. */
export function ChatCardChange({ draft, change, request, snapshot, disabled, onEdit, onSaved, onDiscard, onChanged, onOpenCard }: Props) {
  const language = useUiLanguage();
  const t = cardChangeText.useText(), onCard = useCardText(), reference = referenceText(language);
  const projectId = snapshot.project.id;
  const cards = change.cardIds.flatMap(id => snapshot.cards.find(card => card.id === id && !card.archivedAt) ?? []);
  const [chosen, choose] = useState<string | undefined>(change.cardIds.length === 1 ? change.cardIds[0] : undefined);
  const card = cards.find(item => item.id === chosen);
  const text = draft.body, title = change.title ?? '';
  /** An emptied field stays open. */
  const [writes] = useState(!!draft.body || !!change.old);
  const [reason, setReason] = useState(request.trim().slice(0, MAX_REASON).replace(/[\ud800-\udbff]$/u, ''));
  /** The state of the card that this draft was compared with. */
  const [revision, setRevision] = useState<{ cardId: string; updatedAt: string; number: number }>();
  const [done, setDone] = useState<{ revision: TaskRevision; number: number }>();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [marking, setMarking] = useState(false);
  const [marked, setMarked] = useState(false);
  const [planned, setPlanned] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);

  const cardId = card?.id, updatedAt = card?.updatedAt;
  useEffect(() => {
    if (!cardId || !updatedAt || change.mark || change.plan || done) return;
    let current = true;
    void window.studio.taskRevisionHistory({ projectId, cardId })
      .then(({ contentRevision }) => { if (current) setRevision({ cardId, updatedAt, number: contentRevision }); }, () => { /* Saving asks again. */ });
    return () => { current = false; };
  }, [projectId, cardId, updatedAt, change.mark, change.plan, done, attempt]);

  const session = snapshot.sessions.find(item => item.cardId === cardId && item.state === 'running') ?? null;
  const inputMode = useSessionInputMode(projectId, session, null);
  const locked = disabled || working;
  const after = card && (change.old || text.trim() ? changedDescription(card.description, change.old, text) : card.description);
  const tooLong = after !== undefined && after.length > MAX_DESCRIPTION;
  const same = !!card && after === card.description && (!title.trim() || title.trim() === card.title);
  const blocked = locked || after === undefined || tooLong || same || !reason.trim();
  const place = (id: string) => snapshot.columns.find(column => column.id === id)?.name;

  async function run(action: () => Promise<{ revision: TaskRevision; number: number } | undefined>, saved: boolean) {
    if (locked) return;
    setWorking(true); setFailed(false);
    try {
      const next = await action();
      await onChanged?.();
      if (!shown.current) return;
      setDone(next); onSaved(saved);
    } catch {
      if (!shown.current) return;
      setFailed(true); setAttempt(value => value + 1);
    } finally { if (shown.current) setWorking(false); }
  }
  const confirm = (input: { title: string; description: string; reason: string }, expectedContentRevision: number, id: string) =>
    window.studio.confirmTaskRevision({ projectId, cardId: id, expectedContentRevision, ...input })
      .then(({ revisions, contentRevision }) => ({ revision: revisions[0]!, number: contentRevision }));

  async function send() {
    if (!done || !session || locked) return;
    const { revision: { id: revisionId, cardId: target } } = done;
    setWorking(true);
    const history = await window.studio.submitTaskRevision({ projectId, cardId: target, revisionId, sessionId: session.id })
      .catch(() => window.studio.taskRevisionHistory({ projectId, cardId: target })).catch(() => undefined);
    if (!shown.current) return;
    const sent = history?.revisions.find(item => item.id === revisionId);
    // Without an answer nobody knows whether the terminal took it.
    setDone({ ...done, revision: sent ?? { ...done.revision, delivery: 'uncertain' } });
    setWorking(false);
  }

  async function save() {
    if (!card || after === undefined || blocked) return;
    const known = revision?.cardId === card.id && revision.updatedAt === card.updatedAt ? revision.number : undefined;
    await run(async () => confirm({ title: title.trim() || card.title, description: after, reason: reason.trim() },
      known ?? (await window.studio.taskRevisionHistory({ projectId, cardId: card.id })).contentRevision, card.id), true);
  }
  const undo = ({ revision: { cardId: target, fromTitle, fromDescription }, number }: NonNullable<typeof done>) =>
    run(() => confirm({ title: fromTitle, description: fromDescription, reason: t('Zurückgenommen') }, number, target).then(() => undefined), false);

  const discard = <button type="button" className="text-button" disabled={locked} onClick={onDiscard}>{projectChatText[language].discard}</button>;
  if (!cards.length || (chosen && !card)) return <><p role="status">{t('Diese Karte ist nicht mehr auf dem Board.')}</p>{discard}</>;

  const choices = cards.length > 1 && !done && !planned && <fieldset className="chat-change-choices" disabled={locked}><legend>{t('Welche Karte meinst du?')}</legend>
    {cards.map(item => <label key={item.id}><input type="radio" name={`chat-change-${change.cardIds.join()}`} checked={item.id === chosen} onChange={() => choose(item.id)} />
      <span>{item.title}</span><small>{place(item.columnId)}</small>
      {cards.some(other => other !== item && other.title === item.title) && !!item.description.trim() && <small className="chat-change-twin">{item.description.trim().slice(0, 120)}</small>}
    </label>)}</fieldset>;
  if (!card) return <>{choices}<div className="chat-change-actions">{discard}</div></>;

  const name = <p className="chat-change-card">{onOpenCard
    ? <button type="button" className="text-button" onClick={() => onOpenCard(card.id)}>{card.title}<ArrowUpRight size={13} aria-hidden="true" /></button>
    : <strong>{card.title}</strong>}<span>{place(card.columnId)}</span></p>;

  if (change.plan) return <>{choices}{name}
    <ChatCardPlan key={card.id} card={card} plan={change.plan} snapshot={snapshot} disabled={disabled} onEdit={plan => onEdit({ ...draft, change: { ...change, plan } })}
      onSaved={saved => { setPlanned(saved); onSaved(saved); }} onChanged={onChanged} discard={discard} /></>;
  const later = change.later && <p role="note">{t('Spalte, Termin und Priorität bleiben dabei, wie sie sind. Sag dem Manager danach noch einmal, was sich daran ändern soll.')}</p>;

  if (change.mark) {
    const informs = !!snapshot.references?.includes(card.id);
    const action = informs ? 'restore' as const : 'convert' as const;
    return <>{choices}{name}
      <p>{reference(informs ? 'locked' : 'convertHint')}</p>
      {later}
      <div className="chat-change-actions"><button type="button" className="secondary-button" aria-haspopup="dialog" disabled={locked} onClick={() => setMarking(true)}>{reference(action)} …</button>{!marked && discard}</div>
      {marking && <ReferenceDialog projectId={projectId} cardIds={[card.id]} action={action} language={language} queueRunning={snapshot.queue?.state === 'running'}
        send={input => window.studio.localCardReferences(input)} onDone={() => { setMarked(true); onSaved(true); void onChanged?.(); }} dismiss={() => setMarking(false)} />}
    </>;
  }

  if (done) {
    const { delivery, sourceSessionId } = done.revision;
    const live = delivery === 'prepared' && !!session && session.id === sourceSessionId;
    return <>{name}
      <p role="status">{t(delivery === 'submitted' || delivery === 'included' ? 'Zugestellt. Ob der Agent die Änderung umsetzt, zeigt erst sein Ergebnis.'
        : delivery !== 'prepared' ? 'Es ist unklar, ob der Agent die Änderung bekommen hat. Sieh in seinem Terminal nach, statt sie noch einmal zu senden.'
        : !live ? 'Die Karte ist geändert. Der nächste Agent, der daran arbeitet, bekommt die Änderung mit.'
        : inputMode === 'interactive' ? 'Die Karte ist geändert. Der laufende Agent weiß noch nichts davon.'
        : 'Die Karte ist geändert. Dieser Lauf nimmt keine Nachricht an. Der nächste Start bekommt die Änderung mit.')}</p>
      {delivery === 'prepared' && <div className="chat-change-actions">
        {live && inputMode === 'interactive' && <button type="button" className="secondary-button" disabled={locked} onClick={() => void send()}>{onCard('An diesen laufenden Agenten senden')}</button>}
        <button type="button" className="text-button" disabled={locked} onClick={() => void undo(done)}>{t('Rückgängig')}</button></div>}
      {failed && <p role="alert">{t('Die Änderung wurde nicht gespeichert. Sieh dir die Karte an und versuch es dann noch einmal.')}</p>}
    </>;
  }

  return <>{choices}{name}
    {session && <p role="note">{t('Ein Agent arbeitet gerade an dieser Karte. Er erfährt von der Änderung erst, wenn du sie ihm danach schickst. Weitere Schritte im Ablauf pausieren so lange.')}</p>}
    {change.unplaced && <p role="note">{t('Die alte Stelle war auf der Karte nicht eindeutig zu finden. Der neue Text kommt ans Ende.')}</p>}
    {change.title !== undefined && <label>{onCard('Neuer Titel')}<input value={title} maxLength={MAX_TITLE} disabled={locked} onChange={event => onEdit({ ...draft, change: { ...change, title: event.target.value } })} /></label>}
    {change.old && <div className="chat-change-old"><span>{t('Bisher')}</span><blockquote>{change.old}</blockquote></div>}
    {writes && <label>{t(change.old ? 'Neu' : 'Wird ergänzt')}<textarea rows={4} value={text} disabled={locked}
      placeholder={change.old && t('Leer lassen entfernt die Stelle.')} onChange={event => onEdit({ ...draft, body: event.target.value })} /></label>}
    <p>{t('Der übrige Text der Karte bleibt, wie er ist.')}</p>
    {later}
    <label>{onCard('Warum ändert sich der Auftrag?')}<textarea rows={2} value={reason} maxLength={MAX_REASON} disabled={locked} onChange={event => { setReason(event.target.value); onEdit(draft); }} /></label>
    {after === undefined ? <p role="status">{t('Die Karte wurde inzwischen geändert. Frag den Manager noch einmal.')}</p>
      : tooLong && <p role="status">{t('Damit wird die Beschreibung länger als 6.000 Zeichen. Ändere sie direkt auf der Karte.')}</p>}
    {failed && <p role="alert">{t('Die Änderung wurde nicht gespeichert. Sieh dir die Karte an und versuch es dann noch einmal.')}</p>}
    <div className="chat-change-actions"><button type="button" className="secondary-button" disabled={blocked} onClick={() => void save()}>{t('Änderung übernehmen')}</button>{discard}</div>
  </>;
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, X } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import { acceleratorOf, feedbackClock, type FeedbackCardsResult, type FeedbackDraft, type FeedbackRound as Round, type FeedbackView } from '../../shared/feedback-round';
import { isTodoColumn, queueTakesFrom } from '../../shared/queue-route';
import { speechModelFor } from '../../shared/speech-models';
import { dictationLanguage } from '../dictation-language';
import { barProblem, feedbackPhrases, type FeedbackText } from '../feedback-round-language';
import { look } from '../questions';
import { comboLabel } from '../shortcut-language';
import { useShortcuts } from '../shortcuts';
import { scopeKey, useFeedbackRound } from '../use-feedback-round';
import { useModalDialog } from '../use-modal-dialog';
import { voiceSettings } from '../voice-settings';
import { FeedbackReview, freshEdits, planKey, type FeedbackColumn, type FeedbackEdits } from './FeedbackReview';
import './feedback-round.css';

interface Props {
  scope: RoleScope;
  /** Of the board on this device. The one of a team is asked for when it is needed. */ columns: readonly FeedbackColumn[] | undefined;
  disabled: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onOpenCard: (id: string) => void;
  onVoiceSettings: () => void;
  onCreated: (message: string) => void;
}
type Board = { columns: readonly FeedbackColumn[]; allowed: boolean };

const nobody = '';

/** The clock only counts while somebody can speak. */
function useClock({ spokenMs, since }: Pick<Round, 'spokenMs' | 'since'>): string {
  const [, tick] = useState(0);
  useEffect(() => {
    if (since === null) return;
    const timer = setInterval(() => tick(value => value + 1), 1_000);
    return () => clearInterval(timer);
  }, [since]);
  return feedbackClock(spokenMs + (since === null ? 0 : Math.max(0, Date.now() - since)));
}

/** Where the cards of this project can go. */
function useBoard(scope: RoleScope, columns: readonly FeedbackColumn[] | undefined, open: boolean): Board | null {
  const [found, setFound] = useState<Board | null>(null), { team, projectId } = scope;
  useEffect(() => {
    if (!open || !team) return;
    let live = true;
    void Promise.all([window.studio.teamBoard({ workspaceId: team.workspaceId, projectId, expectedMemberId: team.expectedMemberId }), window.studio.teamWorkspace(team.workspaceId)]).then(([board, { member, projects }]) => {
      const rights = projects.find(({ id }) => id === projectId);
      if (live) setFound({ allowed: !!rights && ['owner', 'admin'].includes(member.role) && rights.canAcceptPlan && rights.canStartAgent && !rights.archived,
        // Nobody starts an agent of the team by the way.
        columns: board.columns.filter(column => !column.startsAgent && !queueTakesFrom(board.queueState, column)).map(({ id, name }) => ({ id, name, starts: false })) });
    }, () => { /* Without the board nothing is claimed. Creating says what is wrong. */ });
    return () => { live = false; };
  }, [open, scopeKey(scope)]);
  return useMemo(() => team ? found : columns ? { columns, allowed: true } : null, [team, found, columns]);
}
const usualColumn = (columns: readonly FeedbackColumn[]): string =>
  (columns.find(column => !column.starts && isTodoColumn(column)) ?? columns.find(({ starts }) => !starts) ?? columns[0])?.id ?? '';

const available = () => typeof window.studio.onFeedbackRound === 'function';

/** The top bar has no room for the button in a narrow window. */
export function FeedbackRoundEntry({ disabled, onOpen }: { disabled: boolean; onOpen: () => void }) {
  const t = feedbackPhrases.useText();
  return available() ? <button type="button" className="feedback-round-entry" aria-haspopup="dialog" disabled={disabled} onClick={onOpen}><AudioLines size={17} aria-hidden />{t('Feedback-Runde')}</button> : null;
}

/** The person uses their app, talks and takes pictures. This is where it begins and where cards come out of it. */
export function FeedbackRound({ scope, columns, disabled, open, onOpen, onOpenCard, onVoiceSettings, onCreated }: Props) {
  const t = feedbackPhrases.useText(), { view, send } = useFeedbackRound(scope), round = view?.round ?? null;
  const trigger = useRef<HTMLButtonElement>(null);
  const [edits, setEdits] = useState<FeedbackEdits | null>(null);
  const live = round && round.state !== 'ended' ? round : null, clock = useClock(live ?? { spokenMs: 0, since: null });
  const before = useRef<{ id: string; state: Round['state'] } | null>(null);
  useEffect(() => {
    // The round just ended, so the person wants to see what became of it.
    if (round && before.current?.id === round.id && before.current.state !== 'ended' && round.state === 'ended') onOpen(true);
    before.current = round && { id: round.id, state: round.state };
  }, [round?.id, round?.state]);
  // Somebody may have chosen a game or another agent in the settings since.
  useEffect(() => { if (open) void send({ action: 'read' }).catch(() => { /* What is known stays. */ }); }, [open, send]);
  if (!available()) return null;
  const label = live ? `${t('Feedback-Runde läuft')}, ${clock}` : round ? t('Feedback-Runde ansehen') : t('Feedback-Runde starten');
  return <>
    <button ref={trigger} className="icon-button feedback-round-button" type="button" data-state={live ? live.state : round ? 'waiting' : undefined} title={label} aria-label={label} aria-haspopup="dialog"
      disabled={disabled || !view} onClick={() => onOpen(true)}><AudioLines size={17} aria-hidden />{live ? <span>{clock}</span> : round ? <i aria-hidden /> : null}</button>
    {open && view && <FeedbackDialog {...{ scope, columns, view, send, t, clock, onVoiceSettings, onCreated }} edits={round && edits?.of === planKey(round) ? edits : null} onEdits={setEdits}
      onOpenCard={id => { onOpen(false); onOpenCard(id); }} onClose={() => onOpen(false)} trigger={() => trigger.current?.getClientRects().length ? trigger.current : document.querySelector<HTMLElement>('.header-tools > summary')} />}
  </>;
}

function FeedbackDialog({ scope, columns, view, send, t, clock, edits, onEdits, onOpenCard, onVoiceSettings, onCreated, onClose, trigger }: Omit<Props, 'disabled' | 'open' | 'onOpen'> & {
  view: FeedbackView; send: ReturnType<typeof useFeedbackRound>['send']; t: FeedbackText; clock: string; edits: FeedbackEdits | null; onEdits: (edits: FeedbackEdits | null) => void;
  onClose: () => void; trigger: () => HTMLElement | null;
}) {
  const dialog = useModalDialog(trigger), { round } = view, board = useBoard(scope, columns, true);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [column, setColumn] = useState(''), [collecting, setCollecting] = useState(false);
  const columnId = board?.columns.some(({ id }) => id === column) ? column : usualColumn(board?.columns ?? []);
  const act = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); } catch (reason) { setError(t.message(reason)); } finally { setBusy(false); }
  };
  const start = (readerId: string | null) => {
    const { microphone, model, detect } = voiceSettings();
    return act(async () => {
      await send({ action: 'start', voice: { microphone, model, detect, language: dictationLanguage() }, look: look(), language: t.language, keys: photoKeys, readerId });
      onEdits(null); onClose();
    });
  };
  const photoKeys = useShortcuts().feedbackPhoto.filter(combo => acceleratorOf(combo) !== null);
  const current = round && (edits ?? freshEdits(round));
  const create = async (drafts: FeedbackDraft[]): Promise<FeedbackCardsResult | void> => act(async () => {
    const result = await window.studio.createFeedbackCards({ ...scope, roundId: round!.id, columnId, drafts });
    if (result.cards.length) onCreated(t('{0} {0|Karte|Karten} angelegt.', result.cards.length));
    if (result.failure) setError(t.message(result.failure)); else { onEdits(null); onClose(); }
  });
  const collect = () => act(async () => {
    setCollecting(true);
    try {
      const next = (await send({ action: 'errors', language: t.language })).round;
      // The new drafts come behind what the person already changed.
      if (next && edits) onEdits({ ...edits, of: planKey(next), drafts: [...edits.drafts, ...freshEdits(next).drafts.filter(({ key }) => !round?.plan?.drafts.some(draft => draft.key === key))] });
    } finally { setCollecting(false); }
  });
  const running = round && round.state !== 'ended' ? round : null, onlyErrors = !!round?.studio?.only;
  return <dialog ref={dialog} className="feedback-round" data-kind={round && !running ? 'review' : 'small'} aria-labelledby="feedback-round-heading" onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <h2 id="feedback-round-heading">{onlyErrors ? t('Fehler aus dem Testspiel') : t('Feedback-Runde')}</h2>
      {round && !onlyErrors && <small>{running ? clock : feedbackClock(round.spokenMs)}{round.pictures.length ? ` · ${t('{0} {0|Bild|Bilder}', round.pictures.length)}` : ''}</small>}
      <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose}><X size={18} aria-hidden /></button>
    </header>
    {running ? <Running round={running} t={t} busy={busy} error={error} act={action => void act(() => send({ action }))} />
      : round && current ? <FeedbackReview view={view} round={round} edits={current} onEdits={onEdits} columns={board?.columns ?? []} columnId={columnId} onColumn={setColumn} t={t} busy={busy} error={error} collecting={collecting} onErrors={() => void collect()}
        note={!scope.team || !round.pictures.length ? undefined : onlyErrors ? t('Das Bild bleibt auf diesem Computer. Im Team kommt nur der Text der Karten an.')
          : t('Die Bilder bleiben auf diesem Computer. Im Team kommen nur die Karten mit deinen Worten an.')} create={create} onOpenCard={onOpenCard}
        ask={readerId => { if (!edits?.changed || window.confirm(t('Deine Änderungen an den Karten verwerfen? Die Karten werden neu geschrieben.'))) void act(() => send({ action: 'ask', roundId: round.id, readerId, language: t.language })); }}
        onContinue={() => { if (!edits?.changed || window.confirm(t('Deine Änderungen an den Karten verwerfen? Die Karten werden neu geschrieben.'))) void start(view.readerId); }}
        onDiscard={() => { if (window.confirm(onlyErrors ? t('Diese Fehler verwerfen? Das Bild wird gelöscht.') : t('Diese Feedback-Runde verwerfen? Text und Bilder werden gelöscht.'))) void act(async () => { await send({ action: 'discard', roundId: round.id }); onEdits(null); onClose(); }); }} />
        : <Start view={view} board={board} team={!!scope.team} photoKey={photoKeys[0] ? comboLabel(photoKeys[0], t.language) : null} t={t} busy={busy} error={error} onStart={readerId => void start(readerId)} collecting={collecting} onErrors={() => void collect()}
          onVoiceSettings={() => { onClose(); onVoiceSettings(); }} />}
  </dialog>;
}

/** Only a click takes the picture, and the words beside it say so. */
function StudioErrors({ game, t, disabled, collecting, onErrors }: { game: string; t: FeedbackText; disabled: boolean; collecting: boolean; onErrors: () => void }) {
  return <section>
    <h3>{t('Fehler aus dem Testspiel')}</h3>
    <p>{t('Branchloom liest die Fehler aus „{0}“ und nimmt dabei ein Bild vom Testspiel auf.', game)}</p>
    <button type="button" className="secondary-button small" disabled={disabled} onClick={onErrors}>{collecting ? t('Fehler werden geholt …') : t('Fehler und Bild holen')}</button>
  </section>;
}

function Start({ view, board, team, photoKey, t, busy, error, collecting, onErrors, onStart, onVoiceSettings }: {
  view: FeedbackView; board: Board | null; team: boolean; photoKey: string | null; t: FeedbackText; busy: boolean; error: string; collecting: boolean; onErrors: () => void; onStart: (readerId: string | null) => void; onVoiceSettings: () => void;
}) {
  const [readerId, setReaderId] = useState(view.readerId ?? nobody), reader = view.readers.find(({ id }) => id === readerId);
  const [speech, setSpeech] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    window.studio.speechSetup().then(({ models, python }) => {
      const ready = models.filter(({ status }) => status === 'ready').map(({ id }) => id);
      if (live) setSpeech(python || speechModelFor(dictationLanguage(), voiceSettings().model, ready) !== null);
    }, () => { if (live) setSpeech(true); });
    return () => { live = false; };
  }, []);
  const denied = !!board && !board.allowed, refused = view.elsewhere ? t('In einem anderen Projekt läuft gerade eine Feedback-Runde. Beende sie dort zuerst.')
    : denied ? t('In diesem Projekt darfst du keine Karten mit Beschreibung anlegen. Das kann der Owner erlauben.') : '';
  return <>
    <div className="feedback-body">
      <p className="feedback-lead">{t('Benutze dein Spiel oder deine App und sag dabei, was dir auffällt. Am Ende werden daraus Karten.')}</p>
      <ul className="feedback-rules">
        <li>{t('Eine kleine Leiste liegt über allem. Ihre Punkte bewegen sich, wenn das Mikrofon dich hört.')}</li>
        <li>{photoKey ? t.rich('Bilder entstehen nur mit {0} oder dem Fotoknopf. Klick auf das kleine Bild, um etwas einzukreisen.', <kbd>{photoKey}</kbd>)
          : t('Bilder entstehen nur mit dem Fotoknopf in der Leiste. Klick auf das kleine Bild, um etwas einzukreisen.')}</li>
        <li>{t('Aus deiner Stimme wird auf diesem Computer Text. Der Ton wird nicht gespeichert.')}</li>
      </ul>
      <label className="feedback-reader">{t('Wer schreibt am Ende die Karten?')}<select value={reader ? readerId : nobody} onChange={event => setReaderId(event.target.value)}>
        {view.readers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}<option value={nobody}>{t('Niemand, nur nach Zeit sortieren')}</option></select>
        {(reader || !team) && <small>{reader ? t('{0} bekommt am Ende den Text, die Bilder und die Titel auf dem Board. Was schon geplant ist, wird keine neue Karte.', reader.name) : t('Text und Bilder bleiben auf diesem Computer.')}</small>}</label>
      {team && <p>{t('Die Bilder bleiben auf diesem Computer. Im Team kommen nur die Karten mit deinen Worten an.')}</p>}
      {refused ? <p className="feedback-note" role="alert">{refused}</p> : speech === false && <p className="feedback-note" role="alert">{t('Es ist noch kein Sprachmodell geladen. Ohne eines wird aus deiner Stimme kein Text.')}</p>}
      {view.studio && <StudioErrors game={view.studio} t={t} disabled={busy || denied} collecting={collecting} onErrors={onErrors} />}
      {error && <p className="feedback-note" role="alert">{error}</p>}
    </div>
    <footer>{speech === false && !refused ? <button type="button" className="primary-button" onClick={onVoiceSettings}>{t('Sprachmodell laden')}</button>
      : <button type="button" className="primary-button" autoFocus disabled={busy || !!refused || speech === null} onClick={() => onStart(reader ? reader.id : null)}>{t('Runde starten')}</button>}</footer>
  </>;
}

function Running({ round, t, busy, error, act }: { round: Round; t: FeedbackText; busy: boolean; error: string; act: (action: 'pause' | 'resume' | 'finish') => void }) {
  const over = round.state === 'finishing', still = round.state === 'paused';
  return <>
    <div className="feedback-body">
      <p>{over ? t('Aus deinen letzten Sätzen wird noch Text.') : still ? t('Gerade hört niemand zu. Bilder kannst du trotzdem machen.') : t('Rede weiter und nimm Bilder auf. Hier kannst du die Runde anhalten oder beenden.')}</p>
      {round.problem && <p className="feedback-note" role="alert">{t(barProblem[round.problem])}</p>}
      {error && <p className="feedback-note" role="alert">{error}</p>}
    </div>
    <footer>
      <button type="button" className="secondary-button" disabled={busy || over} onClick={() => act(still ? 'resume' : 'pause')}>{still ? t('Weiter aufnehmen') : t('Anhalten')}</button>
      <button type="button" className="primary-button" disabled={busy || over} onClick={() => act('finish')}>{t('Runde beenden')}</button>
    </footer>
  </>;
}

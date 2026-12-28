import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Bot, Check, CircleAlert, CircleDashed, CircleStop, Clock3, GitMerge, HelpCircle, LockKeyhole, Play, Reply, RotateCcw, Settings2 } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { readProof, RUN_CUT_OFF, type AgentPost, type CardVoice, type PostProof, type TroubleVoice } from '../../shared/agent-post';
import { findCard, type NamedCard } from '../../shared/manager-post';
import { queueTakesFrom } from '../../shared/queue-route';
import { withOlderRuns } from '../../shared/older-member-runs';
import type { OwnChatRun, OwnStandstill } from '../../shared/team-chat-agent';
import { chatCardState, type ChatCardState, type ResultWay } from '../chat-card-state';
import { chatStartAgent, decideCommands, readChatStart, startFromChat, type ChatStartScope } from '../chat-card-start';
import { failureText } from '../failure-text';
import { memberRunReport } from '../member-run-report';
import { useTeamProjectNews } from '../team-project-news';
import { ModelAnswerText } from './ModelAnswerText';
import { nextCardCopy } from './NextPlannedCard';
import { proofMarks } from './PointProof';
import { pointProofText } from './point-proof-language';
import { clockTime, standstillPhrases } from './standstill-language';
import { claudeCommandPhrases } from './claude-commands-language';
import { chatManagerText } from './team-chat-manager-language';
import './chat-cards.css';

const icons = { gone: CircleDashed, done: Check, running: Bot, stuck: CircleAlert, silent: Clock3, needs: HelpCircle, ended: Check, result: GitMerge, failed: CircleAlert, stopped: CircleStop, waits: Clock3, rests: CircleDashed } satisfies Record<ChatCardState['kind'], typeof Bot>;

const AGAIN_MS = 6_000;

/** `run` leads to the part of the card about its agent, `result` to what this run or result changed. */
export type OpenChatCard = (id: string, run?: boolean, result?: string) => void;

export interface ChatBoard {
  scope: ChatStartScope;
  board?: CollaborativeTeamBoard;
  /** Folder and agent of this device, once they were read. */
  device?: Awaited<ReturnType<typeof readChatStart>>;
  /** Cards that were started here and that the board does not show as running yet. */
  starting: ReadonlySet<string>;
  failures: Readonly<Record<string, string>>;
  /** Without `ready` the click only leads to the card. */
  start: (cardId: string, ready: boolean) => void;
  /** The card whose start waits for the one decision about commands. */
  deciding: string | null;
  /** Null closes the question without a start. */
  decide: (commands: boolean | null) => void;
  /** The last word of an agent on each card, and the runs of this device among them. */
  voices: ReadonlyMap<string, CardVoice>;
  own: readonly OwnChatRun[];
  /** The agents that may not get on, and those of this device among them. */
  troubles: ReadonlyMap<string, TroubleVoice>;
  stuck: readonly OwnStandstill[];
  way: ResultWay;
  /** Lets the agent of this device go on with an answer. */
  goOn: (cardId: string, messageId: string) => void;
}
/** The decision itself is made on the card, in front of the changes. */
const looks: Partial<Record<NonNullable<ChatCardState['act']>, 'Ansehen und übernehmen' | 'Ansehen und senden'>> = { adopt: 'Ansehen und übernehmen', send: 'Ansehen und senden' };
export const ownRunOf = (own: readonly OwnChatRun[], line: NamedCard) => own.find(run => run.cardId.startsWith(line.id));
const SETTLE_MS = 5_000;

/** One reading of the board for all messages that name cards. Nothing is read while no message does. `namedAt` is the time of the newest one. */
export function useChatBoard({ workspaceId, projectId, memberId }: ChatStartScope, active: boolean, canStart: boolean, voices: ReadonlyMap<string, CardVoice>, troubles: ReadonlyMap<string, TroubleVoice>, way: ResultWay, onOpenCard?: OpenChatCard, namedAt = ''): ChatBoard {
  const t = chatManagerText.useText();
  const [board, setBoard] = useState<CollaborativeTeamBoard>();
  const [device, setDevice] = useState<ChatBoard['device']>();
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<Readonly<Record<string, string>>>({});
  const [deciding, setDeciding] = useState<string | null>(null);
  const [own, setOwn] = useState<readonly OwnChatRun[]>([]);
  const [stuck, setStuck] = useState<readonly OwnStandstill[]>([]);
  const live = useRef(false), reading = useRef(false);
  const scope = { workspaceId, projectId, memberId };
  const read = () => {
    if (!active || reading.current || typeof window.studio?.teamBoard !== 'function') return;
    reading.current = true;
    // The chat itself reports a lost connection or access. The last known state stays until then.
    const target = { workspaceId, projectId, expectedMemberId: memberId };
    void window.studio.teamBoard(target).then(next => withOlderRuns(next, () => window.studio.teamMemberRunEvents(target))).then(next => { reading.current = false; if (live.current) setBoard(next); }, () => { reading.current = false; });
  };
  const readDevice = () => {
    if (!active || !canStart || typeof window.studio?.teamAgentSetup !== 'function') return;
    void readChatStart(scope).then(next => { if (live.current) setDevice(next); }, () => undefined);
  };
  useEffect(() => {
    live.current = true;
    read(); readDevice();
    return () => { live.current = false; };
  }, [workspaceId, projectId, memberId, active, canStart]);
  // Folder and agent are chosen on a card, often right beside this chat. Until then it is worth another look.
  const settled = !!device?.folder && !!device.preferred;
  useEffect(() => {
    if (!active || !canStart || settled) return;
    const timer = setInterval(() => { if (!document.hidden) readDevice(); }, AGAIN_MS);
    return () => clearInterval(timer);
  }, [workspaceId, projectId, memberId, active, canStart, settled]);
  useTeamProjectNews(workspaceId, projectId, read, active);
  // A message may come before the board with its card. That is worth one look right away.
  const looked = useRef('');
  useEffect(() => {
    if (!board || reading.current || board.observedAt > namedAt || looked.current === namedAt) return;
    looked.current = namedAt;
    read();
  }, [board, namedAt]);
  const heard = [...[...voices.values()].map(({ post, answer }) => [post.id, answer?.id]), ...[...troubles.values()].map(({ id }) => id)].join();
  useEffect(() => {
    if (!active || !canStart || !heard || typeof window.studio?.teamChatAgent !== 'function') return;
    let current = true;
    void window.studio.teamChatAgent({ ...scope, action: 'list' }).then(({ runs, stuck: held = [] }) => { if (current) { setOwn(runs); setStuck(held); } }, () => undefined);
    return () => { current = false; };
  }, [workspaceId, projectId, memberId, active, canStart, heard]);
  const mark = (cardId: string, on: boolean) => setStarting(current => { const next = new Set(current); if (on) next.add(cardId); else next.delete(cardId); return next; });
  // From here on the board says it.
  useEffect(() => { for (const id of starting) if (board?.cards.some(card => card.id === id && (card.memberRun || card.runningSince))) mark(id, false); }, [board, starting]);

  function begin(cardId: string) {
    setFailures(({ [cardId]: _, ...rest }) => rest);
    mark(cardId, true);
    return (reason: unknown) => {
      if (!live.current) return;
      mark(cardId, false);
      setFailures(current => ({ ...current, [cardId]: memberRunReport(t.language, failureText(reason)) }));
    };
  }
  function goOn(cardId: string, messageId: string) {
    if (starting.has(cardId)) return;
    const failed = begin(cardId);
    window.studio.teamChatAgent({ ...scope, action: 'continue', cardId, messageId }).then(({ runs }) => {
      if (!live.current) return;
      setOwn(runs); read();
      // A short run may be over before the board was read.
      setTimeout(() => { if (live.current) { mark(cardId, false); read(); } }, SETTLE_MS);
    }, failed);
  }
  function start(cardId: string, ready: boolean, decided = false) {
    if (!ready) { onOpenCard?.(cardId, true); return; }
    const card = board?.cards.find(item => item.id === cardId);
    if (!board || !card || starting.has(cardId)) return;
    setDeciding(null);
    const failed = begin(cardId);
    startFromChat(scope, board, card, t.language, decided, run => {
      setTimeout(read, 600);
      run.then(({ startError }) => {
        if (!live.current) return;
        // The run was taken, but its program never began.
        if (startError) failed(new Error(startError)); else mark(cardId, false);
        read();
      }, failed);
    }).then(result => {
      if (result === 'started' || !live.current) return;
      mark(cardId, false); readDevice();
      if (result === 'ask') setDeciding(cardId); else onOpenCard?.(cardId, true);
    }, failed);
  }
  function decide(commands: boolean | null) {
    const cardId = deciding;
    setDeciding(null);
    if (!cardId || commands === null) return;
    void decideCommands(scope, commands).then(() => { if (live.current) { readDevice(); start(cardId, true, true); } }, begin(cardId));
  }
  return { deciding, decide, scope, board, device, starting, failures, start, voices, own, troubles, stuck, way, goOn };
}

/** The cards of a message, with the state they have now. The title in the message is the one from back then. */
export function ChatCards({ cards, at, from, canStart, next, onOpenCard, onAnswer }: { cards: readonly NamedCard[]; /** When the message was written. */ at: string; from: ChatBoard; canStart: boolean; next?: boolean; onOpenCard?: OpenChatCard; onAnswer?: (line: NamedCard) => void }) {
  const t = chatManagerText.useText(), rights = claudeCommandPhrases.useText(), planned = nextCardCopy.useText();
  const { board } = from;
  const rows = cards.map(line => {
    const card = board && findCard(line, board.cards), title = card?.title ?? line.title;
    const voice = from.voices.get(line.id);
    // Neither a shortened board nor one from before the message can prove that a card is gone.
    const state = board && (card || (!board.truncated && board.observedAt > at)) ? chatCardState(board, card, from.scope.memberId, t, { voice, trouble: from.troubles.get(line.id), own: ownRunOf(from.own, line), way: from.way }) : undefined;
    const starting = !!card && from.starting.has(card.id), failure = card && from.failures[card.id];
    const ready = !!(board && card && from.device?.folder && chatStartAgent(board, card, from.device.agents, from.device.preferred));
    const column = next && card && board?.columns.find(row => row.id === card.columnId);
    const automatic = column && (column.startsAgent || queueTakesFrom(board?.queueState, column));
    return { line, card, title, voice, state, starting, failure, ready, column, automatic };
  });
  // Only a confirmed goal has a next step. A partial board cannot disambiguate short IDs.
  const first = next && canStart && board && !board.truncated && board.observedAt >= at
    ? rows.find(row => row.column && !row.automatic && row.state?.open && row.ready && !row.starting && !row.failure) : undefined;
  return <ul className="chat-cards" aria-label={t('Karten in dieser Nachricht')}>{rows.map(row => {
    const { line, card, title, voice, state, starting, failure, ready, automatic } = row;
    const Icon = icons[state?.kind ?? 'rests'];
    return <li key={line.id} data-state={starting ? 'running' : state?.kind} data-act={starting ? undefined : state?.act}>
      <Icon size={16} aria-hidden="true" />
      <div>
        {card && onOpenCard ? <button type="button" className="chat-card-title" onClick={() => onOpenCard(card.id)}>{row === first ? planned('Als Nächstes „{0}“ öffnen', title) : title}</button> : <strong className="chat-card-title">{title}</strong>}
        <span className="chat-card-state">{starting ? t('Wird gestartet …') : state?.label}</span>
        {state?.note && !starting && cards.length === 1 && <span className="chat-card-state">{state.note}</span>}
        {failure && <span className="chat-card-failure" role="alert">{failure}</span>}
      </div>
      {card && state && !starting && (state.open && canStart && !automatic
        ? <button type="button" className="secondary-button chat-card-action" title={t(ready ? 'Dein Agent auf diesem Gerät übernimmt „{0}“.' : 'Wähle zuerst Ordner und Agent an „{0}“.', title)}
          aria-label={`${t(ready || !from.device ? 'Starten' : 'Einrichten')}: ${title}`} disabled={!from.device} onClick={() => from.start(card.id, ready)}>{ready || !from.device ? <Play size={14} aria-hidden="true" /> : <Settings2 size={14} aria-hidden="true" />}{t(ready || !from.device ? 'Starten' : 'Einrichten')}</button>
        : state.act === 'answer' && onAnswer ? <button type="button" className="secondary-button chat-card-action" aria-label={`${t('Antworten')}: ${title}`} onClick={() => onAnswer({ id: line.id, title })}><Reply size={14} aria-hidden="true" />{t('Antworten')}</button>
        : state.act === 'continue' && voice?.answer ? <button type="button" className="secondary-button chat-card-action" title={t('Dein Agent arbeitet mit der Antwort weiter.')} aria-label={`${t('Weiterarbeiten lassen')}: ${title}`}
          onClick={() => from.goOn(card.id, voice.answer!.id)}><Play size={14} aria-hidden="true" />{t('Weiterarbeiten lassen')}</button>
        : <>
          {state.act === 'again' && canStart && ready && <button type="button" className="secondary-button chat-card-action" title={t('Dein Agent auf diesem Gerät übernimmt „{0}“.', title)}
            aria-label={`${t('Noch einmal starten')}: ${title}`} onClick={() => from.start(card.id, true)}><RotateCcw size={14} aria-hidden="true" />{t('Noch einmal starten')}</button>}
          {(state.result || ['ended', 'failed', 'stopped', 'needs', 'stuck'].includes(state.kind)) && onOpenCard
            && <button type="button" className="secondary-button chat-card-action" aria-label={`${t(looks[state.act!] ?? 'Ansehen')}: ${title}`}
              onClick={() => onOpenCard(card.id, !state.result && state.kind !== 'needs', state.result)}>{t(looks[state.act!] ?? 'Ansehen')}<ArrowUpRight size={14} aria-hidden="true" /></button>}
        </>)}
      {card && from.deciding === card.id && canStart && (state?.open || state?.act === 'again') && <div className="chat-card-choice" role="group" aria-label={t('Darf Claude Code auf diesem Computer auch Befehle ausführen, zum Beispiel Tests?')}>
        <strong>{t('Darf Claude Code auf diesem Computer auch Befehle ausführen, zum Beispiel Tests?')}</strong>
        <p>{rights('Gilt für alle Karten dieses Projekts, auch wenn andere sie schreiben. Push und Veröffentlichen bleiben gesperrt.')} {t('Du kannst es in den Projektoptionen ändern.')}</p>
        <div><button type="button" className="secondary-button" onClick={() => from.decide(true)}>{t('Ja, auch Befehle')}</button>
          <button type="button" className="secondary-button" onClick={() => from.decide(false)}>{t('Nein, nur Dateien ändern')}</button>
          <button type="button" className="text-button" onClick={() => from.decide(null)}>{t('Abbrechen')}</button></div>
      </div>}
    </li>;
  })}</ul>;
}

/** What Branchloom found in the work of the agent, point by point. The device that ran it has looked, and it sent no file names. */
function ChatProof({ proof: { shown, of, points } }: { proof: PostProof }) {
  const t = chatManagerText.useText(), about = pointProofText.useText();
  return <div className="chat-proof">
    <p className="point-proof-head" title={about('Branchloom zählt Fundstellen aus diesem Lauf. Ob die Funktion läuft, erfordert eine eigene Prüfung.')}><strong>{about('Fundstellen für {0} von {1}', shown, of)}</strong></p>
    <ul className="point-proof-list">{points.map(({ state, text, words }, index) => {
      const Mark = proofMarks[state];
      return <li key={index} data-state={state}><Mark size={16} aria-hidden="true" /><div><bdi>{text}</bdi>
        {state === 'shown' ? <span className="sr-only">{about('Stelle gefunden')}</span> : <p>{state === 'silent' ? about('Der Agent sagt dazu nichts') : state === 'unproven' ? t('Nicht belegt. In seiner Arbeit war es nicht zu finden.') : <>{about('Noch offen, sagt der Agent')}{words && <>: <bdi>{words}</bdi></>}</>}</p>}</div></li>;
    })}</ul>
    {of > points.length && <p className="point-proof-head">{t('Dazu {0} {0|weiterer Punkt|weitere Punkte}.', of - points.length)}</p>}
  </div>;
}

/** What Branchloom noticed while an agent worked. Its command or its error only the person at that device can read. */
export function AgentTrouble({ post: { kind, trouble }, at, own }: { post: Pick<AgentPost, 'kind' | 'trouble'>; at: string; own?: OwnStandstill }) {
  const t = chatManagerText.useText(), about = standstillPhrases.useText();
  if (!trouble) return kind === 'moves' ? <p>{t('Kommt wieder voran.')}</p> : null;
  const since = clockTime(about, new Date(Date.parse(at) - trouble.count * 60_000).toISOString()), text = own?.kind === trouble.kind ? own.text : '';
  return <><p>{t('Kommt vielleicht nicht weiter.')} {trouble.kind === 'silent' ? about('Seit {0} kommt nichts Neues von ihm.', since)
    : trouble.kind === 'command' ? text ? about('Seit {0} läuft dieser Befehl:', since) : t('Seit {0} läuft derselbe Befehl.', since)
    : text ? about('{0}-mal hintereinander kam dieser Fehler:', trouble.count) : t('{0}-mal hintereinander kam derselbe Fehler.', trouble.count)}</p>
    {text && <><code className="manager-error">{text}</code>
      <small className="protected-message-audience"><LockKeyhole size={12} aria-hidden="true" />{t(trouble.kind === 'command' ? 'Den Befehl siehst nur du.' : 'Den Fehler siehst nur du.')}</small></>}</>;
}

/** What an agent said at the end of its run. Without the right to share it, the chat only knows the fact. */
export function AgentWords({ voice: { post }, own }: { voice: Pick<CardVoice, 'post'>; own?: OwnChatRun }) {
  const t = chatManagerText.useText();
  const kept = !post.text && !post.proof && own?.kind === post.kind && own.text ? readProof(own.text) : undefined, { text, proof } = kept ?? post;
  if (text === RUN_CUT_OFF) return <p>{t(RUN_CUT_OFF)}</p>;
  if (text || proof) return <>
    {text && <p dir="auto"><ModelAnswerText text={text} /></p>}
    {proof && <ChatProof proof={proof} />}
    {kept && <small className="protected-message-audience"><LockKeyhole size={12} aria-hidden="true" />{t('Das siehst nur du. Nicht alle hier dürfen lesen, was in Karten steht.')}</small>}
  </>;
  return <p>{post.kind === 'question' ? t('Hat eine Frage. Lesen kann sie nur {0}.', post.by) : t(post.kind === 'done' ? 'Fertig. Mehr steht auf der Karte.' : 'Ohne Ergebnis beendet. Mehr steht auf der Karte.')}</p>;
}

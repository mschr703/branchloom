import { useEffect, useRef, useState } from 'react';
import { Bot, LockKeyhole, Send, Square } from 'lucide-react';
import type { PrivateChatFinding, PrivateChatRequest, PrivateChatView, TeamChatLine } from '../../shared/cloud-private-chat';
import { deviceManagerErrors as codes, type DeviceManagerScope } from '../../shared/device-manager';
import type { ManagerQuestionPost, ManagerQuestionScope, TeamProjectMessage } from '../../shared/team-project-discussion';
import { TEAM_MESSAGE_LIMIT } from '../../shared/team-message';
import { managerPost } from '../team-mentions';
import { useUiLanguage } from '../ui-language';
import { withProgram } from './AgentIdentity';
import { privateChatFailure } from './cloud-private-chat-language';
import { managerReplyLabel } from './manager-reply-language';
import { questionLabel } from './manager-question-language';
import { ModelAnswerText } from './ModelAnswerText';
import { teamMentionText } from './team-mentions-language';
import './team-manager-answer.css';

type Answer = { text: string; agent: string; finding?: PrivateChatFinding };
/** Keeps a paid answer while the chat shows another topic or is closed. It ends with the conversation. */
export type PreparedAnswers = Map<string, Answer | 'interrupted'>;
type Props = {
  scope: DeviceManagerScope; source: TeamProjectMessage; question: string; chat: TeamChatLine[]; prepared: PreparedAnswers;
  /** Set for the question of a colleague. The server then links the answer to it. */ questions?: ManagerQuestionScope;
  /** Nothing else is being sent and the conversation is confirmed. */ ready: boolean;
  /** The person is still writing to a colleague. Until then the chat sends no other message. */ waits: boolean;
  /** This device answers one question at a time. */ turn: boolean; onWorking: (working: boolean) => void;
  onPost: (body: string) => void; onAnswered: () => void; onError: (reason: unknown) => void; onClose: () => void;
  onOpenCard?: (id: string) => void; onManage?: () => void; onPrivate?: (question: string) => void; onProfile?: () => void;
};
type Phase = 'opening' | 'choose' | 'asking' | 'stopping' | 'ready' | 'sending' | 'uncertain' | 'failed' | 'gone' | 'answered';

const sameQuestion = (a: TeamProjectMessage, b: TeamProjectMessage) => a.id === b.id && a.projectId === b.projectId && a.topicCardId === b.topicCardId &&
  a.authorId === b.authorId && a.body === b.body && a.mutationId === b.mutationId && a.createdAt === b.createdAt;

/** The manager answers below the question. Only this person sees it. Nothing reaches the team before they send it. */
export function TeamManagerAnswer({ scope, source, question, chat, prepared, questions, ready, waits, turn, onWorking, onPost, onAnswered, onError, onClose, onOpenCard, onManage, onPrivate, onProfile }: Props) {
  const language = useUiLanguage();
  const t = teamMentionText.useText(), reply = managerReplyLabel(language);
  const [answer, setAnswer] = useState<Answer | undefined>(() => { const saved = prepared.get(source.id); return typeof saved === 'object' ? saved : undefined; });
  const [phase, setPhase] = useState<Phase>(() => answer ? 'ready' : prepared.has(source.id) ? 'failed' : 'opening');
  const [view, setView] = useState<PrivateChatView>();
  const [failure, setFailure] = useState(() => prepared.get(source.id) === 'interrupted' ? t('Unterbrochen, weil du den Chat verlassen hast.') : '');
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState('');
  const version = useRef(0);
  const ticket = useRef<string | undefined>(undefined);
  const asking = useRef(false);
  const started = useRef(false);
  const attempt = useRef<ManagerQuestionPost | undefined>(undefined);
  const call = (command: { action: 'open' } | { action: 'close' | 'stop'; ticket: string } | Omit<Extract<PrivateChatRequest, { action: 'ask' }>, keyof DeviceManagerScope | 'audience'>) =>
    window.studio.cloudPrivateChat({ ...scope, audience: 'team', ...command } as PrivateChatRequest);
  const profile = view?.profiles.find(item => item.id === view.agentId);
  const save = (next: Answer) => { prepared.set(source.id, next); setAnswer(next); };

  function release() {
    const id = ticket.current;
    ticket.current = undefined;
    if (id) void call({ action: 'close', ticket: id }).catch(() => undefined);
  }
  function fail(reason: unknown) {
    asking.current = false;
    release();
    if (String(reason).includes(codes.denied)) onError(reason);
    setFailure(privateChatFailure(language, reason, t('Der Manager hat nicht geantwortet.')));
    setPhase('failed');
  }
  async function start() {
    const run = ++version.current, stale = () => run !== version.current;
    prepared.delete(source.id);
    onWorking(true);
    setAnswer(undefined); setEditing(false); setFailure(''); setPhase('opening');
    try {
      const opened = await call({ action: 'open' });
      if (!opened) throw Error(codes.denied);
      if (stale()) { void call({ action: 'close', ticket: opened.ticket }).catch(() => undefined); return; }
      ticket.current = opened.ticket;
      setView(opened);
      if (!opened.agentId) { setChosen(opened.suggested ?? opened.profiles[0]?.id ?? ''); setPhase('choose'); return; }
      const agent = opened.profiles.find(item => item.id === opened.agentId)!;
      setPhase('asking'); asking.current = true;
      const next = await call({ action: 'ask', ticket: opened.ticket, agentId: agent.id, question, chat, confirmed: true, language,
        ...(source.topicCardId && opened.cards.some(card => card.id === source.topicCardId) && { cardId: source.topicCardId }) });
      if (stale()) { if (next) void call({ action: 'close', ticket: next.ticket }).catch(() => undefined); return; }
      if (!next?.answer) throw Error(codes.changed);
      asking.current = false;
      ticket.current = next.ticket;
      release();
      save({ text: next.answer, agent: [agent.name, agent.model].filter(Boolean).join(' · '), finding: next.finding });
      setPhase('ready');
    } catch (reason) { if (!stale()) fail(reason); }
  }
  async function choose() {
    const run = version.current;
    setPhase('opening');
    try {
      const settings = await window.studio.deviceManagerSettings(scope);
      if (run !== version.current) return;
      await window.studio.saveDeviceManager({ ...scope, agentId: chosen, expectedRevision: settings.revision,
        ...(settings.deputy && { assignmentId: settings.deputy.id, assignmentRevision: settings.assignmentRevision }) });
      onProfile?.();
      if (run === version.current) { release(); await start(); }
    } catch (reason) { if (run === version.current) fail(reason); }
  }
  function stop() {
    if (!ticket.current) return;
    setPhase('stopping');
    void call({ action: 'stop', ticket: ticket.current }).catch(() => undefined);
  }
  useEffect(() => {
    if (phase !== 'opening' || !turn || started.current) return;
    started.current = true;
    void start();
  }, [turn]);
  const working = phase === 'opening' || phase === 'asking' || phase === 'stopping';
  useEffect(() => { if (!working) onWorking(false); }, [working]);
  useEffect(() => () => {
    started.current = false;
    version.current++;
    if (asking.current) { prepared.set(source.id, 'interrupted'); stop(); asking.current = false; }
    release();
    onWorking(false);
  }, []);

  async function send() {
    if (!answer?.text.trim() || !ready || waits) return;
    const body = managerPost(answer.agent, answer.text);
    if (body.length > TEAM_MESSAGE_LIMIT) return;
    if (!questions) { prepared.delete(source.id); onPost(body); return; }
    setPhase('sending');
    let posted = false;
    try {
      // The server may already have saved an earlier try. Only its own list says so.
      const page = await window.studio.listTeamManagerQuestions({ ...questions, source: source.id });
      const item = page.items[0];
      if (!item || !sameQuestion(item.source, source)) { setPhase('gone'); return; }
      if (item.answer) {
        if (item.answer.mutationId !== attempt.current?.mutationId) { setPhase('answered'); return; }
      } else if (page.full) { setFailure(questionLabel(language)('full')); setPhase('failed'); return; }
      else {
        const command: ManagerQuestionPost = { ...questions, sourceMessageId: source.id, topicCardId: source.topicCardId, sourceDigest: item.sourceDigest, body,
          mutationId: attempt.current?.body === body ? attempt.current.mutationId : crypto.randomUUID() };
        attempt.current = command; posted = true;
        const { message } = await window.studio.answerTeamManagerQuestion(command);
        if (message.managerQuestionId !== source.id || message.mutationId !== command.mutationId || message.body !== body) throw Error();
      }
      prepared.delete(source.id);
      onAnswered();
    } catch (reason) {
      onError(reason);
      setPhase(posted || attempt.current ? 'uncertain' : 'ready');
      if (!posted && !attempt.current) setFailure(questionLabel(language)('unavailable'));
    }
  }
  function close() { prepared.delete(source.id); onClose(); }

  const over = !!answer && managerPost(answer.agent, answer.text).length > TEAM_MESSAGE_LIMIT;
  const { finding } = answer ?? {};
  return <section className="team-manager-answer" aria-label={t('Antwort vom Manager')} aria-busy={working}>
    <header><Bot size={16} aria-hidden /><strong>{t('Antwort vom Manager')}</strong>{answer && <span className="team-manager-answer-agent"><bdi>{answer.agent}</bdi></span>}
      <small><LockKeyhole size={12} aria-hidden />{t('Nur für dich sichtbar')}</small></header>
    {working && <p role="status" className="team-manager-answer-wait">{profile && phase !== 'opening'
      ? t('{0} antwortet …', withProgram(profile.name, profile.kind, language)) : t('Der Manager wird geholt …')}</p>}
    {phase === 'choose' && view && (view.profiles.length ? <>
      <p>{t('Wer soll als Team-Manager antworten?')}</p>
      <div className="team-manager-answer-options">{view.profiles.map(item => <label key={item.id}>
        <input type="radio" name={`team-manager-${source.id}`} checked={item.id === chosen} onChange={() => setChosen(item.id)} />
        <span>{withProgram(item.name, item.kind, language)}{item.model && <small>{item.model}</small>}</span></label>)}</div>
      <small>{t('Deine Auswahl gilt für dieses Projekt. Du änderst sie unter Team, Manager und Agenten.')}</small>
    </> : <p>{t('Auf diesem Gerät gibt es noch keinen Agenten, der antworten kann.')}</p>)}
    {answer && (editing ? <textarea aria-label={t('Antwort vom Manager')} autoFocus rows={5} value={answer.text} maxLength={TEAM_MESSAGE_LIMIT} disabled={phase === 'sending'}
      onChange={event => save({ ...answer, text: event.currentTarget.value })} /> : <p className="team-manager-answer-text"><ModelAnswerText text={answer.text} /></p>)}
    {!!finding?.cards.length && <ul className="team-manager-card-sources" aria-label={reply('cards')}>{finding.cards.map(card => <li key={card.id} className="team-manager-card-source">
      {onOpenCard ? <button type="button" onClick={() => onOpenCard(card.id)}>{card.title}</button> : <strong>{card.title}</strong>}<small>{card.column}</small></li>)}</ul>}
    {finding?.basis === 'general' && <small>{reply('general')}</small>}
    {finding?.basis === 'missing' && <small>{t('Für das Team antwortet der Manager ohne Kartenbeschreibungen, weil nicht alle sie lesen dürfen. Privat kann er sie nutzen.')}</small>}
    {phase === 'uncertain' && <p role="alert">{t('Es ist nicht sicher, ob die Antwort angekommen ist. Sende sie noch einmal, sie erscheint nur einmal.')}</p>}
    {phase === 'answered' && <p role="alert">{t('Auf diese Frage gibt es inzwischen eine Antwort. Deine wurde nicht gesendet.')}</p>}
    {phase === 'gone' && <p role="alert">{t('Die Frage hat sich geändert oder ist nicht mehr da.')}</p>}
    {(phase === 'failed' || phase === 'ready') && failure && <p role="alert">{failure}</p>}
    {phase === 'ready' && waits && <small role="status">{t('Du beantwortest gerade noch eine andere Frage. Danach kannst du diese Antwort senden.')}</small>}
    <div className="team-manager-answer-actions">
      {(phase === 'asking' || phase === 'stopping') && <button type="button" disabled={phase === 'stopping'} onClick={stop}><Square size={13} aria-hidden />{t('Abbrechen')}</button>}
      {phase === 'choose' && (chosen ? <button type="button" className="is-main" onClick={() => void choose()}>
        {t('{0} antworten lassen', view!.profiles.find(item => item.id === chosen)?.name ?? '')}</button>
        : onManage && <button type="button" className="is-main" onClick={onManage}>{t('Agent einrichten')}</button>)}
      {answer && ['ready', 'sending', 'uncertain'].includes(phase) && <button type="button" className="is-main" disabled={!ready || waits || phase === 'sending' || over || !answer.text.trim()}
        onClick={() => void send()}><Send size={14} aria-hidden />{phase === 'sending' ? t('Wird gesendet …') : t('An das Team senden')}</button>}
      {answer && phase === 'ready' && !editing && <button type="button" onClick={() => setEditing(true)}>{t('Bearbeiten')}</button>}
      {phase === 'failed' && <button type="button" className="is-main" disabled={!turn} onClick={() => void start()}>{t('Noch einmal fragen')}</button>}
      {onPrivate && (finding?.basis === 'missing' || phase === 'failed') && <button type="button" onClick={() => onPrivate(question)}>{t('Privat fragen')}</button>}
      {!working && phase !== 'sending' && <button type="button" onClick={close}>{answer && phase === 'ready' ? t('Verwerfen') : t('Schließen')}</button>}
    </div>
  </section>;
}

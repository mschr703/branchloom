import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LockKeyhole, Send, Square } from 'lucide-react';
import type { PrivateChatFinding, PrivateChatRequest, PrivateChatView } from '../../shared/cloud-private-chat';
import { deviceManagerErrors as codes, type DeviceManagerScope } from '../../shared/device-manager';
import { useUiLanguage } from '../ui-language';
import { claudeReason } from '../claude-reason';
import { withProgram } from './AgentIdentity';
import { teamManagerText } from './team-manager-language';
import { teamPeopleText } from './team-people-language';
import { descriptionNote, privateChatText } from './cloud-private-chat-language';
import { managerEntry } from './ManagerNavigation';
import { managerReplyLabel } from './manager-reply-language';
import { ModelAnswerText } from './ModelAnswerText';
import { ProjectPlanningButton } from './ProjectPlanning';
import { projectChatText } from './project-chat-language';
import { ManagerGap } from './ManagerGap';
import { ManagerPrompts, useManagerPromptChoice } from './ManagerPrompts';
import { managerPromptText } from './manager-prompt-language';
import { MemberAgentProfile } from './MemberAgentProfile';
import './cloud-private-chat.css';

const copy = {
  de: ['Nur für dich', 'Agent auswählen', 'Ohne Karte', 'Was möchtest du wissen?',
    'Der gewählte Agent erhält deine Frage und bis zu sechs vorherige Fragen und Antworten. Bei Fragen zum Projekt kommen Titel, Spalte, Priorität, Bereich, Termin und Abschlussdatum von bis zu 300 offenen Karten dazu.',
    'Das Gespräch bleibt außerhalb des Teamchats und endet, wenn du das Projekt verlässt.', 'Privater Chat derzeit nicht verfügbar. Prüfe Verbindung, Projektzugriff und Projektpause.', 'Anfragen in 24 Std.',
    'Verbindung unterbrochen. Das Gespräch erscheint wieder, sobald dein Zugriff geprüft ist.',
    'Keine bestätigte Antwort erhalten. Deine Frage steht noch im Eingabefeld.'],
  en: ['Only you', 'Choose agent', 'No card', 'What would you like to know?',
    'The chosen agent receives your question and up to six previous exchanges. For questions about the project it also receives the title, column, priority, area, planned date and completion date of up to 300 open cards.',
    'This chat stays outside the team chat and ends when you leave the project.', 'Private chat is unavailable. Check your connection, project access and pauses.', 'requests in 24 h',
    'Connection lost. The conversation returns once your access is checked.',
    'No confirmed answer arrived. Your question is still in the input field.'],
  fr: ['Vous seul', 'Choisir un agent', 'Sans carte', 'Quelle est votre question ?',
    'L’agent choisi reçoit votre question et jusqu’à six échanges précédents. Pour les questions sur le projet s’ajoutent le titre, la colonne, la priorité, le domaine, l’échéance et la date de fin de 300 cartes ouvertes au maximum.',
    'La discussion reste privée et se termine quand vous quittez le projet.', 'Discussion privée indisponible. Vérifiez la connexion, les droits et la pause du projet.', 'demandes en 24 h',
    'Connexion interrompue. La discussion revient dès que votre accès est vérifié.',
    'Aucune réponse confirmée. Votre question est toujours dans le champ de saisie.'],
  'zh-CN': ['仅自己可见', '选择智能体', '不附带卡片', '想了解什么？',
    '所选智能体将收到你的问题和最近六轮问答。涉及项目的问题还会附带最多 300 张未归档卡片的标题、列、优先级、范围、计划日期和完成日期。',
    '对话不会发布到团队，离开项目后结束。', '私聊暂不可用。请检查连接、项目权限和暂停状态。', '次请求（24 小时内）',
    '连接已中断。确认访问权限后，对话会重新显示。',
    '未收到已确认的回答。你的问题仍在输入框中。'],
  ru: ['Только для вас', 'Выбрать агента', 'Без карточки', 'Что вы хотите узнать?',
    'Выбранный агент получит ваш вопрос и до шести предыдущих вопросов и ответов. К вопросам о проекте добавляются название, столбец, приоритет, область, срок и дата завершения не более 300 открытых карточек.',
    'Беседа не попадает в командный чат и завершается, когда вы покидаете проект.', 'Личный чат недоступен. Проверьте подключение, доступ и паузу проекта.', 'запросов за 24 часа',
    'Соединение прервано. Беседа вернётся, как только доступ будет проверен.',
    'Подтверждённый ответ не получен. Ваш вопрос остался в поле ввода.'],
} as const;

/** Only when an answer could not cover every open card. */
const coverage = {
  de: ['Berücksichtigt: {cards} von {total} offenen Karten', 'Berücksichtigt: nur {cards} Karten. Das Projekt hat mehr.'],
  en: ['Considered: {cards} of {total} open cards', 'Considered: only {cards} cards. The project has more.'],
  fr: ['Prises en compte : {cards} cartes ouvertes sur {total}', 'Prises en compte : seulement {cards} cartes. Le projet en contient davantage.'],
  'zh-CN': ['已参考 {total} 张未归档卡片中的 {cards} 张', '仅参考了 {cards} 张卡片，项目中还有更多。'],
  ru: ['Учтено открытых карточек: {cards} из {total}', 'Учтено только {cards} карточек. В проекте есть ещё.'],
} as const;

const maxQuestion = 1200;
type Props = DeviceManagerScope & { projectName?: string; initialQuestion?: string; onPrivateWork: (busy: boolean) => void;
  onOpenCard?: (cardId: string) => void; onPlanApplied?: () => void;
  /** The conversation waits behind the other tabs or a closed chat. Its text needs a fresh check on return. */ active?: boolean };
type Pair = { question: string; answer: string; agent: string; card?: string; finding?: PrivateChatFinding };

export function CloudPrivateChat(props: Props) {
  return <Conversation key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function Conversation({ workspaceId, projectId, memberId, projectName, initialQuestion, onPrivateWork, onOpenCard, onPlanApplied, active = true }: Props) {
  const language = useUiLanguage();
  const [privateLabel, choose, none, placeholder, context, privacy, unavailable, attempts, offline, unanswered] = copy[language];
  const t = teamManagerText[language], chat = projectChatText[language], replyText = managerReplyLabel(language);
  const phrase = privateChatText.useText();
  const scope = useMemo(() => ({ workspaceId, projectId, memberId }), [workspaceId, projectId, memberId]);
  const [view, setView] = useState<PrivateChatView>();
  const [question, setQuestion] = useState(initialQuestion ?? '');
  const [cardId, setCardId] = useState('');
  const [history, setHistory] = useState<Pair[]>([]);
  const [busy, setBusy] = useState<'open' | 'select' | 'ask' | 'stop'>();
  const [error, setError] = useState('');
  const [paused, setPaused] = useState<'checking' | 'offline'>();
  const activeRef = useRef(active);
  activeRef.current = active;
  const request = useRef(0);
  const pendingCheck = useRef<symbol | undefined>(undefined);
  const visit = useRef(0);
  const ticket = useRef<string | undefined>(undefined);
  const stopping = useRef(false);
  const offered = useRef(initialQuestion);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const agent = view?.profiles.find(p => p.id === view.agentId);
  const card = view?.cards.find(c => c.id === cardId);
  const limit = !!view && view.attempts >= view.limit;
  const promptChoice = useManagerPromptChoice(question, JSON.stringify([agent?.id, cardId, view?.ticket]));
  const maySend = active && !!agent && !busy && !paused && !limit && !!question.trim() && question.length <= maxQuestion && (!cardId || !!card);
  const promptScope = [workspaceId, projectId, memberId].every(id => id && id.trim() === id);
  const held = !!question.trim() || !!history.length || busy === 'ask' || busy === 'stop';
  useLayoutEffect(() => { onPrivateWork(held); return () => onPrivateWork(false); }, [held, onPrivateWork]);
  useLayoutEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [history, busy, paused, active]);

  function close(id = ticket.current) {
    if (!id) return;
    return window.studio.cloudPrivateChat({ ...scope, action: 'close', ticket: id }).catch(() => undefined);
  }
  function explain(reason: unknown, fallback: string) {
    const detail = String(reason);
    const messages = [[codes.limit, t.limit], [codes.changed, t.changed], [codes.input, t.input], [codes.cancelled, t.cancelled],
      [codes.stop, t.stopError], [codes.cleanup, t.cleanup], [codes.busy, t.busy]] as const;
    return messages.find(([code]) => detail.includes(code))?.[1] ?? claudeReason(language, reason) ?? fallback;
  }
  const failed = (reason: unknown, ...expected: string[]) => expected.some(code => String(reason).includes(code));
  function end(reason: unknown) {
    pendingCheck.current = undefined;
    request.current++;
    void close();
    ticket.current = undefined;
    setView(undefined); setHistory([]); setCardId(''); setBusy(undefined); setPaused(undefined);
    if (failed(reason, codes.denied)) setQuestion('');
    setError(explain(reason, unavailable));
  }
  /** A ticket can survive several tab visits. Only the latest visible check may resume the chat. */
  async function check() {
    const current = ticket.current;
    if (!current || !activeRef.current || document.hidden || pendingCheck.current) return;
    const checkId = Symbol();
    pendingCheck.current = checkId;
    const valid = () => pendingCheck.current === checkId && ticket.current === current && activeRef.current && !document.hidden;
    try {
      await window.studio.cloudPrivateChat({ ...scope, action: 'check', ticket: current });
      if (valid()) setPaused(undefined);
    } catch (reason) {
      if (!valid()) return;
      if (failed(reason, codes.denied, codes.changed)) end(reason);
      else setPaused('offline');
    } finally {
      if (pendingCheck.current === checkId) pendingCheck.current = undefined;
    }
  }
  async function send(command: Extract<PrivateChatRequest, { action: 'open' | 'select' | 'ask' }>) {
    const version = ++request.current;
    const started = visit.current;
    stopping.current = false;
    setBusy(command.action); setError('');
    try {
      const next = await window.studio.cloudPrivateChat(command);
      if (request.current !== version) { if (next) void close(next.ticket); return; }
      if (!next || next.workspaceId !== workspaceId || next.projectId !== projectId || next.memberId !== memberId ||
        (command.action !== 'open' && next.agentId !== command.agentId)) throw Error(codes.denied);
      if (ticket.current !== next.ticket) pendingCheck.current = undefined;
      ticket.current = next.ticket;
      const verify = !activeRef.current || document.hidden || started !== visit.current;
      setView(next); setBusy(undefined); setPaused(verify ? 'checking' : undefined);
      if (verify) void check();
      if (command.action !== 'ask') {
        setHistory([]);
        if (command.action === 'open') setCardId('');
        return;
      }
      const answer = next.answer;
      if (!answer || !agent) throw Error(codes.changed);
      if (stopping.current) { setError(t.cancelled); return; }
      setHistory(previous => [...previous, { question: command.question, answer, agent: agent.name, card: card?.title, finding: next.finding }]);
      // A question from the feed may have been added below the one just answered.
      setQuestion(current => current.trimStart().startsWith(command.question)
        ? current.trimStart().slice(command.question.length).trimStart() : current);
    } catch (reason) {
      if (request.current !== version) return;
      if (!ticket.current || failed(reason, codes.denied, codes.stop, codes.cleanup)) { end(reason); return; }
      setBusy(undefined);
      setError(explain(reason, unanswered));
      // The device may have ended this conversation. Unless the reason rules that out, check before showing it again.
      if (!failed(reason, codes.limit, codes.input, codes.timeout, codes.cancelled, codes.busy)) setPaused('checking');
      void check();
    }
  }
  /** The original call still reports whether its process really ended. */
  function stop() {
    if (!ticket.current) return;
    stopping.current = true;
    setBusy('stop');
    void window.studio.cloudPrivateChat({ ...scope, action: 'stop', ticket: ticket.current }).catch(() => undefined);
  }
  const open = () => send({ ...scope, action: 'open' });
  useLayoutEffect(() => {
    void open();
    return () => { request.current++; void close(); ticket.current = undefined; };
  }, [scope]);
  useLayoutEffect(() => {
    const poll = () => {
      if (active && !document.hidden) { void check(); return; }
      visit.current++;
      pendingCheck.current = undefined;
      setPaused('checking');
    };
    poll();
    if (!active) return;
    const timer = setInterval(() => void check(), 4_000);
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [scope, active]);
  useLayoutEffect(() => { if (active && agent && !busy) input.current?.focus(); }, [active, agent, busy]);
  useLayoutEffect(() => {
    if (initialQuestion && initialQuestion !== offered.current)
      setQuestion(own => own.trim() ? own.trimEnd() + '\n\n' + initialQuestion : initialQuestion);
    offered.current = initialQuestion;
  }, [initialQuestion]);
  function ask() {
    if (!maySend || !view || !agent) return;
    void send({ ...scope, action: 'ask', ticket: view.ticket, agentId: agent.id, question: question.trim(),
      ...(card && { cardId: card.id }), confirmed: true, language });
  }
  function evidence({ basis, unproven, cards, evaluated, opened, organize }: PrivateChatFinding, newest: boolean) {
    const [counted, partly] = coverage[language];
    return <>
      {!!cards.length && <ul aria-label={replyText('cards')}>{cards.map(entry => {
        const number = '#' + entry.id.slice(0, 8);
        return <li key={entry.id}>{onOpenCard ? <button type="button" onClick={() => onOpenCard(entry.id)}
          aria-label={`${teamPeopleText[language].openCard.replace('{card}', () => entry.title)}, ${entry.column}, ${number}`}>{entry.title}</button>
          : <strong>{entry.title}</strong>}<small>{entry.column} · {number}</small></li>;
      })}</ul>}
      {basis === 'general' ? <small>{chat.generalBasis}</small> : unproven && basis !== 'missing' && !cards.length && <small>{chat.unprovenBasis}</small>}
      {!!opened && <small>{phrase('{0} {0|Beschreibung|Beschreibungen} gelesen', opened)}</small>}
      {evaluated && <small>{(evaluated.total === undefined ? partly : counted).replace('{cards}', String(evaluated.cards)).replace('{total}', String(evaluated.total))}</small>}
      {organize && newest && (view?.mayOrder ? <ProjectPlanningButton organize className="secondary-button small" chatGoal={organize} disabled={!!busy}
        scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }} onApplied={onPlanApplied} onOpenCard={onOpenCard} />
        : <small>{replyText('organizeAdmin')}</small>)}
    </>;
  }
  return <section className="cloud-private-chat" aria-label={privateLabel}>
    <header><div><strong><LockKeyhole size={15} aria-hidden />{privateLabel}</strong>
      {!!history.length && !paused && <button type="button" className="text-button" disabled={!!busy}
        onClick={() => void open()}>{chat.newChat}</button>}</div><small>{privacy}</small></header>
    <div className="cloud-private-log" role="log" ref={log}>
      {paused && <p role="status">{paused === 'offline' ? offline : t.checkingAccess}</p>}
      {!paused && history.map((pair, i) => <div key={i}>
        <strong>{chat.you}{pair.card && <> · <bdi>{pair.card}</bdi></>}</strong><p dir="auto">{pair.question}</p>
        <strong><bdi>{pair.agent}</bdi></strong><p dir="auto"><ModelAnswerText text={pair.answer} /></p>
        {pair.finding && evidence(pair.finding, i === history.length - 1)}
      </div>)}
      {busy && <p role="status">{busy === 'open' ? t.checkingAccess : busy === 'ask' ? t.answering : t.loading}</p>}
      {error && <p role="alert">{error}{!view && <> <button type="button" className="text-button" disabled={!!busy}
        onClick={() => void open()}>{chat.retry}</button></>}</p>}
    </div>
    {view && <div className="cloud-private-compose">
      <div>
        <select aria-label={choose} value={agent?.id ?? ''} disabled={!!busy || !!paused || !view.profiles.length}
          onChange={event => {
            if (history.length && !window.confirm(managerEntry[language].change)) return;
            void send({ ...scope, action: 'select', ticket: view.ticket, agentId: event.currentTarget.value });
          }}>
          <option value="" disabled>{choose}</option>
          {view.profiles.map(profile => <option key={profile.id} value={profile.id}>{withProgram(profile.name, profile.kind, language)}{profile.model && ' · ' + profile.model}</option>)}
        </select>
        {!view.profiles.length && <MemberAgentProfile forManager disabled={!!busy} onSaved={() => void open()} />}
        {!paused && (!!view.cards.length || !!cardId) && <select aria-label={teamPeopleText[language].card} value={cardId} disabled={!!busy}
          onChange={event => setCardId(event.currentTarget.value)}>
          <option value="">{none}</option>
          {cardId && !card && <option value={cardId} disabled>{managerPromptText(language)('missingCard')}</option>}
          {view.cards.map(entry => <option key={entry.id} value={entry.id}>{entry.title} · {entry.column} · #{entry.id.slice(0, 6)}</option>)}
        </select>}
      </div>
      {!paused && <ManagerGap agentId={agent?.id ?? view.missingAgentId} usable={view.profiles.map(profile => profile.id)}
        disabled={!!busy} onChanged={() => void open()} />}
      {view.truncated && <small>{t.partial}</small>}
      <small>{[context, phrase(descriptionNote[view.descriptions]), t.warning].join(language === 'zh-CN' ? '' : ' ')}</small>
      {active && !paused && agent && promptScope && projectName?.trim() && <ManagerPrompts mode="cloud" key={JSON.stringify([agent.id, cardId])}
        scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }} project={projectName}
        choice={promptChoice} hasCards={view.cards.length > 0} partial={view.truncated} mayPlanIdeas={view.mayOrder === true}
        disabled={!!busy || limit || (!!cardId && !card)} text={question} onPlanApplied={onPlanApplied}
        onDraft={draft => { setQuestion(draft); input.current?.focus(); }} />}
      <textarea id="cloud-private-message" ref={input} rows={3} value={question} maxLength={maxQuestion}
        disabled={!!busy} aria-label={privateLabel} placeholder={placeholder} onChange={event => setQuestion(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault(); event.stopPropagation();
          if (!event.repeat) ask();
        }} />
      <div><small>{question.length > maxQuestion ? `${question.length} / ${maxQuestion}` : limit ? t.limit : `${view.attempts} / ${view.limit} ${attempts}`}</small>
        {busy === 'ask' || busy === 'stop' ? <button className="secondary-button" type="button" disabled={busy === 'stop'}
          onClick={stop}><Square size={15} aria-hidden />{t.stop}</button>
          : <button type="button" data-dictation-send="private" data-dictation-field="cloud-private-message" className="primary-button" disabled={!maySend} onClick={ask}>
            <Send size={15} aria-hidden />{t.send}</button>}
      </div>
    </div>}
  </section>;
}

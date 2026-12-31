import { ChatStamp, useOwnChatPortrait } from './ChatStamp';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LockKeyhole, Send, Square } from 'lucide-react';
import type { PrivateChatFinding, PrivateChatRequest, PrivateChatView } from '../../shared/cloud-private-chat';
import { asksToSplit } from '../../shared/chat-split-request';
import { containsPrivateProjectName } from '../../shared/team-project-profile';
import { deviceManagerErrors as codes, type DeviceManagerScope } from '../../shared/device-manager';
import { useUiLanguage } from '../ui-language';
import { useChatPosition } from '../use-chat-position';
import { requireProjectMember } from '../project-member';
import { withProgram } from './AgentIdentity';
import { teamManagerText } from './team-manager-language';
import { teamPeopleText } from './team-people-language';
import { managerExamples, descriptionNote, privateChatFailure, privateChatText } from './cloud-private-chat-language';
import { managerEntry } from './ManagerNavigation';
import { managerReplyLabel } from './manager-reply-language';
import { ModelAnswerText } from './ModelAnswerText';
import { ProjectPlanningButton } from './ProjectPlanning';
import { projectChatText } from './project-chat-language';
import { QuestionStatus } from './QuestionStatus';
import { settingNote } from './setup-hint-language';
import { ManagerGap } from './ManagerGap';
import { ManagerPrompts, useManagerPromptChoice } from './ManagerPrompts';
import { managerPromptText } from './manager-prompt-language';
import { MemberAgentProfile } from './MemberAgentProfile';
import './cloud-private-chat.css';

const copy = {
  de: ['Nur für dich', 'Agent auswählen', 'Ohne Karte', 'Was möchtest du wissen?',
    'Der gewählte Agent erhält deine Frage und bis zu sechs vorherige Fragen und Antworten. Bei Fragen zum Projekt kommen Titel, Spalte, Priorität, Bereich, Termin und Abschlussdatum von bis zu 300 offenen Karten dazu. Auch dabei ist, worauf sie warten und wie ihr letzter Agentenlauf steht. Außerdem bekommt er die nächsten Termine, zu denen der Manager eingeladen ist, mit Zeit, Beteiligten und Agenda.',
    'Das Gespräch bleibt außerhalb des Teamchats und endet, wenn du das Projekt verlässt.', 'Privater Chat derzeit nicht verfügbar. Prüfe Verbindung, Projektzugriff und Projektpause.', 'Anfragen in 24 Std.',
    'Verbindung unterbrochen. Das Gespräch erscheint wieder, sobald dein Zugriff geprüft ist.',
    'Keine bestätigte Antwort erhalten.'],
  en: ['Only you', 'Choose agent', 'No card', 'What would you like to know?',
    'The chosen agent receives your question and up to six previous exchanges. For questions about the project it also receives the title, column, priority, area, planned date and completion date of up to 300 open cards. It also learns what they are waiting for and how their last agent run stands. It also receives the next events the manager is invited to, with time, people and agenda.',
    'This chat stays outside the team chat and ends when you leave the project.', 'Private chat is unavailable. Check your connection, project access and pauses.', 'requests in 24 h',
    'Connection lost. The conversation returns once your access is checked.',
    'No confirmed answer arrived.'],
  fr: ['Vous seul', 'Choisir un agent', 'Sans carte', 'Quelle est votre question ?',
    'L’agent choisi reçoit votre question et jusqu’à six échanges précédents. Pour les questions sur le projet s’ajoutent le titre, la colonne, la priorité, le domaine, l’échéance et la date de fin de 300 cartes ouvertes au maximum, ainsi que ce qu’elles attendent et l’état de leur dernière exécution d’agent. Il reçoit aussi les prochains événements auxquels le gestionnaire est invité, avec horaire, participants et ordre du jour.',
    'La discussion reste privée et se termine quand vous quittez le projet.', 'Discussion privée indisponible. Vérifiez la connexion, les droits et la pause du projet.', 'demandes en 24 h',
    'Connexion interrompue. La discussion revient dès que votre accès est vérifié.',
    'Aucune réponse confirmée.'],
  'zh-CN': ['仅自己可见', '选择智能体', '不附带卡片', '想了解什么？',
    '所选智能体将收到你的问题和最近六轮问答。涉及项目的问题还会附带最多 300 张未归档卡片的标题、列、优先级、范围、计划日期和完成日期，以及它们在等待什么和最近一次智能体运行的状态。还会附带管理器受邀参加的近期日程，包括时间、参与者和议程。',
    '对话不会发布到团队，离开项目后结束。', '私聊暂不可用。请检查连接、项目权限和暂停状态。', '次请求（24 小时内）',
    '连接已中断。确认访问权限后，对话会重新显示。',
    '未收到已确认的回答。'],
  ru: ['Только для вас', 'Выбрать агента', 'Без карточки', 'Что вы хотите узнать?',
    'Выбранный агент получит ваш вопрос и до шести предыдущих вопросов и ответов. К вопросам о проекте добавляются название, столбец, приоритет, область, срок и дата завершения не более 300 открытых карточек, а также то, чего они ожидают и чем закончился их последний запуск агента. Он получит и ближайшие события, на которые приглашён менеджер, со временем, участниками и повесткой.',
    'Беседа не попадает в командный чат и завершается, когда вы покидаете проект.', 'Личный чат недоступен. Проверьте подключение, доступ и паузу проекта.', 'запросов за 24 часа',
    'Соединение прервано. Беседа вернётся, как только доступ будет проверен.',
    'Подтверждённый ответ не получен.'],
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
/** What another part of the app hands over. `send`: the person already pressed Enter there. */
export type QuestionForManager = { text: string; cardId?: string | null; send?: boolean };
type Props = DeviceManagerScope & { projectName?: string; initialQuestion?: QuestionForManager; onPrivateWork: (busy: boolean) => void;
  onOpenCard?: (cardId: string) => void; onPlanApplied?: () => void;
  /** Opens an editable team draft only. The team composer owns sending. */
  onPrepareTeamPlan?: (text: string) => boolean;
  /** The conversation waits behind the other tabs or a closed chat. Its text needs a fresh check on return. */ active?: boolean };
type Pair = { question: string; answer: string; askedAt: string; repliedAt: string; agent: string; card?: string; finding?: PrivateChatFinding };
type Outgoing = { question: string; agentId: string; ticket: string; cardId?: string; card?: string };

export function CloudPrivateChat(props: Props) {
  return <Conversation key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

/** No response, transcript, card or source enters the team draft. Only the person can put text in the preview. */
function TeamPlanPreview({ question, prepare, scope }: { question: string; prepare: (text: string) => boolean; scope: DeviceManagerScope }) {
  const phrase = privateChatText.useText();
  const language = useUiLanguage();
  const [goal, setGoal] = useState('');
  const [open, show] = useState(false);
  const [notice, setNotice] = useState<'checking' | 'changed' | 'readOnly'>();
  const pending = useRef(false), live = useRef(false), handover = useRef(prepare);
  useLayoutEffect(() => { handover.current = prepare; });
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const prefix = '@Manager ' + phrase('Bitte teile dieses Ziel in mehrere Karten auf. Zeig uns zuerst den Entwurf.') + '\n\n';
  const limit = maxQuestion - prefix.length;
  const privateText = (text: string) => containsPrivateProjectName(text) || /@|:\/\/|\bwww\.|\]\(|[\u0000-\u0008\u000b-\u001f\u007f]/iu.test(text);
  const blocked = privateText(goal);
  const checking = notice === 'checking';
  const ready = !!goal.trim() && goal.length <= limit && !blocked;
  async function openDraft() {
    if (!ready || pending.current) return;
    pending.current = true; setNotice('checking');
    try {
      // Check the reader before even passing the reviewed text to the other composer.
      const { member, projects } = await window.studio.teamWorkspace(scope.workspaceId);
      if (!live.current) return;
      requireProjectMember(member, scope.workspaceId, scope.memberId);
      const project = projects.find(row => row.id === scope.projectId);
      if (!project || document.hidden) { setNotice('changed'); return; }
      if (project.archived || !project.canEditDraft) { setNotice('readOnly'); return; }
      setNotice(undefined);
      if (handover.current(prefix + goal.trim())) { setGoal(''); show(false); }
    } catch { if (live.current) setNotice('changed'); }
    finally { pending.current = false; }
  }
  return <div className="cloud-plan-preview">
    <button className="text-button" type="button" aria-expanded={open} disabled={checking} onClick={() => show(!open)}>
      {phrase('Mit dem Team-Manager aufteilen')}</button>
    {open && <>
      <small>{phrase('Alle im Projekt sehen die Nachricht, wenn du sie im Teamchat sendest. Die private Antwort und ihre Quellen bleiben hier.')}</small>
      <label>{phrase('Vorschau für den Teamchat')}
        <span>{prefix.trimEnd()}</span>
        <textarea rows={3} autoFocus disabled={checking} value={goal} maxLength={limit} placeholder={phrase('Was soll das Team planen?')}
          onChange={event => setGoal(event.currentTarget.value)} />
      </label>
      {blocked && <small role="alert">{phrase('Entferne Links, Erwähnungen und private Angaben aus dem Ziel.')}</small>}
      {!goal && question.length <= limit && !privateText(question) && <button className="text-button" type="button"
        onClick={() => setGoal(question)}>{phrase('Meine letzte Frage einsetzen')}</button>}
      <button type="button" className="secondary-button small" disabled={!ready || checking}
        onClick={() => void openDraft()}>{phrase('Als Entwurf im Teamchat öffnen')}</button>
      {checking && <small role="status">{teamManagerText[language].checkingAccess}</small>}
      {(notice === 'changed' || notice === 'readOnly') && <small role="alert">
        {notice === 'changed' ? projectChatText[language].accessChanged : teamPeopleText[language].needDraft}</small>}
    </>}
  </div>;
}

function Conversation({ workspaceId, projectId, memberId, projectName, initialQuestion, onPrivateWork, onOpenCard, onPlanApplied, onPrepareTeamPlan, active = true }: Props) {
  const language = useUiLanguage();
  const [privateLabel, choose, none, placeholder, context, privacy, unavailable, attempts, offline, unanswered] = copy[language];
  const t = teamManagerText[language], chat = projectChatText[language], replyText = managerReplyLabel(language);
  const phrase = privateChatText.useText();
  const scope = useMemo(() => ({ workspaceId, projectId, memberId }), [workspaceId, projectId, memberId]);
  const [view, setView] = useState<PrivateChatView>();
  const [question, setQuestion] = useState(initialQuestion?.text ?? '');
  const [draftAgent, bindDraft] = useState<string>();
  const [cardId, setCardId] = useState(initialQuestion?.cardId ?? '');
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
  /** Opening got no answer at all, so the next check tries again. */
  const unreached = useRef(false);
  const offered = useRef(initialQuestion);
  // Editing or replacing a draft cancels the original submission, even if the same text returns.
  const pendingSend = useRef(initialQuestion?.send ? initialQuestion : undefined);
  const [outgoing, setOutgoing] = useState<Outgoing>();
  const sending = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const agent = view?.profiles.find(p => p.id === view.agentId);
  const card = view?.cards.find(c => c.id === cardId);
  const limit = !!view && view.attempts >= view.limit;
  const promptChoice = useManagerPromptChoice(question, JSON.stringify([agent?.id, cardId, view?.ticket]));
  const changedAgent = !!question.trim() && !!agent && !!draftAgent && agent.id !== draftAgent;
  const mayAsk = active && !!agent && !busy && !paused && !limit && !changedAgent && (!cardId || !!card);
  const maySend = mayAsk && !!question.trim() && question.length <= maxQuestion;
  const promptScope = [workspaceId, projectId, memberId].every(id => id && id.trim() === id);
  const held = !!question.trim() || !!history.length || !!outgoing;
  const holds = useRef(held);
  holds.current = held;
  useLayoutEffect(() => { onPrivateWork(held); return () => onPrivateWork(false); }, [held, onPrivateWork]);
  const keepPlace = useChatPosition(log, '.cloud-private-pair > *');
  useLayoutEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; keepPlace(); }, [history, busy, paused, active, keepPlace]);

  function close(id = ticket.current) {
    if (!id) return;
    return window.studio.cloudPrivateChat({ ...scope, action: 'close', ticket: id }).catch(() => undefined);
  }
  const explain = (reason: unknown, fallback: string) => privateChatFailure(language, reason, fallback);
  const failed = (reason: unknown, ...expected: string[]) => expected.some(code => String(reason).includes(code));
  function end(reason: unknown) {
    pendingCheck.current = undefined;
    request.current++;
    void close();
    ticket.current = undefined;
    pendingSend.current = undefined;
    sending.current = false; setOutgoing(undefined);
    setView(undefined); setHistory([]); setBusy(undefined); setPaused(undefined);
    if (failed(reason, codes.denied)) { setQuestion(''); setCardId(''); }
    unreached.current = failed(reason, codes.unavailable);
    setError(explain(reason, unavailable));
  }
  /** A ticket can survive several tab visits. Only the latest visible check may resume the chat. */
  async function check() {
    const current = ticket.current;
    if (!activeRef.current || document.hidden || pendingCheck.current) return;
    if (!current) { if (unreached.current) void open(true); return; }
    const checkId = Symbol();
    pendingCheck.current = checkId;
    const valid = () => pendingCheck.current === checkId && ticket.current === current && activeRef.current && !document.hidden;
    try {
      await window.studio.cloudPrivateChat({ ...scope, action: 'check', ticket: current });
      if (valid()) setPaused(undefined);
    } catch (reason) {
      if (!valid()) return;
      // Nothing is lost if an empty conversation starts again. The person need not hear about it.
      if (failed(reason, codes.changed) && !holds.current) { ticket.current = undefined; void open(true); }
      else if (failed(reason, codes.denied, codes.changed)) end(reason);
      else setPaused('offline');
    } finally {
      if (pendingCheck.current === checkId) pendingCheck.current = undefined;
    }
  }
  /** `again`: a repeated attempt after an outage. The note stays until somebody answers. */
  async function send(command: Extract<PrivateChatRequest, { action: 'open' | 'select' | 'ask' }>, again = false) {
    const version = ++request.current;
    const started = visit.current;
    const askedAt = new Date().toISOString();
    stopping.current = false; unreached.current = false;
    if (command.action !== 'ask') setOutgoing(undefined);
    if (!again) { setBusy(command.action); setError(''); }
    try {
      const next = await window.studio.cloudPrivateChat(command);
      if (request.current !== version) { if (next) void close(next.ticket); return; }
      if (!next || next.workspaceId !== workspaceId || next.projectId !== projectId || next.memberId !== memberId ||
        (command.action !== 'open' && next.agentId !== command.agentId)) throw Error(codes.denied);
      if (ticket.current !== next.ticket) pendingCheck.current = undefined;
      ticket.current = next.ticket;
      const verify = !activeRef.current || document.hidden || started !== visit.current;
      setView(next); setBusy(undefined); setError(''); setPaused(verify ? 'checking' : undefined);
      if (verify) void check();
      if (command.action !== 'ask') {
        setHistory([]);
        return;
      }
      const answer = next.answer;
      if (!answer || !agent) throw Error(codes.changed);
      if (stopping.current) { setError(t.cancelled); setQuestion(current => current || command.question); return; }
      setOutgoing(undefined);
      const repliedAt = new Date().toISOString();
      setHistory(previous => [...previous, { question: command.question, answer, askedAt, repliedAt, agent: agent.name,
        card: view?.cards.find(row => row.id === command.cardId)?.title, finding: next.finding }]);
    } catch (reason) {
      if (request.current !== version) return;
      if (!ticket.current || failed(reason, codes.denied, codes.stop, codes.cleanup)) { end(reason); return; }
      setBusy(undefined);
      setError(explain(reason, unanswered));
      if (command.action === 'ask' && (command.cardId ?? '') === cardId) setQuestion(current => current || command.question);
      // The device may have ended this conversation. Unless the reason rules that out, check before showing it again.
      if (!failed(reason, codes.limit, codes.input, codes.timeout, codes.cancelled, codes.busy)) setPaused('checking');
      void check();
    } finally { if (version === request.current && command.action === 'ask') sending.current = false; }
  }
  /** The original call still reports whether its process really ended. */
  function stop() {
    if (!ticket.current) return;
    stopping.current = true;
    setBusy('stop');
    void window.studio.cloudPrivateChat({ ...scope, action: 'stop', ticket: ticket.current }).catch(() => undefined);
  }
  const open = (again?: boolean) => send({ ...scope, action: 'open' }, again);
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
    if (initialQuestion === offered.current) return;
    offered.current = initialQuestion;
    pendingSend.current = undefined;
    if (!initialQuestion) return;
    const { text, cardId: subject } = initialQuestion;
    if (text) setQuestion(own => own.trim() ? own.trimEnd() + '\n\n' + text : text);
    const target = subject === undefined && !initialQuestion.send ? cardId : subject ?? '';
    const answering = busy === 'ask' || busy === 'stop';
    if (question.trim()) return;
    // Keep an unavailable card selected so its question cannot silently become a project question.
    setCardId(target);
    if (initialQuestion.send && !answering) pendingSend.current = initialQuestion;
  }, [initialQuestion]);
  function editQuestion(text: string) {
    pendingSend.current = undefined;
    if (!text.trim()) bindDraft(undefined);
    setQuestion(text);
  }
  function ask(text = question.trim(), retry?: Outgoing) {
    if (!mayAsk || sending.current || !text || text.length > maxQuestion || !view || !agent) return;
    if (retry && (retry.ticket !== view.ticket || retry.agentId !== agent.id)) return;
    const target = retry ? retry.cardId : card?.id;
    const title = view.cards.find(row => row.id === target)?.title;
    if (target && !title) return;
    sending.current = true;
    pendingSend.current = undefined;
    setOutgoing({ question: text, agentId: agent.id, ticket: view.ticket, cardId: target, card: title });
    if (!retry || question.trim() === text && cardId === (target ?? '')) { setQuestion(''); bindDraft(undefined); }
    input.current?.focus({ preventScroll: true });
    void send({ ...scope, action: 'ask', ticket: view.ticket, agentId: agent.id, question: text,
      ...(target && { cardId: target }), confirmed: true, language });
  }
  // The question was already sent elsewhere. It only waited for the access check, and it goes out once.
  useEffect(() => {
    const waiting = pendingSend.current;
    if (waiting && mayAsk && question.trim() === waiting.text.trim() && cardId === (waiting.cardId ?? '')) ask();
  }, [mayAsk, question, cardId]);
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
  const started = !!history.length || !!outgoing;
  const portrait = useOwnChatPortrait(active && !!view && !paused && started, workspaceId, projectId, memberId);
  return <section className="cloud-private-chat" aria-label={privateLabel}>
    <header>
      {view && <select aria-label={choose} title={phrase('Agent für deine Fragen')} value={agent?.id ?? ''} disabled={!!busy || !!paused || !view.profiles.length}
        onChange={event => {
          if (history.length && !window.confirm(managerEntry[language].change)) return;
          if (agent && question.trim()) { pendingSend.current = undefined; bindDraft(previous => previous ?? agent.id); }
          void send({ ...scope, action: 'select', ticket: view.ticket, agentId: event.currentTarget.value });
        }}>
        <option value="" disabled>{choose}</option>
        {view.profiles.map(profile => <option key={profile.id} value={profile.id}>{withProgram(profile.name, profile.kind, language)}{profile.model && ' · ' + profile.model}</option>)}
      </select>}
      <small><LockKeyhole size={13} aria-hidden />{privateLabel}</small>
      {!!history.length && !paused && <button type="button" className="text-button" disabled={!!busy}
        onClick={() => { setCardId(''); void open(); }}>{chat.newChat}</button>}</header>
    <div className="cloud-private-log" role="log" ref={log}>
      {view && !paused && !started && <div className="cloud-private-empty">
        <h3>{phrase('Frag deinen Manager')}</h3>
        <p>{projectName?.trim() ? phrase('Er kennt die Karten von {0}. Deine Fragen und seine Antworten siehst nur du.', projectName.trim())
          : phrase('Er kennt die Karten dieses Projekts. Deine Fragen und seine Antworten siehst nur du.')}</p>
        {agent && <div role="group" aria-label={phrase('Beispielfragen')}>
          {managerExamples.map(example =>
            <button key={example} type="button" disabled={!mayAsk || !!question.trim()} onClick={() => ask(phrase(example))}>{phrase(example)}</button>)}</div>}
      </div>}
      {paused && <p role="status">{paused === 'offline' ? offline : t.checkingAccess}</p>}
      {!paused && history.map((pair, i) => <div key={i} className="cloud-private-pair">
        <ChatStamp role="user" picture={portrait} name={chat.you} extra={pair.card && <bdi>{pair.card}</bdi>} at={pair.askedAt} before={history[i - 1]?.repliedAt} />
        <p dir="auto">{pair.question}</p>
        <ChatStamp role="agent" name={pair.agent} at={pair.repliedAt} before={pair.askedAt} />
        <p dir="auto"><ModelAnswerText text={pair.answer} /></p>
        {pair.finding && evidence(pair.finding, i === history.length - 1)}
        {active && !busy && !outgoing && onPrepareTeamPlan && i === history.length - 1 && asksToSplit(pair.question)
          && <TeamPlanPreview scope={scope} question={pair.question} prepare={onPrepareTeamPlan} />}
      </div>)}
      {!paused && outgoing && <div className="cloud-private-pair">
        <ChatStamp role="user" picture={portrait} name={chat.you} extra={outgoing.card && <bdi>{outgoing.card}</bdi>} pending />
        <p dir="auto">{outgoing.question}</p>
        {busy === 'stop' ? <small role="status">{t.stopping}</small> :
          <QuestionStatus error={error} onRetry={() => ask(outgoing.question, outgoing)}
            disabled={!mayAsk || view?.ticket !== outgoing.ticket || agent?.id !== outgoing.agentId || !!outgoing.cardId && !view?.cards.some(row => row.id === outgoing.cardId)} />}
      </div>}
      {busy && !outgoing && <p role="status">{busy === 'open' ? t.checkingAccess : t.loading}</p>}
      {error && !outgoing && <p role="alert">{error}{!view && <> <button type="button" className="text-button" disabled={!!busy}
        onClick={() => void open()}>{chat.retry}</button></>}</p>}
    </div>
    {view && <div className="cloud-private-compose">
      {!view.profiles.length && <MemberAgentProfile forManager disabled={!!busy} onSaved={() => void open()} />}
      {!paused && <ManagerGap agentId={agent?.id ?? view.missingAgentId} usable={view.profiles.map(profile => profile.id)}
        disabled={!!busy} onChanged={() => void open()} />}
      {!paused && changedAgent && <p role="alert">{chat.checkRecipient}{' '}
        <button type="button" className="text-button" disabled={!!busy} onClick={() => { bindDraft(agent?.id); input.current?.focus(); }}>{chat.confirmRecipient}</button>
      </p>}
      <textarea id="cloud-private-message" ref={input} rows={3} value={question} maxLength={maxQuestion}
        disabled={busy === 'open' || busy === 'select'} aria-label={privateLabel} placeholder={placeholder} onChange={event => editQuestion(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault(); event.stopPropagation();
          if (!event.repeat) ask();
        }} />
      <div>
        {!paused && (!!view.cards.length || !!cardId) && <select aria-label={teamPeopleText[language].card} value={cardId} disabled={!!busy}
          onChange={event => { pendingSend.current = undefined; setCardId(event.currentTarget.value); }}>
          <option value="">{none}</option>
          {cardId && !card && <option value={cardId} disabled>{managerPromptText(language)('missingCard')}</option>}
          {view.cards.map(entry => <option key={entry.id} value={entry.id}>{entry.title} · {entry.column} · #{entry.id.slice(0, 6)}</option>)}
        </select>}
        {busy === 'ask' || busy === 'stop' ? <button className="secondary-button" type="button" disabled={busy === 'stop'}
          onClick={stop}><Square size={15} aria-hidden />{t.stop}</button>
          : <button type="button" data-dictation-send="private" data-dictation-field="cloud-private-message" className="primary-button" disabled={!maySend} onClick={() => ask()}>
            <Send size={15} aria-hidden />{phrase('Fragen')}</button>}
      </div>
      <div className="cloud-private-foot">
        {active && !paused && agent && promptScope && projectName?.trim() && <ManagerPrompts mode="cloud" key={JSON.stringify([agent.id, cardId])}
          scope={{ projectId, team: { workspaceId, expectedMemberId: memberId } }} project={projectName}
          choice={promptChoice} hasCards={view.cards.length > 0} partial={view.truncated} mayPlanIdeas={view.mayOrder === true}
          disabled={!!busy || limit || (!!cardId && !card)} text={question} onPlanApplied={onPlanApplied}
          onDraft={draft => { editQuestion(draft); input.current?.focus(); }} />}
        <details className="cloud-private-sent"><summary>{phrase('Was wird mitgeschickt?')}</summary>
          <small>{[context, phrase(descriptionNote[view.descriptions]), ...(view.descriptions === 'team' ? [] : [settingNote(language)]), t.warning, privacy].join(language === 'zh-CN' ? '' : ' ')}</small></details>
        <small>{question.length > maxQuestion ? `${question.length} / ${maxQuestion}` : limit ? t.limit : `${view.attempts} / ${view.limit} ${attempts}`}</small>
      </div>
      {view.truncated && <small>{t.partial}</small>}
    </div>}
  </section>;
}

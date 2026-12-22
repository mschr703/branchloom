import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LockKeyhole, Send, Square } from 'lucide-react';
import type { PrivateChatRequest, PrivateChatView } from '../../shared/cloud-private-chat';
import { deviceManagerErrors as codes, type DeviceManagerScope } from '../../shared/device-manager';
import { useUiLanguage } from '../ui-language';
import { teamManagerText } from './team-manager-language';
import { teamPeopleText } from './team-people-language';
import { managerEntry } from './ManagerNavigation';
import { projectChatText } from './project-chat-language';
import { MemberAgentProfile } from './MemberAgentProfile';
import './cloud-private-chat.css';

const copy = {
  de: ['Nur für dich', 'Agent auswählen', 'Ohne Karte', 'Was möchtest du wissen?',
    'Codex erhält deine Frage, bei Bedarf Titel und Spalte der gewählten Karte sowie bis zu zwei vorherige Fragen und Antworten zum selben Thema.',
    'Das Gespräch bleibt außerhalb des Teamchats und endet beim Verlassen.', 'Privater Chat derzeit nicht verfügbar. Prüfe Verbindung, Projektzugriff und Projektpause.', 'Anfragen in 24 Std.'],
  en: ['Only you', 'Choose agent', 'No card', 'What would you like to know?',
    'Codex receives your question, the title and column of any selected card and up to two previous exchanges on the same topic.',
    'This chat stays outside the team chat and ends when you leave.', 'Private chat is unavailable. Check your connection, project access and pauses.', 'requests in 24 h'],
  fr: ['Vous seul', 'Choisir un agent', 'Sans carte', 'Quelle est votre question ?',
    'Codex reçoit votre question, le titre et la colonne de la carte choisie et jusqu’à deux échanges précédents sur le même sujet.',
    'La discussion reste privée et se termine quand vous partez.', 'Discussion privée indisponible. Vérifiez la connexion, les droits et la pause du projet.', 'demandes en 24 h'],
  'zh-CN': ['仅自己可见', '选择智能体', '不附带卡片', '想了解什么？',
    'Codex 将收到你的问题、所选卡片的标题和列，以及同一话题最近两轮问答。',
    '对话不会发布到团队，离开后结束。', '私聊暂不可用。请检查连接、项目权限和暂停状态。', '次请求（24 小时内）'],
  ru: ['Только для вас', 'Выбрать агента', 'Без карточки', 'Что вы хотите узнать?',
    'Codex получит ваш вопрос, название и столбец выбранной карточки и до двух последних вопросов и ответов по той же теме.',
    'Беседа не попадает в командный чат и завершается при выходе.', 'Личный чат недоступен. Проверьте подключение, доступ и паузу проекта.', 'запросов за 24 часа'],
} as const;

type Props = DeviceManagerScope & { initialQuestion?: string; onPrivateWork: (busy: boolean) => void };
type Pair = { question: string; answer: string; agent: string; card?: string };

export function CloudPrivateChat(props: Props) {
  return <Conversation key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function Conversation({ workspaceId, projectId, memberId, initialQuestion, onPrivateWork }: Props) {
  const language = useUiLanguage();
  const [privateLabel, choose, none, placeholder, context, privacy, unavailable, attempts] = copy[language];
  const t = teamManagerText[language], chat = projectChatText[language];
  const scope = useMemo(() => ({ workspaceId, projectId, memberId }), [workspaceId, projectId, memberId]);
  const [view, setView] = useState<PrivateChatView>();
  const [question, setQuestion] = useState(initialQuestion ?? '');
  const [cardId, setCardId] = useState('');
  const [history, setHistory] = useState<Pair[]>([]);
  const [busy, setBusy] = useState<'open' | 'select' | 'ask' | 'stop'>();
  const [error, setError] = useState('');
  const request = useRef(0);
  const ticket = useRef<string | undefined>(undefined);
  const pending = useRef<Promise<PrivateChatView | null> | undefined>(undefined);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const agent = view?.profiles.find(p => p.id === view.agentId);
  const card = view?.cards.find(c => c.id === cardId);
  const limit = !!view && view.attempts >= view.limit;
  const maySend = !!agent && !busy && !limit && !!question.trim() && question.length <= 1200 && (!cardId || !!card);
  const held = !!question.trim() || !!history.length || busy === 'ask' || busy === 'stop';
  useLayoutEffect(() => { onPrivateWork(held); return () => onPrivateWork(false); }, [held, onPrivateWork]);
  useLayoutEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [history, busy]);

  function close(id = ticket.current) {
    if (!id) return;
    return window.studio.cloudPrivateChat({ ...scope, action: 'close', ticket: id }).catch(() => undefined);
  }
  function block(reason: unknown) {
    request.current++;
    void close();
    ticket.current = undefined;
    setView(undefined); setHistory([]); setCardId(''); setBusy(undefined);
    const detail = String(reason);
    if (detail.includes(codes.denied)) setQuestion('');
    const messages = [[codes.limit, t.limit], [codes.changed, t.changed], [codes.input, t.input],
      [codes.timeout, t.timeout], [codes.stop, t.stopError], [codes.cleanup, t.cleanup], [codes.busy, t.busy]] as const;
    setError(messages.find(([code]) => detail.includes(code))?.[1] ?? unavailable);
  }
  async function send(command: Extract<PrivateChatRequest, { action: 'open' | 'select' | 'ask' }>) {
    const version = ++request.current;
    setBusy(command.action); setError('');
    try {
      const operation = window.studio.cloudPrivateChat(command);
      if (command.action === 'ask') pending.current = operation;
      const next = await operation;
      if (request.current !== version) { if (next) void close(next.ticket); return; }
      if (!next || next.workspaceId !== workspaceId || next.projectId !== projectId || next.memberId !== memberId ||
        (command.action !== 'open' && next.agentId !== command.agentId)) throw Error(codes.denied);
      ticket.current = next.ticket;
      setView(next); setBusy(undefined);
      if (command.action === 'ask') {
        const answer = next.answer;
        if (!answer || !agent) throw Error(codes.changed);
        setHistory(previous => [...previous, { question: command.question, answer, agent: agent.name, card: card?.title }]);
        setQuestion('');
      } else { setHistory([]); setCardId(''); }
    } catch (reason) { if (request.current === version) block(reason); }
    finally { if (request.current === version) pending.current = undefined; }
  }
  async function stop() {
    const version = ++request.current;
    setBusy('stop');
    const operation = pending.current;
    await close();
    // Closing a ticket requests cancellation. Only the original call can confirm process cleanup.
    const failure = await operation?.then(() => '', reason => String(reason));
    if (request.current !== version) return;
    pending.current = undefined;
    ticket.current = undefined;
    setBusy(undefined);
    setError(failure?.includes(codes.stop) ? t.stopError : failure?.includes(codes.cleanup) ? t.cleanup : t.cancelled);
    setView(undefined); setHistory([]); setCardId('');
  }
  const open = () => send({ ...scope, action: 'open' });
  useLayoutEffect(() => {
    void open();
    let checking = false;
    const check = () => {
      const current = ticket.current;
      if (!current || checking || document.hidden) return;
      checking = true;
      void window.studio.cloudPrivateChat({ ...scope, action: 'check', ticket: current })
        .catch(reason => { if (ticket.current === current) block(reason); }).finally(() => { checking = false; });
    };
    const timer = setInterval(check, 4_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer); document.removeEventListener('visibilitychange', check);
      request.current++; void close(); ticket.current = undefined;
    };
  }, [scope]);
  useLayoutEffect(() => { if (agent && !busy) input.current?.focus(); }, [agent, busy]);
  function ask() {
    if (!maySend || !view || !agent) return;
    void send({ ...scope, action: 'ask', ticket: view.ticket, agentId: agent.id, question: question.trim(),
      ...(card && { cardId: card.id }), confirmed: true });
  }
  return <section className="cloud-private-chat" aria-label={privateLabel}>
    <header><strong><LockKeyhole size={15} aria-hidden />{privateLabel}</strong><small>{privacy}</small></header>
    <div className="cloud-private-log" role="log" ref={log}>
      {history.map((pair, i) => <div key={i}>
        <strong>{chat.you}{pair.card && <> · <bdi>{pair.card}</bdi></>}</strong><p dir="auto">{pair.question}</p>
        <strong><bdi>{pair.agent}</bdi></strong><p dir="auto">{pair.answer}</p>
      </div>)}
      {busy && <p role="status">{busy === 'open' ? t.checkingAccess : busy === 'ask' ? t.answering : t.loading}</p>}
      {error && <p role="alert">{error} <button type="button" className="text-button" disabled={!!busy}
        onClick={() => void open()}>{chat.retry}</button></p>}
    </div>
    {view && <div className="cloud-private-compose">
      <div>
        <select aria-label={choose} value={agent?.id ?? ''} disabled={!!busy || !view.profiles.length}
          onChange={event => {
            if (history.length && !window.confirm(managerEntry[language].change)) return;
            void send({ ...scope, action: 'select', ticket: view.ticket, agentId: event.currentTarget.value });
          }}>
          <option value="" disabled>{choose}</option>
          {view.profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name} · Codex{profile.model && ' · ' + profile.model}</option>)}
        </select>
        {!view.profiles.length && <MemberAgentProfile forManager disabled={!!busy} onSaved={() => void open()} />}
        {!!view.cards.length && <select aria-label={teamPeopleText[language].card} value={cardId} disabled={!!busy}
          onChange={event => setCardId(event.currentTarget.value)}>
          <option value="">{none}</option>
          {view.cards.map(entry => <option key={entry.id} value={entry.id}>{entry.title} · {entry.column} · #{entry.id.slice(0, 6)}</option>)}
        </select>}
      </div>
      {view.truncated && <small>{t.partial}</small>}
      <small>{context} {t.warning}</small>
      <textarea id="cloud-private-message" ref={input} rows={3} value={question} maxLength={1200}
        disabled={!!busy} aria-label={privateLabel} placeholder={placeholder} onChange={event => setQuestion(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault(); event.stopPropagation(); ask();
        }} />
      <div><small>{limit ? t.limit : `${view.attempts} / ${view.limit} ${attempts}`}</small>
        {busy === 'ask' || busy === 'stop' ? <button className="secondary-button" type="button" disabled={busy === 'stop'}
          onClick={() => void stop()}><Square size={15} aria-hidden />{t.stop}</button>
          : <button type="button" className="primary-button" disabled={!maySend} onClick={ask}>
            <Send size={15} aria-hidden />{t.send}</button>}
      </div>
    </div>}
  </section>;
}

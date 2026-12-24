import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useUiLanguage } from '../ui-language';
import { languageLocale } from '../language';
import { markedForOwner, questionsUnsupported, sameMessageText, type ManagerQuestion, type ManagerQuestionPage,
  type ManagerQuestionPost, type ManagerQuestionScope, type TeamProjectMessage } from '../../shared/team-project-discussion';
import { managerDescriptionsText } from './manager-descriptions-language';
import { questionLabel } from './manager-question-language';
import { MessageText } from './ProtectedReply';
import './manager-questions.css';

export type QuestionFocus = { source: TeamProjectMessage; prepared?: string; digest?: string;
  /** The prepared answer used card descriptions. It can only be sent protected. */ usesDescriptions?: true };
type Props = {
  scope: ManagerQuestionScope;
  topic: string | null;
  muted: Array<string | null>;
  messages: TeamProjectMessage[];
  ready: boolean;
  blocked: boolean;
  focus?: QuestionFocus;
  select: (focus?: QuestionFocus) => void;
  onWork?: (held: boolean) => void;
  onError: (reason: unknown, affected: QuestionFocus) => void;
  onAnswer: () => void;
};

function Source({ item }: { item: ManagerQuestion }) {
  const language = useUiLanguage();
  const t = questionLabel(language);
  return <span><bdi>{item.topicTitle ?? t('general')}</bdi> · <bdi>{item.source.authorName}</bdi>
    {' · '}<time dateTime={item.source.createdAt}>{new Date(item.source.createdAt).toLocaleString(languageLocale(language),
      { dateStyle: 'short', timeStyle: 'short' })}</time></span>;
}

export function ManagerQuestions(props: Props) {
  const { workspaceId, projectId, expectedMemberId, assignmentId, assignmentRevision } = props.scope;
  const key = JSON.stringify([workspaceId, projectId, expectedMemberId, assignmentId, assignmentRevision, props.focus?.source.id]);
  return props.focus ? <Answer key={key} {...props} focus={props.focus} /> : <QuestionList key={key} {...props} />;
}

function QuestionList({ scope, messages, muted, ready, blocked, select }: Props) {
  const t = questionLabel(useUiLanguage());
  const [page, setPage] = useState<ManagerQuestionPage>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [older, setOlder] = useState(false);
  const request = useRef(0);
  const last = useRef(0);
  async function load(before?: string) {
    const generation = ++request.current;
    setBusy(true);
    last.current = Date.now();
    try {
      const current = await window.studio.listTeamManagerQuestions({ ...scope, ...(before ? { before } : {}) });
      if (request.current !== generation) return;
      setPage(current); setOlder(!!before); setError(false);
    } catch (reason) {
      if (request.current !== generation) return;
      setPage(undefined);
      if (String(reason).includes(questionsUnsupported)) setUnsupported(true);
      else setError(true);
    } finally { if (request.current === generation) setBusy(false); }
  }
  const filters = JSON.stringify(muted);
  const marked = messages.filter(message => message.managerAnswerId !== undefined || message.managerQuestionId)
    .map(message => message.id + '/' + message.managerAnswerId).join(',');
  useLayoutEffect(() => {
    if (!ready || unsupported) return;
    void load();
    return () => { ++request.current; };
  }, [ready, filters, marked, unsupported]);
  // Use the existing authenticated discussion refresh, never a background reader.
  useLayoutEffect(() => {
    if (ready && !unsupported && !older && !busy && Date.now() - last.current >= 30_000) void load();
  }, [messages]);
  if (!ready || unsupported) return null;
  const items = page?.items.filter(item => !muted.includes(item.source.topicCardId)) ?? [];
  if (!items.length && !error && !open) return null;
  return <div className="manager-questions">
    <button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(current => !current)}>
      {open ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}{t('open')}
      {page && !older && <> · {items.length}{page.hasMore ? '+' : ''}</>}
    </button>
    {open && <>
      {busy && <span role="status">{t('loading')}</span>}
      {error && <span role="status">{t('unavailable')}</span>}
      {page && !items.length && !busy && !older && <p>{t('empty')}</p>}
      <div className="manager-question-list">
        {items.map(item => <button type="button" key={item.source.id} disabled={busy || blocked}
          onClick={() => select({ source: item.source, digest: item.sourceDigest })}>
          <Source item={item} />
          <bdi>{item.source.body.slice('@Manager'.length).trim()}</bdi>
        </button>)}
      </div>
      <button type="button" className="text-button" disabled={busy} onClick={() => void load()}>{t('reload')}</button>
      {page?.hasMore && !!items.length && <button type="button" className="text-button" disabled={busy}
        onClick={() => void load(items.at(-1)!.source.id)}>{t('more')}</button>}
    </>}
  </div>;
}

function Answer({ scope, focus, ready, muted, topic, blocked, select, onWork, onError, onAnswer, messages }: Props & { focus: QuestionFocus }) {
  const language = useUiLanguage();
  const t = questionLabel(language);
  const describe = managerDescriptionsText.useText();
  const hidden = focus.usesDescriptions === true;
  const [body, setBody] = useState(focus.prepared ?? '');
  const [current, setCurrent] = useState<ManagerQuestion>();
  const [full, setFull] = useState(false);
  const [mode, setMode] = useState<'checking' | 'ready' | 'missing' | 'sending' | 'unknown' | 'failed'>('checking');
  const attempt = useRef<ManagerQuestionPost | undefined>(undefined);
  const posting = useRef<ReturnType<typeof window.studio.answerTeamManagerQuestion> | undefined>(undefined);
  const digest = useRef(focus.digest);
  const request = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const source = focus.source;
  const allowed = ready && topic === source.topicCardId && !muted.includes(topic);
  const own = !!current?.answer && current.answer.mutationId === attempt.current?.mutationId &&
    current.answer.authorId === scope.expectedMemberId && !!attempt.current && sameMessageText(current.answer, attempt.current);
  const held = !!body.trim() && !own;
  useLayoutEffect(() => {
    if (own) setBody('');
  }, [own]);
  useLayoutEffect(() => {
    onWork?.(held);
    return () => onWork?.(false);
  }, [held, onWork]);

  async function check() {
    const token = ++request.current;
    setMode('checking');
    try {
      // A settings refresh may finish before an in-flight answer. Check the
      // source only once that POST has settled, never replay the command.
      if (posting.current) {
        await posting.current.catch(() => undefined);
        if (token !== request.current) return;
      }
      const page = await window.studio.listTeamManagerQuestions({ ...scope, source: source.id });
      if (token !== request.current) return;
      const item = page.items[0];
      if (!item || item.source.id !== source.id || item.source.projectId !== scope.projectId ||
        item.source.topicCardId !== topic || item.source.authorId !== source.authorId ||
        item.source.body !== source.body || item.source.mutationId !== source.mutationId ||
        item.source.createdAt !== source.createdAt || (digest.current && digest.current !== item.sourceDigest)) {
        setCurrent(undefined); setMode('missing'); return;
      }
      digest.current = item.sourceDigest;
      setCurrent(item); setMode('ready'); setFull(page.full);
      if (item.answer) onAnswer();
    } catch (reason) {
      onError(reason, focus);
      if (token === request.current) { setCurrent(undefined); setMode(attempt.current ? 'unknown' : 'failed'); }
    }
  }

  useLayoutEffect(() => {
    if (allowed) void check();
    else setCurrent(undefined);
    return () => { ++request.current; };
  }, [allowed]);
  useLayoutEffect(() => {
    if (mode === 'ready') input.current?.focus();
  }, [mode]);
  // If a colleague answered while we were writing, fetch the exact link before showing it.
  useLayoutEffect(() => {
    if (allowed && mode === 'ready' && current && !current.answer &&
      messages.some(row => row.managerQuestionId === source.id || (row.id === source.id && row.managerAnswerId))) void check();
  }, [messages]);

  async function send() {
    if (posting.current || !allowed || !current || current.answer || mode !== 'ready' || full || blocked ||
      !body.trim() || body.length > 2000 || markedForOwner(body.trim())) return;
    const token = ++request.current;
    const command: ManagerQuestionPost = { ...scope, sourceMessageId: source.id, topicCardId: topic,
      mutationId: attempt.current && (attempt.current.protectedBody ?? attempt.current.body) === body.trim() ? attempt.current.mutationId : crypto.randomUUID(),
      sourceDigest: current.sourceDigest, ...(hidden ? { protectedBody: body.trim() } : { body: body.trim() }) };
    attempt.current = command;
    setMode('sending');
    try {
      posting.current = window.studio.answerTeamManagerQuestion(command);
      const { message } = await posting.current;
      if (token !== request.current) return;
      if (message.managerQuestionId !== source.id || message.authorId !== scope.expectedMemberId ||
        message.projectId !== scope.projectId || message.topicCardId !== topic || !sameMessageText(message, command) ||
        message.mutationId !== command.mutationId) throw Error();
      setCurrent({ ...current, answer: message }); setMode('ready');
      onAnswer();
    } catch (reason) {
      // A server may already have committed this answer. Only a source read can unlock another explicit attempt.
      onError(reason, focus);
      if (token === request.current) { setCurrent(undefined); setMode('unknown'); }
    } finally { posting.current = undefined; }
  }
  return <section className="manager-questions manager-question-answer" aria-label={t('answer')}>
    {!ready ? <p role="status">{t('unavailable')}</p>
      : !allowed || mode === 'missing' ? <p role="status">{t('missing')}</p>
      : mode === 'checking' ? <p role="status">{t('loading')}</p>
      : mode === 'unknown' || mode === 'failed' ? <>
        <p role="alert">{t(mode === 'unknown' ? 'uncertain' : 'unavailable')}</p>
        <button type="button" className="text-button" onClick={() => void check()}>{t('check')}</button>
      </> : current && <>
        <Source item={current} />
        <p><bdi>{current.source.body}</bdi></p>
        {current.answer ? <>
          <strong role="status">{own ? t('sent') : held ? t('other') : t('answered')}</strong>
          <p><bdi>{current.answer.authorName}</bdi> · <time dateTime={current.answer.createdAt}>
            {new Date(current.answer.createdAt).toLocaleString(languageLocale(language))}</time></p>
          <MessageText message={current.answer} />
          {held && <label>{t('draft')}<textarea value={body} readOnly rows={2} /></label>}
        </> : full ? <p role="status">{t('full')}</p> : <>
          <label>{hidden ? describe('Geschützt antworten') : t('answer')}<textarea ref={input} value={body} rows={2} maxLength={2000}
            disabled={blocked || mode === 'sending'} onChange={event => setBody(event.currentTarget.value)} /></label>
          <small>{markedForOwner(body.trim()) ? t('nested') : hidden
            ? describe('Den Text sehen im Team nur Mitglieder, die Agenten starten dürfen. Alle anderen sehen nur, dass es eine Antwort gibt.') : t('public')}</small>
          {hidden && current.authorMayRead === false && <p role="status">{describe('{0} darf in diesem Projekt keine Agenten starten und kann den Text nicht lesen. Ohne Kartenbeschreibungen kann der Manager für alle antworten.', source.authorName)}</p>}
          <button type="button" className="secondary-button small" disabled={mode !== 'ready' || blocked || !body.trim() ||
            markedForOwner(body.trim())} onClick={() => void send()}>{mode !== 'sending' && hidden ? describe('Geschützt senden') : t(mode === 'sending' ? 'sending' : 'send')}</button>
        </>}
      </>}
    <button type="button" className="text-button" disabled={mode === 'sending'}
      onClick={() => { if (!held || window.confirm(hidden ? describe('Der geschützte Entwurf geht verloren. Trotzdem verlassen?') : t('leave'))) select(); }}>{t('close')}</button>
  </section>;
}

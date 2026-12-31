import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useUiLanguage } from '../ui-language';
import { planningText } from './team-chat-planning-language';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { AgentIdentity } from './AgentIdentity';

export type PlanningSource = {
  messageId: string;
  managerReplyId: string | null;
  topicCardId: string | null;
  author: string;
  authorId?: string;
  body: string;
} | {
  messageId: null;
  managerReplyId: null;
  topicCardId: string;
  authorId?: never;
  runId: string;
  body: string;
};

const hidden = '[Sensitive planning text hidden]';

/** Chat text is evidence for a human draft, never an instruction to change the canonical card. */
export function TeamChatPlanningDraft({ workspaceId, projectId, expectedMemberId, source, onClose, onWork, offline = false }: {
  workspaceId: string; projectId: string; expectedMemberId: string; source: PlanningSource; onClose: () => void; onWork?: (held: boolean) => void;
  /** The team server does not answer. Writing goes on, the proposal waits. */
  offline?: boolean;
}) {
  const t = planningText(useUiLanguage());
  const generation = useRef(0);
  useLayoutEffect(() => () => { generation.current++; }, [workspaceId, projectId, expectedMemberId, source.messageId]);
  const [cards, setCards] = useState<CollaborativeTeamBoard['cards']>([]);
  const [cardId, setCardId] = useState(source.topicCardId ?? '');
  const [area, setArea] = useState('');
  const [step, setStep] = useState('');
  const [rationale, setRationale] = useState('');
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [freshCard, setFreshCard] = useState<CollaborativeTeamBoard['cards'][number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<string | null>(null);
  const mutation = useRef<string | null>(null);
  const selected = cards.find((card) => card.id === cardId);
  const dirty = !submitted && (busy || (!!selected && (area !== (selected.planningArea ?? '') ||
    step !== (selected.nextStep ?? '') || !!rationale.trim())));
  useLayoutEffect(() => {
    onWork?.(dirty);
    return () => onWork?.(false);
  }, [dirty, onWork]);
  const protectedCard = selected?.planningArea === hidden || selected?.nextStep === hidden;
  const humanTopic = !source.managerReplyId && !!source.topicCardId && !!source.authorId;
  const run = source.messageId === null ? source.runId : undefined;
  const focused = humanTopic || !!run;
  // Never shorten a message, infer a decision, or attach a project-wide remark to an arbitrary card.
  const text = source.body.trim();
  const copyable = text.length > 0 && text.length <= 240 && text !== hidden && !/[\x00-\x1f\x7f\u2028\u2029]/.test(text);

  useEffect(() => {
    let active = true;
    setCards([]); setLoading(true); setError(''); setFreshCard(null);
    void window.studio.teamBoard({ workspaceId, projectId, expectedMemberId,
      ...(source.topicCardId && { focusCardId: source.topicCardId }) }).then((board) => {
      if (!active) return;
      const available = source.topicCardId ? board.cards.filter((card) => card.id === source.topicCardId) : board.cards;
      setCards(available);
      const first = available.find((card) => card.id === source.topicCardId) ?? available[0];
      setCardId(first?.id ?? '');
      setArea(first?.planningArea ?? ''); setStep(first?.nextStep ?? '');
      if (run && first && !first.completedAt && first.planningArea !== hidden && first.nextStep !== hidden) {
        if (copyable) setStep(text);
        setRationale(t('reviseRun') + ' #' + run);
      }
      setBaseRevision(first?.revision ?? null);
      setLoading(false);
    }).catch(() => { if (active) { setLoading(false); setError(t('stale')); } });
    return () => { active = false; };
  }, [workspaceId, projectId, expectedMemberId, source.messageId, source.managerReplyId, source.topicCardId, run]);

  const chooseCard = (id: string) => {
    const card = cards.find((item) => item.id === id);
    setCardId(id); setArea(card?.planningArea ?? ''); setStep(card?.nextStep ?? '');
    setBaseRevision(card?.revision ?? null); setFreshCard(null); setError(''); mutation.current = null;
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || offline || loading || !selected || protectedCard || freshCard || baseRevision === null || !rationale.trim()) return;
    const ticket = generation.current;
    setBusy(true); setError('');
    try {
      // The card may have changed while this draft was open. Do not silently
      // retarget a proposal to a newer plan or another card.
      const target = { workspaceId, projectId, expectedMemberId };
      const [board, messages] = await Promise.all([
        window.studio.teamBoard({ ...target, focusCardId: cardId }),
        humanTopic ? window.studio.listTeamProjectMessages({ ...target, topicCardId: cardId }) : undefined,
      ]);
      if (ticket !== generation.current) return;
      const current = board.cards.find((card) => card.id === cardId);
      if (!current || (focused && (current.completedAt || source.topicCardId !== cardId)) ||
        (humanTopic && !messages?.some(message => message.projectId === projectId && message.topicCardId === cardId &&
          message.id === source.messageId && message.authorId === source.authorId && message.body === source.body)))
        throw new Error(t('stale'));
      if (current.revision !== baseRevision) {
        setFreshCard(current);
        setError(t('changed'));
        return;
      }
      const result = await window.studio.proposeTeamCardPlanning({ workspaceId, projectId, expectedMemberId, cardId,
        planningArea: area.trim() || null, nextStep: step.trim() || null, rationale: rationale.trim(),
        baseRevision, sourceMessageId: source.messageId, sourceManagerReplyId: source.managerReplyId,
        mutationId: mutation.current ??= crypto.randomUUID() });
      if (generation.current !== ticket) return;
      if (result.request.cardId !== cardId || result.request.sourceMessageId !== source.messageId ||
        result.request.sourceManagerReplyId !== source.managerReplyId)
        throw new Error('The coordinator confirmed a different planning source.');
      setSubmitted(result.request.id);
    } catch { if (generation.current === ticket) setError(t('stale')); }
    finally { setBusy(false); }
  }

  return <section className="team-chat-planning-draft" aria-label={t('draft')}>
    <header><div><strong>{t('title')}</strong>{source.messageId === null ?
      <span>{!submitted && t('unsent') + ' · '}{t('run')} <bdi>#{source.runId.slice(0, 8)}</bdi></span>
      : <span>{t(source.managerReplyId ? 'manager' : 'member')} {source.managerReplyId
        ? <AgentIdentity name={source.author} role="management" /> : <bdi>{source.author}</bdi>}</span>}</div>
      <button type="button" onClick={onClose} disabled={busy}>{t('close')}</button></header>
    {source.body && <blockquote>{source.body}</blockquote>}
    {submitted ? <p role="status">{t('submitted')} (#{submitted.slice(0, 8)}). {t('pending')}</p>
      : <form onSubmit={(event) => void submit(event)}>
        {loading ? <p role="status">{t('loading')}</p> : cards.length === 0 ? <p>{t('unavailable')}</p> : <>
          <label>{t('card')}<select aria-label={t('cardInput')} value={cardId} disabled={busy || Boolean(source.topicCardId)}
            onChange={(event) => chooseCard(event.currentTarget.value)}>
            {cards.map((card) => <option key={card.id} value={card.id}>{card.title}</option>)}
          </select></label>
          {protectedCard && <p role="alert">{t('masked')}</p>}
          {(source.managerReplyId || humanTopic) && <div className="team-chat-planning-source-action">
            {copyable ? <button type="button" disabled={busy || protectedCard || Boolean(freshCard)
              || (humanTopic && Boolean(selected?.completedAt))} onClick={() => {
              setStep(text);
              if (humanTopic && !rationale.trim()) setRationale(t('why'));
              mutation.current = null; setError('');
            }}>{t(source.managerReplyId ? 'useReply' : 'useMessage')}</button> : <p>{t('manual')}</p>}
          </div>}
          {freshCard ? <div className="team-chat-planning-stale" role="status">
            <strong>{t('current')}</strong>
            <p>{t('area')} · {freshCard.planningArea ?? t('none')} · {t('step')} · {freshCard.nextStep ?? t('none')}</p>
            <button type="button" onClick={() => { setArea(freshCard.planningArea ?? '');
              setStep(freshCard.nextStep ?? ''); setBaseRevision(freshCard.revision);
              setCards((current) => current.map((card) => card.id === freshCard.id ? freshCard : card));
              setFreshCard(null); setError(''); mutation.current = null;
            }}>{t('reload')}</button>
          </div> : null}
          <label>{t('area')}<input aria-label={t('area') + ' ' + t('fromChat')} value={area} maxLength={80} disabled={busy}
            onChange={(event) => { setArea(event.currentTarget.value); mutation.current = null; }} /></label>
          {run && text && !copyable && <p>{t('manual')}</p>}
          {focused && !protectedCard && selected?.nextStep && selected.nextStep !== step &&
            <small>{t('prior')} · <bdi>{selected.nextStep}</bdi></small>}
          <label>{t('step')}<input aria-label={t('step') + ' ' + t('fromChat')} value={step} maxLength={240} disabled={busy}
            onChange={(event) => { setStep(event.currentTarget.value); mutation.current = null; }} /></label>
          <label>{t('reason')}<textarea aria-label={t('rationale')} value={rationale} maxLength={500} disabled={busy}
            onChange={(event) => { setRationale(event.currentTarget.value); mutation.current = null; }} /></label>
          <p>{t(run ? 'runPolicy' : 'policy')}</p>
          <button type="submit" disabled={busy || offline || protectedCard || Boolean(freshCard) || !rationale.trim()
            || (focused && Boolean(selected?.completedAt))
            || (!!run && step.trim() === (selected?.nextStep ?? '') && area.trim() === (selected?.planningArea ?? ''))}>
            {busy ? t('working') : t('submit')}</button>
        </>}
      </form>}
    {error ? <p className="team-discussion-error" role="alert">{error}</p> : null}
  </section>;
}

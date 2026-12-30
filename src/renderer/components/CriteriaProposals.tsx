import { useCallback, useEffect, useState } from 'react';
import type { CriteriaAnswer, CriteriaOverview, CriteriaProposal } from '../../shared/criteria-proposals';
import type { AgentPreset } from '../../shared/types';
import { useWhiteboardRecipient, WhiteboardRecipient } from './WhiteboardRecipient';
import { criteriaProposalText } from './criteria-proposals-language';
import { DECISIONS_CHANGED } from './DecisionDrafts';
import { QuestionChoice } from './QuestionChoice';
import { useTypedText } from '../typed-text';
import './criteria-proposals.css';

interface Props {
  projectId: string; agents: AgentPreset[];
  /** One open card. Without it the next free cards in To Do are meant. */
  cardIds?: string[];
  /** Cards whose question stands above this list. */
  askedAbove?: readonly string[];
  onTaken?: () => void; onOpenCard?: (cardId: string) => void; onOpenAgents?: () => void;
}
type Point = { text: string; on: boolean };
const chosen = (points: Point[]) => points.filter(point => point.on && point.text.trim()).map(point => point.text.trim());

/** An agent suggests when a card is done. Nothing reaches a card before the person takes it. */
export function CriteriaProposals({ projectId, agents, cardIds, askedAbove, onTaken, onOpenCard, onOpenAgents }: Props) {
  const t = criteriaProposalText.useText();
  const [overview, setOverview] = useState<CriteriaOverview>();
  const [withheld, setWithheld] = useState<CriteriaAnswer['withheld']>([]);
  const [points, setPoints] = useState<Record<string, Point[]>>({});
  const [busy, setBusy] = useState<'ask' | 'save'>();
  const [error, setError] = useState('');
  const [taken, setTaken] = useState(0);
  const recipient = useWhiteboardRecipient(false);
  const cards = JSON.stringify(cardIds ?? null);

  const load = useCallback(async () => window.studio.criteriaOverview({ projectId, ...(cards !== 'null' && { cardIds: JSON.parse(cards) as string[] }) }), [projectId, cards]);
  const receive = useCallback((next: CriteriaOverview) => {
    setOverview(next);
    // What the person already reworded stays, unless the proposal behind it is a new one.
    setPoints(before => Object.fromEntries(next.proposals.map(item => {
      const key = `${item.cardId}:${item.createdAt}`;
      return [key, before[key] ?? item.points.map(text => ({ text, on: true }))];
    })));
  }, []);
  useEffect(() => {
    let active = true;
    load().then(next => { if (active) receive(next); }, (reason: unknown) => { if (active) setError(t.message(reason)); });
    return () => { active = false; };
  }, [load, receive]);
  // The same question can be answered beside this list.
  useEffect(() => {
    const again = () => { load().then(receive, () => undefined); };
    window.addEventListener(DECISIONS_CHANGED, again);
    return () => window.removeEventListener(DECISIONS_CHANGED, again);
  }, [load, receive]);
  // A question also goes on while this view is closed, so its answer can arrive at any time.
  const waiting = overview?.asking && !busy;
  useEffect(() => {
    if (!waiting) return;
    let active = true;
    const timer = setInterval(() => { load().then(next => { if (active) receive(next); }, () => undefined); }, 2_000);
    return () => { active = false; clearInterval(timer); };
  }, [waiting, load, receive]);

  async function run(kind: 'ask' | 'save', action: () => Promise<void>) {
    if (busy) return;
    setBusy(kind); setError(''); setTaken(0);
    try { await action(); }
    catch (reason) { setError(recipient.refused(String(reason)) ?? t.message(reason)); }
    finally { setBusy(undefined); }
  }
  const ask = () => run('ask', async () => {
    const answer = await window.studio.proposeCriteria({ projectId, ...(cardIds && { cardIds }), recipientKey: recipient.key, language: t.language });
    setWithheld(answer.withheld); receive(answer);
    if (answer.proposals.some(item => item.question)) window.dispatchEvent(new Event(DECISIONS_CHANGED));
  });

  const pointsOf = (item: CriteriaProposal) => points[`${item.cardId}:${item.createdAt}`] ?? [];
  useTypedText(!!overview?.proposals.some(item => pointsOf(item).some((point, index) => point.text !== item.points[index])));
  if (!overview) return error ? <p role="alert" className="inline-error">{error}</p> : null;
  const ready = overview.proposals.map(item => ({ cardId: item.cardId, points: chosen(pointsOf(item)) })).filter(item => item.points.length);
  // Nobody has to read a question twice, and what is answered already stands on the card.
  const listed = overview.proposals.filter(item => !item.question || (cardIds ? item.question.answer === undefined : !askedAbove?.includes(item.cardId)));
  const total = ready.reduce((sum, item) => sum + item.points.length, 0);
  const change = (item: CriteriaProposal, index: number, next: Partial<Point>) => setPoints(before => {
    const key = `${item.cardId}:${item.createdAt}`;
    return { ...before, [key]: before[key]!.map((point, at) => at === index ? { ...point, ...next } : point) };
  });
  const asking = busy === 'ask' || overview.asking;
  if (!overview.open.length && !taken) return null;

  const content = (item: CriteriaProposal) => <div>
    {item.question ? <QuestionChoice question={item.question} disabled={!!busy} onAnswer={answer => void run('save', async () => {
      await window.studio.cardQuestions({ action: 'answer', projectId, cardId: item.cardId, id: item.question!.id, answer });
      receive(await load()); window.dispatchEvent(new Event(DECISIONS_CHANGED)); onTaken?.();
    })} /> : item.missing ? <p><strong>{t('Offene Frage')}:</strong> {item.missing}</p> : null}
    {pointsOf(item).map((point, index) => <div key={index} className="criteria-proposals-point">
      <input type="checkbox" checked={point.on} disabled={!!busy} aria-label={t('Kriterium {0} übernehmen', index + 1)} onChange={event => change(item, index, { on: event.target.checked })} />
      <textarea rows={1} value={point.text} maxLength={500} disabled={!!busy || !point.on} aria-label={t('Kriterium {0}', index + 1)}
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} onChange={event => change(item, index, { text: event.target.value })} />
    </div>)}
    {item.outdated ? <p>{t('Die Karte wurde seitdem geändert.')}</p> : null}
    {item.missing && !item.question && onOpenCard ? <div><button type="button" className="text-button" onClick={() => onOpenCard(item.cardId)}>{t('Karte öffnen')}</button></div> : null}
  </div>;

  return <section className="criteria-proposals" aria-label={t('Vorgeschlagene Kriterien')} data-proposed={listed.length > 0}>
    {listed.length ? <h3>{t('Vorgeschlagene Kriterien')}</h3> : null}
    {overview.open.length ? <div className="criteria-proposals-start">
      {asking ? <p role="status">{t('Die Karten werden gelesen. Du kannst weiterarbeiten.')}</p> : <>
        {listed.length ? null : <p>{t('{0} {0|Karte sagt|Karten sagen} noch nicht, wann sie fertig {0|ist|sind}.', overview.open.length)}</p>}
        {overview.proposals.length < overview.open.length || overview.proposals.some(item => item.outdated || item.missing)
          ? <button type="button" className="secondary-button criteria-proposals-ask" disabled={!!busy || !recipient.key} onClick={() => void ask()}>
            {listed.length ? t('Neu vorschlagen lassen') : t('Kriterien vorschlagen lassen')}</button> : null}
      </>}
      <WhiteboardRecipient state={recipient} agents={agents} disabled={asking || !!busy} onOpenAgents={onOpenAgents} />
    </div> : null}
    {withheld.map(card => <p key={card.id}>{t('„{0}“ wurde nicht gelesen, weil der Text nach Zugangsdaten aussieht.', card.title)}</p>)}
    {listed.length ? <ul className="criteria-proposals-cards">{listed.map((item, index) => <li key={item.cardId}>
      {cardIds ? content(item) : <details open={index === 0}><summary><strong>{item.title}</strong><span>{item.question?.answer !== undefined ? t('Beantwortet') : item.missing ? t('Offene Frage') : t('{0} {0|Kriterium|Kriterien}', chosen(pointsOf(item)).length)}</span></summary>{content(item)}</details>}
    </li>)}</ul> : null}
    {listed.length ? <div className="criteria-proposals-actions">
      {overview.proposals.some(item => item.points.length) ? <button type="button" className="primary-button" disabled={!!busy || !total} onClick={() => void run('save', async () => {
        await window.studio.acceptCriteria({ projectId, cards: ready });
        receive(await load()); setTaken(total); onTaken?.();
      })}>{t('{0} {0|Kriterium|Kriterien} übernehmen', total)}</button> : null}
      <button type="button" className="text-button" disabled={!!busy} onClick={() => void run('save', async () => {
        await window.studio.dismissCriteria({ projectId, cardIds: overview.proposals.map(item => item.cardId) });
        receive(await load());
      })}>{t('Verwerfen')}</button>
    </div> : null}
    {taken ? <p role="status">{t('{0} {0|Kriterium|Kriterien} übernommen.', taken)}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}

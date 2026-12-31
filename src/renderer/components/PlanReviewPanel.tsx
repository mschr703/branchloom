import { useEffect, useState } from 'react';
import { Check, MessageSquarePlus } from 'lucide-react';
import { planFeedback, planLines, type PlanComment, type ReviewedPlan } from '../../shared/plan-review';
import { failureText } from '../failure-text';
import { RulePromotion } from './RuleAim';
import { useTaskToolText, type TaskToolPhrase } from './task-tool-phrases-language';
import './plan-review.css';

export function PlanReviewPanel({ plan, onRuleSaved }: { plan: ReviewedPlan; onRuleSaved?: () => void }) {
  const t = useTaskToolText();
  const [comments, setComments] = useState<PlanComment[]>([]);
  const [line, setLine] = useState<number | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<TaskToolPhrase | null>(null);
  /** Comments that are rules of the project already. */
  const [rules, setRules] = useState<ReadonlySet<string>>(new Set());
  const lines = planLines(plan.proposal);
  const { title, explanation, cards, columnIds } = plan.proposal;
  // The same lines as planLines, with the words around the saved content in the chosen language.
  const shown = [t('Titel: {0}', title), t('Begründung:'), ...explanation.split(/\r?\n/),
    ...cards.flatMap((card, index) => [t('Karte {0}: {1}', index + 1, card.title), ...card.description.split(/\r?\n/)]),
    t('Route: {0}', columnIds.join(' → '))];

  useEffect(() => {
    let active = true;
    setComments([]); setLine(null); setBody(''); setError(''); setNotice(null);
    void window.studio.planComments(plan.id).then((items) => { if (active) setComments(items); }, (reason) => { if (active) setError(failureText(reason)); });
    void window.studio.reviewRules(plan.projectId).then((items) => { if (active) setRules(new Set(items.flatMap((rule) => rule.sourceKind === 'plan' ? [rule.sourceId] : []))); },
      () => { /* The button stays, and pressing it again never makes a second rule. */ });
    return () => { active = false; };
  }, [plan.id, plan.projectId]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (line === null || !body.trim() || busy) return;
    setBusy(true); setError('');
    try {
      await window.studio.createPlanComment({ planId: plan.id, fingerprint: plan.fingerprint, line, body: body.trim() });
      setComments(await window.studio.planComments(plan.id));
      setLine(null); setBody('');
    } catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  async function copyFeedback() {
    setError(''); setNotice(null);
    try {
      await navigator.clipboard.writeText(planFeedback(plan, comments, {
        head: (name) => t('Feedback zum Workflow-Vorschlag „{0}“:', name),
        line: (number, text, comment) => t('Zeile {0} ({1}): {2}', number, shown[number - 1] ?? text, comment),
      }));
      setNotice('Feedback in die Zwischenablage kopiert. Es wurde nicht an einen Agenten gesendet.');
    } catch (reason) { setError(`Kopieren fehlgeschlagen: ${failureText(reason)}`); }
  }

  async function promote(comment: PlanComment, talkOnly?: boolean) {
    setError(''); setNotice(null);
    try {
      await window.studio.createReviewRuleFromComment({ projectId: plan.projectId, sourceKind: 'plan', sourceId: comment.id, ...(talkOnly !== undefined && { talkOnly }) });
      setRules((old) => new Set(old).add(comment.id));
      onRuleSaved?.();
      // The button is gone, so the keyboard goes on at its comment.
      document.getElementById(`plan-comment-${comment.id}`)?.focus({ preventScroll: true });
    } catch (reason) { setError(failureText(reason)); }
  }

  return <section className="plan-review" aria-label={t('Plan kommentieren')}>
    <div className="plan-review-heading"><div><h4>{t('Planstellen kommentieren')}</h4><p>{t('Wähle eine Zeile und schreib dein Feedback dazu. Es bleibt auf diesem Gerät. Für eine Überarbeitung kopierst du es in einen neuen Auftrag.')}</p></div>
      <button className="secondary-button" type="button" disabled={comments.length === 0} onClick={() => void copyFeedback()}>{t('Feedback kopieren')}</button></div>
    {plan.state !== 'open' ? <p className="inline-note" role="status">{plan.state === 'accepted' ? t('Dieser Vorschlag wurde übernommen. Kommentare bleiben lesbar.') : t('Ein neuerer Vorschlag liegt vor. Kommentare bleiben lesbar.')}</p> : null}
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    {notice ? <p className="inline-note" role="status">{t(notice)}</p> : null}
    <div className="plan-review-lines">{lines.map((item, index) => <div className="plan-review-entry" key={item.number}>
      <button type="button" className="plan-review-line" disabled={plan.state !== 'open'} aria-label={t('Kommentar zu Planzeile {0}', item.number)}
        aria-pressed={line === item.number} onClick={() => { setLine(item.number); setBody(''); }}>
        <span>{item.number}</span><span>{shown[index] || ' '}</span><MessageSquarePlus size={13} aria-hidden="true" />
      </button>
      {comments.filter((comment) => comment.line === item.number).map((comment) => <div className="plan-review-comment" id={`plan-comment-${comment.id}`} tabIndex={-1} key={comment.id}>
        <small>{t.date(comment.createdAt)}</small><p>{comment.body}</p>
        {rules.has(comment.id) ? <small className="plan-review-rule"><Check size={13} aria-hidden="true" />{t('Ist eine Projektregel')}</small>
          : <RulePromotion label={t('Als Projektregel übernehmen')} onPromote={(talkOnly) => void promote(comment, talkOnly)} />}
      </div>)}
    </div>)}</div>
    {line !== null && plan.state === 'open' ? <form className="plan-review-form" onSubmit={(event) => void save(event)}>
      <label>{t('Kommentar zu Zeile {0}', line)}<textarea autoFocus rows={3} maxLength={2000} value={body} disabled={busy} onChange={(event) => setBody(event.target.value)} placeholder={t('Konkrete Frage oder Änderung…')} /></label>
      <div><button className="secondary-button" type="button" onClick={() => { setLine(null); setBody(''); }}>{t('Abbrechen')}</button>
        <button className="primary-button" type="submit" disabled={busy || !body.trim()}>{t('Kommentar speichern')}</button></div>
    </form> : null}
  </section>;
}

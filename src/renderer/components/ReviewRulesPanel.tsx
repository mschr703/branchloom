import { useEffect, useState } from 'react';
import type { ReviewRule } from '../../shared/review-rules';
import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { RuleAim } from './RuleAim';
import { ruleSuggestionText } from './rule-suggestion-language';
import { RULES_CHANGED, RuleSuggestions } from './RuleSuggestions';
import { useTaskToolText } from './task-tool-phrases-language';
import './review-rules.css';

export function ReviewRulesPanel({ projectId, refreshKey = 0, team = false, onOpenCard }: { projectId: string; refreshKey?: number; team?: boolean; onOpenCard?: (cardId: string) => void }) {
  const t = useTaskToolText(), aim = ruleSuggestionText.useText();
  const [rules, setRules] = useState<ReviewRule[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [talkOnly, setTalkOnly] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setRules([]); setEditing(null); setConfirmDelete(null); setError('');
    void window.studio.reviewRules(projectId).then((items) => { if (active) setRules(items); }, (reason) => { if (active) setError(failureText(reason)); });
    return () => { active = false; };
  }, [projectId, refreshKey]);
  useEffect(() => {
    // A suggestion can also be accepted on its card or in the chat.
    let active = true;
    const again = () => void window.studio.reviewRules(projectId).then((items) => { if (active) setRules(items); }, () => undefined);
    window.addEventListener(RULES_CHANGED, again);
    return () => { active = false; window.removeEventListener(RULES_CHANGED, again); };
  }, [projectId]);

  async function reload() { setRules(await window.studio.reviewRules(projectId)); }
  async function save(rule: ReviewRule) {
    if (busy || !draft.trim()) return;
    setBusy(true); setError('');
    try { await window.studio.updateReviewRule({ projectId, id: rule.id, body: draft, ...(!team && { talkOnly }) }); await reload(); setEditing(null); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }
  async function toggle(rule: ReviewRule) {
    if (busy) return;
    setBusy(true); setError('');
    try { await window.studio.updateReviewRule({ projectId, id: rule.id, enabled: !rule.enabled }); await reload(); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }
  async function remove(rule: ReviewRule) {
    if (busy || confirmDelete !== rule.id) return;
    setBusy(true); setError('');
    try { await window.studio.deleteReviewRule({ projectId, id: rule.id }); await reload(); setConfirmDelete(null); setEditing(null); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  return <section className="review-rules" aria-label={t('Projektregeln')}>
    <div className="review-rules-head"><div><h4>{t('Projektregeln')}</h4><p>{t('Regeln aus Reviews, aus deinen Korrekturen und aus dem Startpaket, die du übernommen hast. Aktivierte Regeln gehen als Projektkontext an deinen Manager, an die Workflow-Planung und an jeden neuen Kartenstart, jeweils höchstens 10. Sie geben keine zusätzlichen Dateirechte.')}</p>
      {team && <p>{t('Mitglieder, die im Projekt Agenten starten dürfen, können aktivierte Regeln lesen, und ihre Agenten bekommen sie. Eine Regel mit erkannten Zugangsdaten oder privaten Pfaden bleibt auf diesem Gerät.')} {aim('In einem geteilten Projekt gilt jede Regel für das Ergebnis.')}</p>}</div><span>{rules.length} / 30</span></div>
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    <RuleSuggestions projectId={projectId} onOpenCard={onOpenCard} />
    {rules.length === 0 ? <p className="inline-note">{t('Noch keine Regel übernommen. Bei einem Plan- oder Diff-Kommentar kannst du eine anlegen. Korrigierst du einen Agenten oder den Manager, kann Branchloom eine vorschlagen.')}</p> : <ul className="review-rules-list">{rules.map((rule) => <li key={rule.id}>
      <div className="review-rules-source"><span>{rule.sourceKind === 'starter' ? t('Startpaket') : rule.sourceKind === 'correction' ? t.rich('Aus deiner Korrektur · „{0}“', <bdi>{rule.sourceLabel}</bdi>) : rule.sourceKind === 'plan' ? `${t('Plan-Review')} · ${t.message(rule.sourceLabel)}` : `${t('Code-Review')} · ${rule.sourceLabel}`}</span><span>{new Date(rule.updatedAt).toLocaleDateString(languageLocale(t.language))}</span></div>
      {editing === rule.id ? <form onSubmit={(event) => { event.preventDefault(); void save(rule); }}><label>{t('Regeltext')}<textarea rows={3} maxLength={2000} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} /></label>{!team && <RuleAim talkOnly={talkOnly} onChange={setTalkOnly} disabled={busy} />}<div><button type="button" className="secondary-button" onClick={() => setEditing(null)}>{t('Abbrechen')}</button><button type="submit" className="primary-button" disabled={busy || !draft.trim()}>{t('Speichern')}</button></div></form> : <><p>{rule.body}</p>{rule.talkOnly && !team && <p className="review-rules-aim">{aim('Nur fürs Gespräch, nicht fürs Ergebnis.')}</p>}</>}
      <div className="review-rules-actions"><label><input type="checkbox" checked={rule.enabled} disabled={busy} onChange={() => void toggle(rule)} /> {t('Bei Planung und Start nutzen')}</label><button type="button" className="secondary-button" disabled={busy} onClick={() => { setEditing(rule.id); setDraft(rule.body); setTalkOnly(!!rule.talkOnly); setConfirmDelete(null); }}>{t('Bearbeiten')}</button>
        {confirmDelete === rule.id ? <><button type="button" className="secondary-button" onClick={() => setConfirmDelete(null)}>{t('Abbrechen')}</button><button type="button" className="secondary-button" disabled={busy} onClick={() => void remove(rule)}>{t('Endgültig entfernen')}</button></> : <button type="button" className="secondary-button" disabled={busy} onClick={() => { setConfirmDelete(rule.id); setEditing(null); }}>{t('Entfernen')}</button>}</div>
    </li>)}</ul>}
  </section>;
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Square } from 'lucide-react';
import type { Card } from '../../shared/types';
import type { CardSpecialistPreview, SpecialistRole, SpecialistFinding } from '../../shared/card-specialists';
import { specialistErrors, specialistFacts, specialistLabels, specialistRoles } from '../../shared/card-specialists';
import { CardSpecialistContract } from './CardSpecialistContract';
import { SpecialistExchange } from './SpecialistExchange';
import './card-specialists.css';

type Reviewer = CardSpecialistPreview['reviewers'][number];
const stamp = (value: string) => new Date(value).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
const statuses = {
  recorded: 'Beleg vorhanden', missing: 'Beleg fehlt', stale: 'Stand prüfen',
  attention: 'Klärung nötig', unavailable: 'Nicht verfügbar', pending: 'Vorgemerkt',
};
const descriptions = {
  qa: 'Abnahmekriterien, Browserberichte und Integrationstests vergleichen',
  design: 'Die letzte Aufnahme und ihre Bildprüfung ansehen',
  disclosure: 'Befunde zu vertraulichen Inhalten in vorbereiteten Commits ansehen',
  architecture: 'Die gebundene API-Version und den letzten lokalen Aufruf vergleichen',
};

export function useCardSpecialists(card: Card, paused: boolean, enabled: boolean) {
  const { id: cardId, projectId } = card;
  const available = enabled && typeof window.studio.cardSpecialists === 'function';
  const [preview, setPreview] = useState<CardSpecialistPreview>();
  const [problem, setProblem] = useState('');
  const [activity, setActivity] = useState<'saving' | 'asking' | 'stopping'>();
  const active = useRef(false);
  const sequence = useRef(0);

  const read = useCallback(async () => {
    if (!available || active.current || document.hidden) return;
    const call = ++sequence.current;
    try {
      const current = await window.studio.cardSpecialists(cardId);
      if (call !== sequence.current) return;
      if (current.cardId !== cardId || current.projectId !== projectId) throw new Error();
      setPreview(current);
      setProblem('');
    } catch {
      if (call !== sequence.current) return;
      setPreview(undefined);
      setProblem('Die Fachprüfung konnte nicht geladen werden.');
    }
  }, [available, cardId, projectId]);

  const reviewing = !!preview?.roles.length && !paused && !preview.paused;
  useEffect(() => {
    if (!available) return;
    void read();
    document.addEventListener('visibilitychange', read);
    window.addEventListener('focus', read);
    return () => {
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('focus', read);
    };
  }, [read, card.updatedAt, available, paused]);

  useEffect(() => {
    if (!reviewing) return;
    const timer = setInterval(read, 20_000);
    return () => clearInterval(timer);
  }, [read, reviewing]);

  useEffect(() => () => {
    sequence.current++;
    if (active.current) void window.studio.stopCardSpecialists(cardId).catch(() => undefined);
  }, [cardId]);

  async function update(choice: SpecialistRole | Reviewer) {
    if (!preview || active.current) return;
    const call = ++sequence.current;
    const saving = typeof choice === 'string';
    active.current = true;
    setActivity(saving ? 'saving' : 'asking');
    setProblem('');
    try {
      const current = saving ? await window.studio.setCardSpecialists({ cardId, projectId,
        expectedRevision: preview.revision, roles: preview.roles.includes(choice)
          ? preview.roles.filter(role => role !== choice) : [...preview.roles, choice] })
        : await window.studio.startCardSpecialists({ cardId, projectId, confirmed: true, reviewerId: choice.id, approval: choice.approval });
      if (call !== sequence.current) return;
      if (current.cardId !== cardId || current.projectId !== projectId) throw new Error();
      setPreview(current);
    } catch (reason) {
      if (call !== sequence.current) return;
      const message = reason instanceof Error ? reason.message : '';
      const known = Object.values(specialistErrors).find(text => message.endsWith(text));
      try {
        const current = await window.studio.cardSpecialists(cardId);
        if (call === sequence.current && current.cardId === cardId && current.projectId === projectId) setPreview(current);
      } catch { if (call === sequence.current) setPreview(undefined); }
      if (call === sequence.current) setProblem(known ?? (saving ? 'Die Auswahl konnte nicht bestätigt werden.' : specialistErrors.failed));
    } finally {
      if (call === sequence.current) { setActivity(undefined); active.current = false; }
    }
  }

  async function stop() {
    if (activity !== 'asking') return;
    setActivity('stopping');
    try { await window.studio.stopCardSpecialists(cardId); }
    catch { if (active.current) { setActivity('asking'); setProblem(specialistErrors.stop); } }
  }

  const pending = preview?.findings.filter(item => item.state !== 'recorded' && item.state !== 'pending').length ?? 0;
  return { available, preview, problem, activity, read, update, stop, pending: reviewing ? pending : 0 };
}

type Controller = ReturnType<typeof useCardSpecialists>;
type Props = {
  control: Controller;
  disabled: boolean;
  paused: boolean;
  questionRole?: SpecialistRole;
  onQuestion: (role: SpecialistRole) => void;
  onSource: (finding: SpecialistFinding) => void;
};

export function CardSpecialists({ control, disabled, paused, questionRole, onQuestion, onSource }: Props) {
  const { preview, activity, problem, update, stop } = control;
  const [chosen, setChosen] = useState('');
  const [consent, setConsent] = useState('');
  const section = useRef<HTMLElement>(null);
  const focus = useRef<SpecialistRole | 'model' | null>(null);
  const frozen = paused || preview?.paused;
  useEffect(() => { setConsent(''); }, [frozen, preview?.fingerprint]);
  useLayoutEffect(() => {
    if (!focus.current || !section.current || activity === 'saving' || activity === 'stopping') return;
    const target = focus.current === 'model'
      ? activity === 'asking' ? '.card-check-working button' : '[role="alert"],.specialist-opinion'
      : '[data-role="' + focus.current + '"]';
    const node = section.current.querySelector<HTMLElement>(target);
    node?.focus({ preventScroll: true });
    if (focus.current === 'model') node?.scrollIntoView?.({ block: 'nearest' });
    if (!activity) focus.current = null;
  }, [activity]);
  if (!preview) return problem ? <p className="inline-error" role="alert">{problem}</p> : <p role="status">Belege werden geladen…</p>;
  const { roles, findings, opinion, reviewers, attempts, limit } = preview;
  const reviewer = chosen ? reviewers.find(item => item.id === chosen) : reviewers.length === 1 ? reviewers[0] : undefined;
  const facts = specialistFacts(findings);
  const running = activity === 'asking' || activity === 'stopping';

  return <section className="card-specialists" aria-label="Fachprüfung für dieses Projekt" ref={section}>
    <div><h3>Prüfbereiche für dieses Projekt</h3>
      <small>Beim Öffnen einer Karte vergleicht Branchloom gespeicherte Belege auf diesem Gerät. Keine neuen Tests oder Freigaben.</small>
    </div>
    {frozen && <p role="status">Das Projekt ist angehalten.</p>}
    {specialistRoles.map(role => {
      const finding = findings.find(item => item.role === role);
      const label = specialistLabels[role];
      return <div key={role} className="specialist-row">
        <label className="card-check-option">
          <input type="checkbox" data-role={role} checked={roles.includes(role)} disabled={disabled || !!activity}
            onChange={() => { focus.current = role; setConsent(''); void update(role); }} />
          <span>{label}{!finding && !frozen && <small>{descriptions[role]}</small>}</span>
          {finding && !frozen && <small>{statuses[finding.state]}</small>}
        </label>
        {finding && !frozen && <div>
          <p aria-live={role === 'architecture' ? 'polite' : undefined}>{finding.observation}</p>
          {finding.source && <small>{finding.source}{finding.checkedAt && <> · <time dateTime={finding.checkedAt}>{stamp(finding.checkedAt)}</time></>}</small>}
          {role === 'architecture' && (finding.contract
            ? <CardSpecialistContract projectId={preview.projectId} cardId={preview.cardId} bound={finding.contract}
                disabled={disabled} onRefresh={() => { setConsent(''); void control.read(); }} />
            : <small>Einrichten unter „Agenten“ → „Gemeinsamer API-Vertrag“.</small>)}
          <div className="specialist-actions">
            {role !== 'architecture' && <button className="text-button" type="button" disabled={disabled} onClick={() => onSource(finding)}>
              {role === 'qa' ? 'Nachweise öffnen' : role === 'design' ? finding.reportId ? 'Aufnahme öffnen' : 'Zur Browser-QA' : 'Datenschutz öffnen'}
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>}
            {finding.question && <button type="button" className="text-button" data-question={role} disabled={disabled}
              aria-expanded={questionRole === role} aria-label={(questionRole === role ? 'Rückfrage ausblenden · ' : 'Rückfrage ansehen · ') + label}
              onClick={() => { setConsent(''); onQuestion(role); }}>{questionRole === role ? 'Rückfrage ausblenden' : 'Rückfrage ansehen'}</button>}
          </div>
        </div>}
      </div>;
    })}
    {problem && <p className="inline-error" role="alert" tabIndex={-1}>{problem}</p>}
    {running ? <div className="card-check-working">
      <span role="status">{activity === 'stopping' ? 'Stopp angefordert…' : 'Codex prüft die Kurzbefunde…'}</span>
      <button type="button" className="secondary-button" disabled={activity === 'stopping'} onClick={() => void stop()}>
        <Square size={14} aria-hidden="true" />Stoppen</button>
    </div> : !frozen && roles.length > 0 && (!questionRole || opinion) && <div className="specialist-opinion" tabIndex={-1}>
      {opinion ? <>
        <h3>Codex zu „{specialistLabels[opinion.role]}“</h3>
        <small>{opinion.reviewerName} · {opinion.model || 'CLI-Standard'} · {stamp(opinion.finishedAt)}</small>
        <SpecialistExchange requester="Fachprüfung" assignment={facts.find(item => item.role === opinion.role)?.observation} reply={opinion} />
        <small>Gespeicherte Einschätzung der Kurzbefunde. Nur zur Ansicht.</small>
      </> : !facts.length ? <small>Für eine zweite Einschätzung braucht Codex mindestens einen zugeordneten Beleg.</small>
        : attempts >= limit ? <p role="status">Alle {limit} Textanfragen für dieses Projekt in den letzten 24 Stunden sind verbraucht.</p>
          : !reviewers.length ? <small>Für eine zweite Einschätzung brauchst du ein aktives Codex-CLI-Standardprofil ohne eigene Startoptionen.</small>
            : <>
              <h3>Codex nach der wichtigsten Lücke fragen</h3>
              <details><summary>Diese Kurzbefunde gehen an das Modell</summary>
                {facts.map(fact => <p key={fact.role}><strong>{specialistLabels[fact.role]}</strong> · {fact.observation}</p>)}
                {preview.criteria?.map(item => <p key={item.role}><strong>{specialistLabels[item.role]} · Skill</strong> {item.criteria.join(' ')}</p>)}
              </details>
              <label className="card-check-field">Codex-Profil
                <select data-specialist-reviewer="" value={reviewer?.id ?? ''} disabled={disabled}
                  onChange={event => { setChosen(event.target.value); setConsent(''); }}>
                  <option value="">Profil wählen</option>
                  {reviewers.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model || 'CLI-Standard'}</option>)}
                </select>
              </label>
              <label className="card-check-option">
                <input type="checkbox" data-specialist-consent="" checked={!!reviewer && reviewer.approval === consent}
                  disabled={disabled || !reviewer} onChange={event => setConsent(event.target.checked ? reviewer!.approval : '')} />
                <span>{preview.criteria ? 'Kurzbefunde und ausgewählte Prüffragen einmal an Codex senden' : 'Diese Kurzbefunde einmal an Codex senden'}
                  <small>Nur die Rollen und Kurztexte, ohne Karteninhalt, Dateien oder Bilder. Jeder Versuch kann Kosten verursachen. Bisher {attempts} von {limit} in 24 Stunden für dieses Projekt.</small>
                </span>
              </label>
              <button type="button" data-specialist-start="" className="primary-button"
                disabled={disabled || !reviewer || reviewer.approval !== consent}
                onClick={() => {
                  if (reviewer && reviewer.approval === consent) { focus.current = 'model'; setConsent(''); void update(reviewer); }
                }}>Codex fragen</button>
            </>}
    </div>}
  </section>;
}

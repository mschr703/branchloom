import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Square } from 'lucide-react';
import type { Card } from '../../shared/types';
import type { CardSpecialistPreview, SpecialistRole, SpecialistFinding } from '../../shared/card-specialists';
import { specialistErrors, specialistFacts, specialistLabels, specialistRoles } from '../../shared/card-specialists';
import { CardSpecialistContract } from './CardSpecialistContract';
import { SpecialistExchange } from './SpecialistExchange';
import { useCardText, type CardText } from './card-phrases-language';
import './card-specialists.css';

type Reviewer = CardSpecialistPreview['reviewers'][number];
const stamp = { dateStyle: 'short', timeStyle: 'short' } as const;
const statuses = {
  recorded: 'Beleg vorhanden', missing: 'Beleg fehlt', stale: 'Stand prüfen',
  attention: 'Klärung nötig', unavailable: 'Nicht verfügbar', pending: 'Vorgemerkt',
} as const;
const descriptions = {
  qa: 'Abnahmekriterien, Browserberichte und Integrationstests vergleichen',
  design: 'Die letzte Aufnahme und ihre Bildprüfung ansehen',
  disclosure: 'Befunde zu vertraulichen Inhalten in vorbereiteten Commits ansehen',
  architecture: 'Die gebundene API-Version und den letzten lokalen Aufruf vergleichen',
} as const;

/** Kinds of findings and of data arrive inside the sentence. */
const observed = (t: CardText, text: string) => t.message(text)
  .replace(/mögliche Zugangsdaten|vertrauliche Pfade|Hinweise im Protokoll|Prüflücken|eine Zahl|einen Wahrheitswert|eine Liste|ein Objekt/g, kind => t.message(kind));

export function useCardSpecialists(card: Card, paused: boolean, enabled: boolean) {
  const t = useCardText();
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
      setProblem(t('Die Fachprüfung konnte nicht geladen werden.'));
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
      if (call === sequence.current) setProblem(known ?? (saving ? t('Die Auswahl konnte nicht bestätigt werden.') : specialistErrors.failed));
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
  const t = useCardText();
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
  if (!preview) return problem ? <p className="inline-error" role="alert">{t.message(problem)}</p> : <p role="status">{t('Belege werden geladen…')}</p>;
  const { roles, findings, opinion, reviewers, attempts, limit } = preview;
  const reviewer = chosen ? reviewers.find(item => item.id === chosen) : reviewers.length === 1 ? reviewers[0] : undefined;
  const facts = specialistFacts(findings);
  const running = activity === 'asking' || activity === 'stopping';

  return <section className="card-specialists" aria-label={t('Fachprüfung für dieses Projekt')} ref={section}>
    <div><h3>{t('Prüfbereiche für dieses Projekt')}</h3>
      <small>{t('Beim Öffnen einer Karte vergleicht Branchloom gespeicherte Belege auf diesem Gerät. Keine neuen Tests oder Freigaben.')}</small>
    </div>
    {frozen && <p role="status">{t('Das Projekt ist angehalten.')}</p>}
    {specialistRoles.map(role => {
      const finding = findings.find(item => item.role === role);
      const label = t.message(specialistLabels[role]);
      return <div key={role} className="specialist-row">
        <label className="card-check-option">
          <input type="checkbox" data-role={role} checked={roles.includes(role)} disabled={disabled || !!activity}
            onChange={() => { focus.current = role; setConsent(''); void update(role); }} />
          <span>{label}{!finding && !frozen && <small>{t(descriptions[role])}</small>}</span>
          {finding && !frozen && <small>{t(statuses[finding.state])}</small>}
        </label>
        {finding && !frozen && <div>
          <p aria-live={role === 'architecture' ? 'polite' : undefined}>{observed(t, finding.observation)}</p>
          {finding.source && <small>{t.message(finding.source)}{finding.checkedAt && <> · <time dateTime={finding.checkedAt}>{t.date(finding.checkedAt, stamp)}</time></>}</small>}
          {role === 'architecture' && (finding.contract
            ? <CardSpecialistContract projectId={preview.projectId} cardId={preview.cardId} bound={finding.contract}
                disabled={disabled} onRefresh={() => { setConsent(''); void control.read(); }} />
            : <small>{t('Einrichten unter „Agenten“ → „Gemeinsamer API-Vertrag“.')}</small>)}
          <div className="specialist-actions">
            {role !== 'architecture' && <button className="text-button" type="button" disabled={disabled} onClick={() => onSource(finding)}>
              {role === 'qa' ? t('Nachweise öffnen') : role === 'design' ? finding.reportId ? t('Aufnahme öffnen') : t('Zur Browser-QA') : t('Datenschutz öffnen')}
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>}
            {finding.question && <button type="button" className="text-button" data-question={role} disabled={disabled}
              aria-expanded={questionRole === role} aria-label={(questionRole === role ? `${t('Rückfrage ausblenden')} · ` : `${t('Rückfrage ansehen')} · `) + label}
              onClick={() => { setConsent(''); onQuestion(role); }}>{questionRole === role ? t('Rückfrage ausblenden') : t('Rückfrage ansehen')}</button>}
          </div>
        </div>}
      </div>;
    })}
    {problem && <p className="inline-error" role="alert" tabIndex={-1}>{t.message(problem)}</p>}
    {running ? <div className="card-check-working">
      <span role="status">{activity === 'stopping' ? t('Stopp angefordert…') : t('Codex prüft die Kurzbefunde…')}</span>
      <button type="button" className="secondary-button" disabled={activity === 'stopping'} onClick={() => void stop()}>
        <Square size={14} aria-hidden="true" />{t('Stoppen')}</button>
    </div> : !frozen && roles.length > 0 && (!questionRole || opinion) && <div className="specialist-opinion" tabIndex={-1}>
      {opinion ? <>
        <h3>{t('Codex zu „{0}“', t.message(specialistLabels[opinion.role]))}</h3>
        <small>{opinion.reviewerName} · {opinion.model || t('CLI-Standard')} · {t.date(opinion.finishedAt, stamp)}</small>
        <SpecialistExchange requester={t('Fachprüfung')} assignment={facts.find(item => item.role === opinion.role)?.observation} reply={opinion} />
        <small>{t('Gespeicherte Einschätzung der Kurzbefunde. Nur zur Ansicht.')}</small>
      </> : !facts.length ? <small>{t('Für eine zweite Einschätzung braucht Codex mindestens einen zugeordneten Beleg.')}</small>
        : attempts >= limit ? <p role="status">{t('Alle {0} Textanfragen für dieses Projekt in den letzten 24 Stunden sind verbraucht.', limit)}</p>
          : !reviewers.length ? <small>{t('Für eine zweite Einschätzung brauchst du ein aktives Codex-CLI-Standardprofil ohne eigene Startoptionen.')}</small>
            : <>
              <h3>{t('Codex nach der wichtigsten Lücke fragen')}</h3>
              <details><summary>{t('Diese Kurzbefunde gehen an das Modell')}</summary>
                {facts.map(fact => <p key={fact.role}><strong>{t.message(specialistLabels[fact.role])}</strong> · {fact.observation}</p>)}
                {preview.criteria?.map(item => <p key={item.role}><strong>{t.message(specialistLabels[item.role])} · {t('Skill')}</strong> {item.criteria.join(' ')}</p>)}
              </details>
              <label className="card-check-field">{t('Codex-Profil')}
                <select data-specialist-reviewer="" value={reviewer?.id ?? ''} disabled={disabled}
                  onChange={event => { setChosen(event.target.value); setConsent(''); }}>
                  <option value="">{t('Profil wählen')}</option>
                  {reviewers.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model || t('CLI-Standard')}</option>)}
                </select>
              </label>
              <label className="card-check-option">
                <input type="checkbox" data-specialist-consent="" checked={!!reviewer && reviewer.approval === consent}
                  disabled={disabled || !reviewer} onChange={event => setConsent(event.target.checked ? reviewer!.approval : '')} />
                <span>{preview.criteria ? t('Kurzbefunde und ausgewählte Prüffragen einmal an Codex senden') : t('Diese Kurzbefunde einmal an Codex senden')}
                  <small>{t('Nur die Rollen und Kurztexte, ohne Karteninhalt, Dateien oder Bilder. Jeder Versuch kann Kosten verursachen. Bisher {0} von {1} in 24 Stunden für dieses Projekt.', attempts, limit)}</small>
                </span>
              </label>
              <button type="button" data-specialist-start="" className="primary-button"
                disabled={disabled || !reviewer || reviewer.approval !== consent}
                onClick={() => {
                  if (reviewer && reviewer.approval === consent) { focus.current = 'model'; setConsent(''); void update(reviewer); }
                }}>{t('Codex fragen')}</button>
            </>}
    </div>}
  </section>;
}

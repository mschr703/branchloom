import { useLayoutEffect, useRef, useState } from 'react';
import { JointCheckSummaryView, type SetChecks } from './JointCheckSummaryView';
import type { JointCheckStatus } from '../../shared/team-joint-check-status';
import { jointMessage } from '../../shared/team-joint-messages';
import type { JointResult, JointScope } from '../../shared/team-joint-result';
import { MAX_MANUAL_STEPS, MAX_ROUTE_PAGES, type JointCheck, type JointCheckRequest, type JointChecks,
  type ManualStep, type RouteCheck, type RouteStepState } from '../../shared/team-joint-checks';
import { useJointText, type JointPhrase, type JointText } from './joint-phrases-language';
import './team-joint-checks.css';

const empty = (): ManualStep => ({ expected: '', observed: '', state: 'open' });
const stateLabels: Record<RouteStepState, JointPhrase> = {
  visible: 'Sichtbar', 'missing-page': 'Seite fehlt', 'missing-target': 'Zielseite fehlt',
  'missing-link': 'Kein sichtbarer Link', inconclusive: 'Nicht beurteilbar', skipped: 'Nicht erreicht',
};
const manualLabels = { passed: 'Wie erwartet', failed: 'Abweichung', open: 'Offen' } as const satisfies Record<string, JointPhrase>;
const short = (value: string) => value.slice(0, 10);
const stamp = (t: JointText, value: string) => t.date(value, { dateStyle: 'medium', timeStyle: 'short' });
function outcome(item: JointCheck): JointPhrase {
  if (item.source === 'manual') {
    if (item.steps.some(s => s.state === 'failed')) return 'Abweichung beobachtet';
    return item.steps.some(s => s.state === 'open') ? 'Teilweise beobachtet' : 'Wie erwartet beobachtet';
  }
  const states = item.desktop.concat(item.mobile);
  if (states.some(s => s.startsWith('missing-'))) return 'Unterbrechung erkannt';
  return states.every(s => s === 'visible') ? 'Linkfolge belegt' : 'Unvollständige Prüfung';
}

function LinkEvidence({ item }: { item: RouteCheck }) {
  const t = useJointText();
  return <ol>{item.pages.map((page, i) => <li key={i}>
    <bdi>{page}</bdi>{i < item.pages.length - 1 && <> → <bdi>{item.pages[i + 1]}</bdi></>}
    <span>{t('Desktop')} · {t(stateLabels[item.desktop[i]!])} / {t('Mobil')} · {t(stateLabels[item.mobile[i]!])}</span>
  </li>)}</ol>;
}

function Record({ item, current, onRepeat, busy }: {
  item: JointCheck; current: boolean; onRepeat: () => void; busy: boolean;
}) {
  const t = useJointText();
  return <details>
    <summary>{item.source === 'manual' ? t('Eigene Probe') : t('Statische Linkfolge')} · {t(outcome(item))}
      {!current && ` · ${t('Früherer Stand')}`} · <time dateTime={item.checkedAt}>{stamp(t, item.checkedAt)}</time>
    </summary>
    <p>{t('Absprache {0}', item.revision)} · <code title={item.baseCommit}>{short(item.baseCommit)}</code> → <code title={item.commit}>{short(item.commit)}</code></p>
    {item.contributions.map(part => <p key={part.runId}>
      <span title={part.cardId}>{t('Karte {0}', short(part.cardId))}</span> · <span title={part.runId}>{t('Lauf {0}', short(part.runId))}</span>
      {' · '}<code title={part.commit}>{short(part.commit)}</code>
    </p>)}
    {item.source === 'manual' ? <ol>{item.steps.map((step, index) => <li key={index}>
      {step.expected}<span>{t(manualLabels[step.state])}{step.observed && ' · ' + step.observed}</span>
    </li>)}</ol> : <LinkEvidence item={item} />}
    <button type="button" className="text-button" disabled={busy} onClick={onRepeat}>{t('Für neuen Versuch übernehmen')}</button>
  </details>;
}

export function TeamJointChecks({ scope, result, disabled, onBusy, invalidate, status, reported, changeStatus }: {
  status?: JointCheckStatus; reported?: boolean; changeStatus?: SetChecks;
  scope: JointScope; result: JointResult; disabled: boolean; onBusy: (busy: boolean) => void; invalidate: (reason: unknown) => void;
}) {
  const t = useJointText();
  const [book, setBook] = useState<JointChecks>();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'route' | 'manual'>('manual');
  const [pages, setPages] = useState(['', '']);
  const [steps, setSteps] = useState<ManualStep[]>([empty()]);
  const [witnessed, setWitnessed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const run = useRef(0);
  const first = useRef<HTMLFieldSetElement>(null);
  const focus = useRef(false);
  const { commit, fingerprint } = result;
  const target = { ...scope, commit, fingerprint, confirmed: true as const };
  useLayoutEffect(() => () => { run.current++; }, []);
  useLayoutEffect(() => {
    if (focus.current) {
      focus.current = false;
      first.current?.querySelector<HTMLElement>('input, select')?.focus();
    }
  }, [steps, pages, mode]);
  async function submit(input: JointCheckRequest) {
    if (disabled || busy) return;
    const generation = ++run.current;
    setBusy(true); onBusy(true); setMessage('');
    try {
      const next = await window.studio.checkTeamJointResult(input);
      if (run.current !== generation) return;
      if (next.commit !== commit || next.fingerprint !== fingerprint) throw Error(jointMessage.changed);
      if (input.action === 'list') {
        setOpen(true);
        if (!book) setMode(next.pages.length >= 2 ? 'route' : 'manual');
      } else {
        const saved = next.history[0];
        if (!saved || saved.commit !== commit || saved.fingerprint !== fingerprint || saved.source !== input.action)
          throw Error(jointMessage.changed);
        setMessage(`${outcome(saved)} · Lokal protokolliert.`);
        setWitnessed(false);
      }
      setBook(next);
    } catch (reason) {
      if (run.current !== generation) return;
      if (String(reason).includes(jointMessage.checkInput)) setMessage(jointMessage.checkInput);
      else invalidate(reason);
    } finally {
      if (run.current === generation) { setBusy(false); onBusy(false); }
    }
  }

  function repeat(item: JointCheck) {
    setWitnessed(false); setMessage(''); setMode(item.source);
    if (item.source === 'manual') setSteps(item.steps.map(({ expected }) => ({ ...empty(), expected })));
    else {
      const next = item.pages.map(page => book?.pages.includes(page) ? page : '');
      setPages(next);
      if (next.includes('')) setMessage('Eine Seite fehlt im neuen Stand. Wähle die Folge erneut aus.');
    }
    focus.current = true;
  }
  function change(index: number, patch: Partial<ManualStep>) {
    setSteps(steps.map((step, i) => i === index ? { ...step, ...patch } : step));
    setMessage(''); setWitnessed(false);
  }

  const blocked = disabled || busy;
  const valid = mode === 'manual' ? witnessed && steps.some(step => step.state !== 'open') &&
    steps.every(step => step.expected.trim() && (step.state === 'open' || step.observed.trim())) :
    pages.every((page, index) => !!page && book?.pages.includes(page) && pages[index - 1] !== page);
  const local = book ? book.localChecks : result.localChecks;
  return <section className="joint-checks" aria-label={t('Lokales Prüfprotokoll')}>
    {local && <JointCheckSummaryView key={[commit, fingerprint, local.manualId, local.routeId, status?.revision].join('/')}
      scope={scope} commit={commit} fingerprint={fingerprint} status={status} reported={reported}
      local={local} disabled={blocked} submit={changeStatus} />}
    <button type="button" className="text-button" aria-expanded={open} disabled={blocked}
      onClick={() => open ? setOpen(false) : void submit({ ...target, action: 'list' })}>
      {open ? t('Prüfprotokoll schließen') : t('Linkfolge prüfen oder eigene Probe dokumentieren')}
    </button>
    {open && book && <>
      <p>{t('Die Details bleiben auf diesem Gerät. Einen Kurzbeleg teilst du separat. Die Freigabe bleibt unverändert.')}</p>
      <fieldset disabled={blocked} ref={first}>
        {book.pages.length >= 2 && <label>{t('Prüfart')}
          <select value={mode} onChange={event => {
            setMode(event.currentTarget.value === 'manual' ? 'manual' : 'route'); setWitnessed(false); setMessage('');
          }}>
            <option value="route">{t('Statische Linkfolge')}</option>
            <option value="manual">{t('Eigene Funktions- oder Spielprobe')}</option>
          </select>
        </label>}
        {mode === 'route' ? <>
          <p>{t('Branchloom prüft sichtbare Links und Zielseiten in der Offline-Kopie auf Desktop und Mobil. JavaScript und Anmeldungen bleiben aus.')}</p>
          {pages.map((page, i) => <label key={i}>{i === 0 ? t('Startseite') : t('Ziel {0}', i)}
            <select value={page} onChange={event => {
              const selected = event.currentTarget.value;
              setPages(pages.map((path, j) => i === j ? selected : path)); setMessage('');
            }}>
              <option value="">{t('Seite wählen')}</option>
              {book.pages.map(path => <option key={path} disabled={path === pages[i - 1]} value={path}>{path}</option>)}
            </select>
          </label>)}
          <div className="joint-actions">
            {pages.length < MAX_ROUTE_PAGES && <button type="button" className="text-button"
              onClick={() => { setPages([...pages, '']); setMessage(''); }}>{t('Weiteres Ziel')}</button>}
            {pages.length > 2 && <button type="button" className="text-button"
              onClick={() => { setPages(pages.slice(0, -1)); setMessage(''); }}>{t('Letztes Ziel entfernen')}</button>}
          </div>
        </> : <>
          <p>{t('Nutze „Ordner öffnen“ für den gemeinsamen Stand. Probiere das Zusammenspiel selbst in deiner Anwendung aus. Branchloom startet kein Spiel und beobachtet den Ablauf nicht.')}</p>
          {steps.map((step, i) => <div key={i} className="joint-manual-step">
            <label>{t('{0}. Schritt und Erwartung', i + 1)}
              <input value={step.expected} maxLength={240} onChange={event => change(i, { expected: event.currentTarget.value })} />
            </label>
            <label>{t('Ergebnis')}
              <select value={step.state} onChange={event => change(i, { state: event.currentTarget.value as ManualStep['state'] })}>
                <option value="open">{t('Offen')}</option><option value="passed">{t('Wie erwartet')}</option><option value="failed">{t('Abweichung')}</option>
              </select>
            </label>
            <label>{t('Beobachtung')}
              <input value={step.observed} maxLength={240} onChange={event => change(i, { observed: event.currentTarget.value })} />
            </label>
            {steps.length > 1 && <button type="button" className="text-button" onClick={() => {
              setSteps(steps.filter((_, n) => n !== i)); setWitnessed(false); setMessage('');
            }}>{t('Schritt entfernen')}</button>}
          </div>)}
          {steps.length < MAX_MANUAL_STEPS && <button type="button" className="text-button" onClick={() => {
            setSteps([...steps, empty()]); setWitnessed(false); setMessage('');
          }}>{t('Schritt hinzufügen')}</button>}
          <label className="joint-consent">
            <input type="checkbox" checked={witnessed} onChange={event => setWitnessed(event.currentTarget.checked)} />
            <span>{t.rich('Ich habe diese Beobachtungen selbst am Prüfstand {0} gemacht.', <code title={commit}>{short(commit)}</code>)}</span>
          </label>
        </>}
        <button type="button" className="secondary-button" disabled={!valid} onClick={() => void submit(mode === 'route'
          ? { ...target, action: 'route', pages } : { ...target, action: 'manual', steps, witnessed: true })}>
          {mode === 'route' ? t('Linkfolge prüfen') : t('Eigene Probe speichern')}
        </button>
      </fieldset>
    </>}
    {busy && <p role="status">{t('Prüfstand wird verifiziert …')}</p>}
    {message && open && <p role="status">{t.message(message)}</p>}
    {open && book && !!book.history.length && <div>
      <strong>{t('Letzte Versuche dieser Absprache')}</strong>
      {book.history.map(item => <Record key={item.id} item={item} busy={blocked}
        current={commit === item.commit && result.baseCommit === item.baseCommit && fingerprint === item.fingerprint &&
          scope.revision === item.revision} onRepeat={() => repeat(item)} />)}
    </div>}
  </section>;
}

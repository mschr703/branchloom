import { useLayoutEffect, useRef, useState } from 'react';
import { JointCheckSummaryView, type SetChecks } from './JointCheckSummaryView';
import type { JointCheckStatus } from '../../shared/team-joint-check-status';
import { jointMessage } from '../../shared/team-joint-messages';
import type { JointResult, JointScope } from '../../shared/team-joint-result';
import { MAX_MANUAL_STEPS, MAX_ROUTE_PAGES, type JointCheck, type JointCheckRequest, type JointChecks,
  type ManualStep, type RouteCheck, type RouteStepState } from '../../shared/team-joint-checks';
import './team-joint-checks.css';

const empty = (): ManualStep => ({ expected: '', observed: '', state: 'open' });
const stateLabels: Record<RouteStepState, string> = {
  visible: 'Sichtbar', 'missing-page': 'Seite fehlt', 'missing-target': 'Zielseite fehlt',
  'missing-link': 'Kein sichtbarer Link', inconclusive: 'Nicht beurteilbar', skipped: 'Nicht erreicht',
};
const manualLabels = { passed: 'Wie erwartet', failed: 'Abweichung', open: 'Offen' };
const short = (value: string) => value.slice(0, 10);
const stamp = (value: string) => new Date(value).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
function outcome(item: JointCheck) {
  if (item.source === 'manual') {
    if (item.steps.some(s => s.state === 'failed')) return 'Abweichung beobachtet';
    return item.steps.some(s => s.state === 'open') ? 'Teilweise beobachtet' : 'Wie erwartet beobachtet';
  }
  const states = item.desktop.concat(item.mobile);
  if (states.some(s => s.startsWith('missing-'))) return 'Unterbrechung erkannt';
  return states.every(s => s === 'visible') ? 'Linkfolge belegt' : 'Unvollständige Prüfung';
}

function LinkEvidence({ item }: { item: RouteCheck }) {
  return <ol>{item.pages.map((page, i) => <li key={i}>
    <bdi>{page}</bdi>{i < item.pages.length - 1 && <> → <bdi>{item.pages[i + 1]}</bdi></>}
    <span>Desktop · {stateLabels[item.desktop[i]!]} / Mobil · {stateLabels[item.mobile[i]!]}</span>
  </li>)}</ol>;
}

function Record({ item, current, onRepeat, busy }: {
  item: JointCheck; current: boolean; onRepeat: () => void; busy: boolean;
}) {
  return <details>
    <summary>{item.source === 'manual' ? 'Eigene Probe' : 'Statische Linkfolge'} · {outcome(item)}
      {!current && ' · Früherer Stand'} · <time dateTime={item.checkedAt}>{stamp(item.checkedAt)}</time>
    </summary>
    <p>Absprache {item.revision} · <code title={item.baseCommit}>{short(item.baseCommit)}</code> → <code title={item.commit}>{short(item.commit)}</code></p>
    {item.contributions.map(part => <p key={part.runId}>
      <span title={part.cardId}>Karte {short(part.cardId)}</span> · <span title={part.runId}>Lauf {short(part.runId)}</span>
      {' · '}<code title={part.commit}>{short(part.commit)}</code>
    </p>)}
    {item.source === 'manual' ? <ol>{item.steps.map((step, index) => <li key={index}>
      {step.expected}<span>{manualLabels[step.state]}{step.observed && ' · ' + step.observed}</span>
    </li>)}</ol> : <LinkEvidence item={item} />}
    <button type="button" className="text-button" disabled={busy} onClick={onRepeat}>Für neuen Versuch übernehmen</button>
  </details>;
}

export function TeamJointChecks({ scope, result, disabled, onBusy, invalidate, status, reported, changeStatus }: {
  status?: JointCheckStatus; reported?: boolean; changeStatus?: SetChecks;
  scope: JointScope; result: JointResult; disabled: boolean; onBusy: (busy: boolean) => void; invalidate: (reason: unknown) => void;
}) {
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
        setMessage(outcome(saved) + ' · Lokal protokolliert.');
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
  return <section className="joint-checks" aria-label="Lokales Prüfprotokoll">
    {local && <JointCheckSummaryView key={[commit, fingerprint, local.manualId, local.routeId, status?.revision].join('/')}
      scope={scope} commit={commit} fingerprint={fingerprint} status={status} reported={reported}
      local={local} disabled={blocked} submit={changeStatus} />}
    <button type="button" className="text-button" aria-expanded={open} disabled={blocked}
      onClick={() => open ? setOpen(false) : void submit({ ...target, action: 'list' })}>
      {open ? 'Prüfprotokoll schließen' : 'Linkfolge prüfen oder eigene Probe dokumentieren'}
    </button>
    {open && book && <>
      <p>Die Details bleiben auf diesem Gerät. Einen Kurzbeleg teilst du separat. Die Freigabe bleibt unverändert.</p>
      <fieldset disabled={blocked} ref={first}>
        {book.pages.length >= 2 && <label>Prüfart
          <select value={mode} onChange={event => {
            setMode(event.currentTarget.value === 'manual' ? 'manual' : 'route'); setWitnessed(false); setMessage('');
          }}>
            <option value="route">Statische Linkfolge</option>
            <option value="manual">Eigene Funktions- oder Spielprobe</option>
          </select>
        </label>}
        {mode === 'route' ? <>
          <p>Branchloom prüft sichtbare Links und Zielseiten in der Offline-Kopie auf Desktop und Mobil. JavaScript und Anmeldungen bleiben aus.</p>
          {pages.map((page, i) => <label key={i}>{i === 0 ? 'Startseite' : 'Ziel ' + i}
            <select value={page} onChange={event => {
              const selected = event.currentTarget.value;
              setPages(pages.map((path, j) => i === j ? selected : path)); setMessage('');
            }}>
              <option value="">Seite wählen</option>
              {book.pages.map(path => <option key={path} disabled={path === pages[i - 1]} value={path}>{path}</option>)}
            </select>
          </label>)}
          <div className="joint-actions">
            {pages.length < MAX_ROUTE_PAGES && <button type="button" className="text-button"
              onClick={() => { setPages([...pages, '']); setMessage(''); }}>Weiteres Ziel</button>}
            {pages.length > 2 && <button type="button" className="text-button"
              onClick={() => { setPages(pages.slice(0, -1)); setMessage(''); }}>Letztes Ziel entfernen</button>}
          </div>
        </> : <>
          <p>Nutze „Ordner öffnen“ für den gemeinsamen Stand. Probiere das Zusammenspiel selbst in deiner Anwendung aus. Branchloom startet kein Spiel und beobachtet den Ablauf nicht.</p>
          {steps.map((step, i) => <div key={i} className="joint-manual-step">
            <label>{i + 1}. Schritt und Erwartung
              <input value={step.expected} maxLength={240} onChange={event => change(i, { expected: event.currentTarget.value })} />
            </label>
            <label>Ergebnis
              <select value={step.state} onChange={event => change(i, { state: event.currentTarget.value as ManualStep['state'] })}>
                <option value="open">Offen</option><option value="passed">Wie erwartet</option><option value="failed">Abweichung</option>
              </select>
            </label>
            <label>Beobachtung
              <input value={step.observed} maxLength={240} onChange={event => change(i, { observed: event.currentTarget.value })} />
            </label>
            {steps.length > 1 && <button type="button" className="text-button" onClick={() => {
              setSteps(steps.filter((_, n) => n !== i)); setWitnessed(false); setMessage('');
            }}>Schritt entfernen</button>}
          </div>)}
          {steps.length < MAX_MANUAL_STEPS && <button type="button" className="text-button" onClick={() => {
            setSteps([...steps, empty()]); setWitnessed(false); setMessage('');
          }}>Schritt hinzufügen</button>}
          <label className="joint-consent">
            <input type="checkbox" checked={witnessed} onChange={event => setWitnessed(event.currentTarget.checked)} />
            <span>Ich habe diese Beobachtungen selbst am Prüfstand <code title={commit}>{short(commit)}</code> gemacht.</span>
          </label>
        </>}
        <button type="button" className="secondary-button" disabled={!valid} onClick={() => void submit(mode === 'route'
          ? { ...target, action: 'route', pages } : { ...target, action: 'manual', steps, witnessed: true })}>
          {mode === 'route' ? 'Linkfolge prüfen' : 'Eigene Probe speichern'}
        </button>
      </fieldset>
    </>}
    {busy && <p role="status">Prüfstand wird verifiziert …</p>}
    {message && open && <p role="status">{message}</p>}
    {open && book && !!book.history.length && <div>
      <strong>Letzte Versuche dieser Absprache</strong>
      {book.history.map(item => <Record key={item.id} item={item} busy={blocked}
        current={commit === item.commit && result.baseCommit === item.baseCommit && fingerprint === item.fingerprint &&
          scope.revision === item.revision} onRepeat={() => repeat(item)} />)}
    </div>}
  </section>;
}

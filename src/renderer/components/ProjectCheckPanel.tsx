import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ProjectCheckConfig as Config, ProjectCheckPhase, ProjectCheckRequest, ProjectCheckReport,
  ProjectCheckScope, ProjectCheckTarget as Target, ProjectCheckView as View } from '../../shared/project-check';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import { failureText, isTransportOutage } from '../failure-text';
import type { LanguagePreference } from '../language';
import { projectCheckText, measuredDetail, type CheckText } from './project-check-language';
import { ProjectCheckSteps, stepName, targetName, validSteps, withoutObservations } from './ProjectCheckSteps';

type Action = ProjectCheckRequest['action'];
const phases = {
  idle: 'Noch keine Prüfung', planning: 'Schritte werden vorgeschlagen …', ready: 'Prüfe die Schritte vor dem Start.',
  checking: 'Prüfung läuft', waiting: 'Wartet auf eine neue Übernahme', passed: 'Bestanden', failed: 'Fehlgeschlagen',
  untested: 'Nicht geprüft', stopped: 'Gestoppt', error: 'Prüfung unterbrochen',
} as const satisfies Record<ProjectCheckPhase, string>;
const outcomes = { pass: 'Bestanden', fail: 'Fehlgeschlagen', untested: 'Nicht geprüft' } as const;
const studioRefresh = 'Übernahmen ändern die Testkopie nicht. Speichere den neuen Stand in Studio und bestätige ihn vor jeder Wiederholung.';
const confirmCopy = 'Ist der aktuelle Stand in „{0}“ gespeichert? Dieselben Schritte jetzt erneut prüfen?';
const teamNotice = 'Die Karte ist für das Team sichtbar. Sie enthält den Prüfbericht und die Schritte zum Nachstellen.';
const slowGit = 'Git hat zu lange gebraucht. Versuch es gleich noch einmal.';
const targetKey = (target: Target) => JSON.stringify([target.kind, target.id, target.name]);
const busy = (phase: ProjectCheckPhase) => phase === 'planning' || phase === 'checking';
const watching = (phase: ProjectCheckPhase) => busy(phase) || phase === 'waiting';

function editable(view: View): Config {
  const saved = view.config;
  // A proposal, a different profile or a fresh run never inherits a permission.
  return {
    goal: saved?.goal ?? '', agentId: saved?.agentId ?? '',
    target: saved?.target ?? view.targets.find(x => x.kind === 'project') ?? { kind: 'project', name: '', id: '' },
    steps: withoutObservations(saved?.steps ?? []), maxRounds: saved?.maxRounds ?? 2, maxCalls: saved?.maxCalls ?? 3,
    automatic: false, repair: false,
  };
}

function History({ reports, t, openCard, repair, disabled, team }: {
  team: boolean;
  reports: ProjectCheckReport[];
  t: CheckText;
  openCard: (id: string) => void;
  repair?: () => void;
  disabled: boolean;
}) {
  if (!reports.length) return null;
  return <section className="project-check-section">
    <h3>{t('Verlauf')}</h3>
    {reports.map((report, index) => <details className="project-check-report" key={report.at} open={!index}>
      <summary>{report.superseded && <>{t('Früherer Projektstand')} · </>}{t(phases[report.phase])}
        {report.analysisMissing && <> · {t('Bewertung durch das Prüfprofil fehlt')}</>}
        {' · '}<time>{t.date(report.at, { dateStyle: 'short', timeStyle: 'short' })}</time>
        {report.target && <> · <bdi>{targetName(report.target, t)}</bdi></>}</summary>
      {report.superseded && <p>{t('Prüfe den aktuellen Stand, bevor du Nacharbeit anlegst.')}</p>}
      <p>{report.analysisMissing || report.superseded ? checkMessage(t, report.summary)
        : report.phase === 'untested' && report.observations[0]?.detail === report.summary
        ? measuredDetail(t, report.summary) : report.summary}</p>
      <ol>
        {report.observations.map((observation, i) => {
          const step = report.steps?.[i];
          return <li key={i}>
            <div className="project-check-row">
              <strong>{t('Schritt {0}', i + 1)}{step && <> · <bdi>{stepName(step, report.target, t)}</bdi></>}</strong>
              <span data-tone={observation.status === 'pass' ? 'good' : observation.status === 'fail' ? 'error' : undefined}>
                {t(outcomes[observation.status])}
              </span>
            </div>
            <p>{step?.manual
              ? <>{t('Eigene Beobachtung')} · <bdi>{step.manual.detail}</bdi></>
              : <bdi>{measuredDetail(t, observation.detail)}</bdi>}</p>
          </li>;
        })}
      </ol>
      {report.repair
        ? <button type="button" className="text-button" onClick={() => openCard(report.repair!.id)}>
          {t('Nacharbeit')} · <bdi>{report.repair.title}</bdi>
        </button>
        : !index && !report.superseded && repair && report.phase === 'failed' && report.observations.some(o => o.status === 'fail') &&
          <div className="project-check-actions">
            <button type="button" className="secondary-button" disabled={disabled} onClick={repair}>{t('Nacharbeit als Karte anlegen')}</button>
            <p>{team && <>{t(teamNotice)} </>}{t('Die Karte startet keinen Agenten.')}</p>
          </div>}
    </details>)}
  </section>;
}

type BookKey = keyof typeof projectCheckText.book;
// Tool observations and reviewer prose are plain text. Transport errors are never copied here.
function checkMessage(t: CheckText, text: string) {
  return Object.hasOwn(projectCheckText.book, text) ? t(text as BookKey) : text;
}

function Setup({ t, config, view, change, disabled, search, searched, plan, canPlan, used, team }: {
  team: boolean;
  t: CheckText; config: Config; view: View; change: (fields: Partial<Config>) => void;
  disabled: boolean; search: () => void; searched: boolean; plan: () => void; canPlan: boolean; used: number;
}) {
  const target = view.targets.find(x => targetKey(x) === targetKey(config.target));
  const known = view.profiles.some(x => x.id === config.agentId);
  const studio = target?.kind === 'studio';
  const site = config.target.kind === 'site';
  const manual = config.steps.some(step => step.manual);
  const reset = { automatic: false, repair: false };
  function choose(key: string) {
    const next = view.targets.find(x => targetKey(x) === key);
    if (!next || key === targetKey(config.target)) return;
    const sameRoute = site && next.kind === 'site';
    const sameGame = config.target.kind === 'studio' && next.kind === 'studio';
    if (config.steps.length && !window.confirm(t(sameRoute
      ? 'Den bisherigen Seitenweg für die ausgewählte Fassung übernehmen?'
      : sameGame ? 'Die bisherigen Schritte für „{0}“ übernehmen?'
      : 'Neues Testziel wählen und die bisherigen Schritte verwerfen?', next.name))) return;
    change({ target: next, steps: sameRoute || sameGame ? config.steps : [], ...reset });
  }
  return <>
    <section className="project-check-section">
      <label>{t('Projektziel')}
        <textarea value={config.goal} rows={3} autoComplete="off" disabled={disabled} maxLength={3000} required
          placeholder={t('Was soll jemand mit dem fertigen Projekt tun können?')}
          onChange={event => {
            if (manual && !window.confirm(t('Ein neues Ziel entfernt deine Beobachtungen. Fortfahren?'))) return;
            change({ goal: event.currentTarget.value, steps: withoutObservations(config.steps), ...reset });
          }} />
      </label>
      <div className="project-check-grid">
        <label>{t('Unabhängiges Prüfprofil')}
          <select required disabled={disabled || !view.profiles.length} value={known ? config.agentId : ''}
            onChange={event => change({ agentId: event.currentTarget.value, ...reset })}>
            <option value="" disabled>{t('Profil wählen')}</option>
            {view.profiles.map(agent => <option value={agent.id} key={agent.id}>{agent.name}</option>)}
          </select>
        </label>
        <div className="project-check-field">
          <label>{t('Testziel')}
            <select required disabled={disabled} value={target ? targetKey(target) : ''} onChange={event => choose(event.currentTarget.value)}>
              {!target && <option value="" disabled>{t('Ziel wählen')}</option>}
              {view.targets.map(x => <option value={targetKey(x)} key={targetKey(x)}>{targetName(x, t)}</option>)}
            </select>
          </label>
          <button type="button" className="text-button" onClick={search} disabled={disabled}>{t(team ? 'Studio-Testkopien suchen' : 'Website und Studio-Testkopien suchen')}</button>
        </div>
      </div>
      {!view.profiles.length ? <p role="status">{t('Kein unabhängiges Profil verfügbar. Richte unter Einstellungen → Agenten ein weiteres Profil ein.')}</p>
        : (!target || (!known && config.agentId)) && <p role="status">{t('Ziel oder Profil nicht mehr verfügbar. Wähle eine neue Kombination.')}</p>}
      {searched && !team && !studio && !view.targets.some(x => x.kind === 'site') && <p>{t('Für eine Website ist ein übernommener Stand mit index.html nötig.')}</p>}
      {searched && !site && !view.targets.some(x => x.kind === 'studio') &&
        <p role="status">{t('Öffne in Roblox Studio eine lokale Testkopie mit dem Namen BranchloomQA-….rbxlx und suche erneut.')}</p>}
      {target && site && <p>{t('Nur statische Links, kein JavaScript oder Formular.')} {t('Die Prüfung gilt für diese Fassung. Wähle eine neue Fassung nach der Übernahme erneut aus.')}</p>}
      {target && !site && <p>{t(studio ? 'Die Schritte laufen nur in der gewählten Studio-Testkopie.' :
        'Das Profil bewertet die freigegebenen Belege. Es bedient die App oder das Spiel dabei nicht.')}
        {studio && <> {t(studioRefresh)}</>}</p>}
      {target?.kind === 'project' && <p>{t(team ? 'Ergänze deine eigenen Beobachtungen zu den einzelnen Schritten.' : 'Als automatischer Beleg zählt nur ein exakt passender, bereits bestandener npm run-Befehl. Ergänze andere Ergebnisse selbst.')}</p>}
      <p>{t('Das Prüfprofil erhält Ziel, Kartentitel, freigegebene Ergebnisbelege, Schritte und Beobachtungen.')}</p>
    </section>
    <section className="project-check-section">
      <div className="project-check-row">
        <h3>{t(site ? 'Seitenweg (Desktop und Mobil)' : 'Prüfschritte')}</h3>
        {config.steps.length > 0 && <button className="text-button" type="button" disabled={!canPlan} onClick={plan}>{t('Schritte neu vorschlagen')}</button>}
      </div>
      <ProjectCheckSteps t={t} kind={config.target.kind} steps={config.steps} update={steps => change({ steps, ...reset })}
        disabled={disabled || !target} />
    </section>
    <section className="project-check-section">
      <h3>{t('Prüfrunden und Automatik')}</h3>
      <div className="project-check-grid">
        {(['maxRounds', 'maxCalls'] as const).map(field => <label key={field}>
          {t(field === 'maxRounds' ? 'Maximale Prüfrunden' : 'Maximale Modellaufrufe')}
          <select value={manual && field === 'maxRounds' ? 1 : config[field]} disabled={disabled || (manual && field === 'maxRounds')}
            onChange={event => change({ [field]: Number(event.currentTarget.value), ...reset })}>
            {Array.from({ length: field === 'maxRounds' ? 5 : 10 }, (_, i) => <option key={i}>{i + 1}</option>)}
          </select>
        </label>)}
      </div>
      <p>{t('Pro Vorschlag und Runde höchstens ein Modellaufruf. Ohne Beleg entfällt der Aufruf für die Runde.')}</p>
      {used > 0 && <p className="project-check-meta">{t('Modellaufrufe')} {used} / {config.maxCalls}</p>}
      {(!config.steps.length || used > 0) && config.maxCalls < 2 && <p role="status">{t('Für einen Vorschlag und einen Test brauchst du mindestens zwei Modellaufrufe.')}</p>}
      {manual && <p role="status">{t('Deine Beobachtungen gehen beim Start an das gewählte Prüfprofil. Sie gelten für eine Prüfung.')}</p>}
      {config.steps.length > 0 && !manual && !(team && config.target.kind === 'project') && <>
        {config.target.kind === 'project' && <label>
          <input type="checkbox" checked={config.automatic} disabled={disabled || config.maxRounds < 2 || config.maxCalls - used < 2}
            onChange={event => change({ automatic: event.currentTarget.checked })} />
          {t('Nach Übernahmen automatisch erneut prüfen, solange Branchloom geöffnet ist')}
        </label>}
        {view.canRepair && <label>
          <input type="checkbox" checked={config.repair} disabled={disabled} onChange={event => change({ repair: event.currentTarget.checked })} />
          {t('Bei einem bestätigten Fehler eine Karte zur Nacharbeit anlegen, ohne einen Agenten zu starten')}
        </label>}
        {team && view.canRepair && <p>{t(teamNotice)}</p>}
      </>}
    </section>
  </>;
}
interface Props {
  projectId: string; language: LanguagePreference; remote?: Required<TeamAgentScope>;
  onOpenCard: (id: string) => void;
}

export function ProjectCheckPanel({ projectId, remote, language, onOpenCard }: Props) {
  const t = projectCheckText.speak(language);
  const scope: ProjectCheckScope = remote
    ? { workspaceId: remote.workspaceId, expectedMemberId: remote.expectedMemberId, projectId } : { projectId };
  const [view, setView] = useState<View>();
  const [draft, setDraft] = useState<Config>();
  const [dirty, setDirty] = useState(false);
  /** What somebody wrote before an action failed. It stays out of sight until a new read confirms the same check. */
  const [aside, putAside] = useState<{ revision: string; draft: Config }>();
  const [editing, edit] = useState(false);
  const [searched, setSearched] = useState(false);
  const [pending, setPending] = useState<Action>();
  /** Silence refused nothing, so the window keeps asking. A refusal ends that. */
  const [failed, setFailed] = useState<'silent' | 'refused'>();
  const sequence = useRef(0);
  const locked = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const previous = useRef<ProjectCheckPhase | undefined>(undefined);
  const running = !!view && watching(view.phase);
  const asking = running || failed === 'silent';
  const team = !!remote;

  async function request(action: Action, config?: Config) {
    if (locked.current || (action !== 'view' && !view?.revision)) return;
    if (action !== 'view') { locked.current = true; setPending(action); }
    const token = ++sequence.current;
    try {
      const current = await window.studio.projectCheck({ scope, action,
        ...(action !== 'view' && { revision: view!.revision }), ...(config && { config }) });
      if (token !== sequence.current) return;
      if (!current?.revision) throw Error();
      if (remote && current.targets.some(target => target.kind === 'site')) throw Error();
      setView(current);
      setFailed(undefined);
      if (action === 'targets') {
        setSearched(true);
        // Discovery is not approval. Keep the entered goal and do not switch windows.
        if (current.revision === view?.revision) {
          setDraft(old => old && { ...old, automatic: false, repair: false });
          return;
        }
      }
      const unsent = aside?.revision === current.revision ? aside.draft : undefined;
      putAside(undefined);
      setDraft(unsent ?? editable(current));
      setDirty(!!unsent);
      edit(!!unsent || !watching(current.phase) && (current.phase === 'idle' || current.phase === 'ready' || !current.history.length));
      if (action !== 'view') setSearched(false);
      return current.phase;
    } catch (error) {
      if (token !== sequence.current) return;
      const reason = failureText(error);
      // A stale or refused response may have lost access. Require a new read, not a second write.
      setFailed(isTransportOutage(reason) || reason === slowGit ? 'silent' : 'refused');
      if (view && draft && dirty) putAside({ revision: view.revision, draft });
      setView(undefined);
      setDraft(undefined);
      setDirty(false);
    } finally {
      if (token === sequence.current && action !== 'view') { locked.current = false; setPending(undefined); }
    }
  }

  useEffect(() => {
    void request('view');
    return () => { sequence.current++; };
  }, []);
  useEffect(() => {
    if (!asking || pending) return;
    let live = true;
    let timer: number;
    // Team reads verify current access and fetch the shared board. Keep at most one poll in flight.
    const delay = (phase?: ProjectCheckPhase) => team || !phase ? (phase === 'waiting' ? 15_000 : 5_000)
      : (phase === 'waiting' ? 5_000 : 1_500);
    const poll = async () => {
      const phase = document.hidden ? view?.phase : await request('view');
      if (live && (!phase || watching(phase))) timer = window.setTimeout(poll, delay(phase));
    };
    timer = window.setTimeout(poll, delay(view?.phase));
    return () => { live = false; window.clearTimeout(timer); };
  }, [asking, pending, view?.phase, team]);
  useLayoutEffect(() => {
    if (previous.current !== view?.phase && scroll.current) scroll.current.scrollTop = 0;
    previous.current = view?.phase;
  }, [view?.phase]);

  const discard = dirty || aside ? t('Ungespeicherte Änderungen verwerfen?') : undefined;
  if (!view || !draft) return <div className="project-check-body" data-feedback-discard={discard}>{failed ? <>
    <p role={failed === 'silent' ? 'status' : 'alert'}>{t(failed === 'silent' ? 'Gerade kommt keine Antwort. Branchloom fragt weiter nach.'
      : 'Die Projektprüfung ist gerade nicht verfügbar. Prüfe deinen Projektzugriff und versuche es erneut.')}
      {aside && ' ' + t('Dein Text ist noch da.')}</p>
    <div><button type="button" className="secondary-button" onClick={() => void request('view')}>{t('Aktualisieren')}</button></div>
  </> : <p role="status">{t('Projektprüfung wird geladen …')}</p>}</div>;

  const { phase, history, config } = view;
  const disabled = !!pending;
  const match = (data: Config) => !!data.goal.trim() && view.profiles.some(x => x.id === data.agentId)
    && view.targets.some(x => targetKey(x) === targetKey(data.target));
  const allow = !disabled && !running && match(draft);
  const canPlan = allow && draft.maxCalls >= 2;
  const hasSteps = draft.steps.length > 0;
  const used = phase === 'ready' && config?.goal === draft.goal.trim() && config.agentId === draft.agentId ? view.calls : 0;
  const needsEvidence = team && draft.target.kind === 'project' && !draft.steps.some(step => step.manual);
  const canRun = allow && !needsEvidence && validSteps(draft.steps, draft.target.kind) && used < draft.maxCalls;
  const roundsSpent = !!config && history.length >= config.maxRounds;
  const callsSpent = !!config && view.calls >= config.maxCalls;
  const spent = roundsSpent || callsSpent;
  const tested = !!history.length && !busy(phase);
  const retry = !!config && tested && match(config) && !spent && !needsEvidence && !config.steps.some(step => step.manual);
  function repeat() {
    if (!retry || !config || disabled) return;
    if (config.target.kind === 'studio' && !window.confirm(t(confirmCopy, config.target.name))) return;
    void request('retry');
  }
  const canStop = running;
  function plan() {
    if (!draft || !canPlan || (tested ? !window.confirm(t('Damit beginnt ein neuer Prüfauftrag. Den bisherigen Verlauf ersetzen?'))
      : hasSteps && !window.confirm(t('Die bisherigen Schritte durch einen neuen Vorschlag ersetzen?')))) return;
    void request('plan', { ...draft, language, automatic: false, repair: false, steps: [] });
  }
  function submit() {
    if (!draft || !canRun) return;
    const manual = draft.steps.some(step => step.manual);
    const prompt = [
      tested && t('Damit beginnt ein neuer Prüfauftrag. Den bisherigen Verlauf ersetzen?'),
      tested && draft.target.kind === 'studio' && t('Gespeicherten Stand in „{0}“ prüfen?', draft.target.name),
      manual && t('Eigene Beobachtungen an „{0}“ senden und die Prüfung starten?', view?.profiles.find(p => p.id === draft.agentId)?.name ?? ''),
    ].filter(Boolean).join('\n');
    if (prompt && !window.confirm(prompt)) return;
    void request('run', { ...draft, language, maxRounds: manual ? 1 : draft.maxRounds,
      automatic: !manual && draft.target.kind === 'project' && draft.automatic,
      repair: !manual && draft.repair && !!view?.canRepair });
  }
  function repairCard() {
    if (history[0]?.superseded) return;
    if (remote && !window.confirm(t('Prüfbericht und Schritte zum Nachstellen als Karte mit dem Team teilen?'))) return;
    void request('repair');
  }
  function change(fields: Partial<Config>) {
    setDraft(old => old && { ...old, ...fields });
    setDirty(true);
  }
  function configure(enabled: boolean) {
    if (dirty && !window.confirm(t('Ungespeicherte Änderungen verwerfen?'))) return;
    setDraft(editable(view!));
    setDirty(false);
    setSearched(false);
    edit(enabled);
    if (scroll.current) scroll.current.scrollTop = 0;
  }

  return <>
    <div ref={scroll} className="project-check-body" data-feedback-discard={discard}>
      {view.message && view.message !== 'Wartet auf eine neue Übernahme ins Projekt.' && <p role={phase === 'error' || phase === 'stopped' && config?.target.kind === 'studio'
        ? 'alert' : 'status'}>{checkMessage(t, view.message)}</p>}
      {editing && <Setup team={!!remote} t={t} view={view} config={draft} change={change}
        plan={plan} canPlan={canPlan} used={used} disabled={disabled} searched={searched} search={() => void request('targets')} />}
      {!editing && config && <section className="project-check-section">
        <div className="project-check-actions">
          <h3>{t(tested && phase !== 'waiting' && history[0]?.superseded ? 'Früherer Projektstand' : phases[phase])}</h3>
          <div className="project-check-actions project-check-meta">
            <span>{t('Prüfrunden')} {history.length} / {config.maxRounds}</span>
            <span>{t('Modellaufrufe')} {view.calls} / {config.maxCalls}</span>
          </div>
        </div>
        <p><bdi>{config.goal}</bdi></p>
        <div className="project-check-meta"><bdi>{view.profiles.find(profile => profile.id === config.agentId)?.name}</bdi>
          {' · '}<bdi>{targetName(config.target, t)}</bdi></div>
        {config.steps.length > 0 && <details>
          <summary>{t('Prüfschritte')} ({config.steps.length})</summary>
          <ol>{config.steps.map((step, index) => <li key={index}>{index + 1}. <bdi>{stepName(step, config.target, t)}</bdi></li>)}</ol>
        </details>}
        {running && config.target.kind === 'project' && config.automatic && <p>{t('Nach Übernahmen automatisch erneut prüfen, solange Branchloom geöffnet ist')}</p>}
        {tested && config.target.kind === 'studio' && <p>{t(studioRefresh)}</p>}
        {(running || retry) && config.repair && <p>{t('Bei einem bestätigten Fehler eine Karte zur Nacharbeit anlegen, ohne einen Agenten zu starten')}</p>}
        {team && config.repair && <p>{t(teamNotice)}</p>}
        {tested && !match(config) && <p role="status">{t('Ziel oder Profil nicht mehr verfügbar. Wähle eine neue Kombination.')}</p>}
        {tested && (config.steps.some(step => step.manual)
          ? <p>{t('Die Angabe gilt für diese Prüfung. Für eine neue Runde bestätige deine Beobachtungen erneut.')}</p>
          : spent && <p>{t(roundsSpent && callsSpent ? 'Prüfrunden und Modellaufrufe sind ausgeschöpft.'
            : roundsSpent ? 'Für diesen Auftrag ist keine weitere Prüfrunde freigegeben.'
            : 'Alle freigegebenen Modellaufrufe sind verbraucht.')}</p>)}
      </section>}
      {!editing && <History team={!!remote} t={t} reports={history} openCard={onOpenCard} disabled={disabled}
        repair={view.canRepair && tested && !!history[0]?.steps?.length ? repairCard : undefined} />}
    </div>
    <footer onClickCapture={event => { if (event.detail > 1) event.stopPropagation(); }}
      onKeyDown={event => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}>
      <p role="status">{disabled ? t('Bitte warten …') : running ? t('Schließen beendet die Prüfung nicht.')
        : editing && needsEvidence && hasSteps ? t('Wähle bei einem Schritt unter „Eigener Test“ ein Ergebnis und beschreibe deine Beobachtung.')
        : editing ? (phase === 'ready' ? t(phases.ready) : undefined)
        : retry ? t('Schritte und Budget bleiben gleich.') : null}</p>
      {canStop && <button className="secondary-button" type="button" disabled={disabled}
        onClick={() => void request('stop')}>{t('Prüfung stoppen')}</button>}
      {editing ? <>
        {tested && <button className="text-button" type="button" disabled={disabled}
          onClick={() => configure(false)}>{t('Neue Prüfung abbrechen')}</button>}
        {hasSteps
          ? <button className="primary-button" type="button" disabled={!canRun}
            onClick={submit}>{t('Prüfung starten')}</button>
          : <button className="primary-button" type="button" disabled={!canPlan} onClick={plan}>{t('Abläufe vorschlagen')}</button>}
      </> : <>
        {!running && <button className="secondary-button" type="button" disabled={disabled}
          onClick={() => configure(true)}>{t('Neue Prüfung einrichten')}</button>}
        {retry && <button className="primary-button" type="button" disabled={disabled}
          onClick={repeat}>{t('Ablauf erneut prüfen')}</button>}
      </>}
    </footer>
  </>;
}

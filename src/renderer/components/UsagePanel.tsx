import { ArrowUpRight } from 'lucide-react';
import { AgentIdentity } from './AgentIdentity';
import { useEffect, useMemo, useState } from 'react';
import type { ProjectSnapshot } from '../../shared/types';
import type { UsageSession, UsageSessionPage } from '../../shared/usage';
import { includeTokens, tokenDetails } from '../token-usage';
import { formatUsageDuration, projectUsage, recentUsageSessions, usageOrigin, usageOutcome, usageRunDurationMs, usageStart, type AgentUsage, type CardUsage, type ProjectUsage, type UsagePeriod } from '../usage-data';
import '../usage.css';

interface Props { snapshot: ProjectSnapshot; now: number; initialPeriod?: UsagePeriod; onShowAgent: (id: string, period: UsagePeriod) => void; onOpenWorkflow: (id: string) => void; onOpenCard: (id: string) => void }

function cardDetails(card: CardUsage): string {
  const duration = card.unknownDurationCount === card.runs ? 'Laufzeit nicht belegt' : formatUsageDuration(card.durationMs);
  const missing = card.unknownDurationCount && card.unknownDurationCount < card.runs
    ? ` · ${card.unknownDurationCount} ohne Zeitbeleg` : '';
  return `${card.runs} ${card.runs === 1 ? 'Lauf' : 'Läufe'} · ${card.agents} ${card.agents === 1 ? 'Agent' : 'Agenten'} · ${duration}${missing}${card.failed ? ` · ${card.failed} fehlgeschlagen` : ''}${card.active ? ` · ${card.active} aktiv` : ''}`;
}

function runCount(count: number) { return `${count} ${count === 1 ? 'Lauf' : 'Läufe'}`; }

const originLabel = { direct: 'Direkt', workflow: 'Workflow', queue: 'Warteschlange', unknown: 'Startweg ungeklärt' } as const;
const outcomeLabel = { running: 'Läuft', failed: 'Fehlgeschlagen', stopped: 'Gestoppt', completed: 'Erfolgreich beendet', unknown: 'Ergebnis ungeklärt' } as const;

function agentDuration(agent: AgentUsage): string {
  if (agent.unknownDurationCount === agent.runs) return 'Laufzeit nicht belegt';
  return `${formatUsageDuration(agent.durationMs)} bekannte Laufzeit${agent.unknownDurationCount ? ` · ${agent.unknownDurationCount} ohne Zeitbeleg` : ''}`;
}

function agentOutcomes(agent: AgentUsage): string {
  return `${agent.completed} erfolgreich · ${agent.failed} fehlgeschlagen · ${agent.stopped} gestoppt · ${agent.unknownOutcome} ungeklärt · ${agent.active} aktiv`;
}

export function UsageAgentList({ agents, onShowAgent }: { agents: AgentUsage[]; onShowAgent: (id: string) => void }) {
  return <div className="usage-agent-list">{agents.map((agent) => <button type="button" className="usage-agent" key={agent.id}
    onClick={() => onShowAgent(agent.id)} title="In Aktivität anzeigen">
    <span className="sr-only">In Aktivität anzeigen </span>
    <AgentIdentity className="usage-agent-name" agentId={agent.id} name={agent.name} />
    <span className="usage-agent-count">{runCount(agent.runs)} <ArrowUpRight size={14} aria-hidden="true" /></span>
    <span className="usage-agent-outcome-meter" aria-hidden="true">
      {(['completed', 'failed', 'stopped', 'unknownOutcome', 'active'] as const).map((outcome) =>
        agent[outcome] ? <span key={outcome} className={`is-${outcome}`} style={{ width: `${agent[outcome] / agent.runs * 100}%` }} /> : null)}
    </span>
    <small className="usage-agent-outcomes">{agentOutcomes(agent)}</small>
    <small>{agentDuration(agent)}</small>
  </button>)}</div>;
}

export function UsageRecentRuns({ sessions, agents, availableCardIds, now, onOpenCard }: {
  sessions: UsageSession[];
  agents: ProjectSnapshot['agents'];
  availableCardIds: ReadonlySet<string>;
  now: number;
  onOpenCard: (id: string) => void;
}) {
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  return <section className="usage-recent" aria-label="Letzte Agentenläufe">
    <div className="usage-section-head"><h3>Letzte Läufe</h3><span>gespeicherte Sitzungen</span></div>
    {sessions.length ? <div className="usage-recent-list">{sessions.map((session) => {
      const outcome = usageOutcome(session);
      const agent = agentsById.get(session.agentId);
      const duration = usageRunDurationMs(session, now);
      const details = tokenDetails(includeTokens(undefined, session.tokens), 1);
      const memory = session.memory ? `Memory · ${session.memory.sources} ${session.memory.sources === 1 ? 'Quelle' : 'Quellen'} · ${session.memory.excerptCharacters.toLocaleString('de-DE')} Zeichen im Auszug` : '';
      const content = <>
        <time dateTime={session.startedAt}>{new Date(session.startedAt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>
        <span className="usage-recent-work"><strong>{session.cardTitle}</strong><small>{agent ? <AgentIdentity agent={agent} /> : 'Entfernter Agent'} · {originLabel[usageOrigin(session)]}</small>
          <span className="usage-run-tokens">{details}</span>{memory && <small>{memory}</small>}</span>
        <span className={`usage-recent-state is-${outcome}`}>{outcomeLabel[outcome]}</span>
        <span className="usage-recent-duration">{duration === null ? 'Zeit unbekannt' : formatUsageDuration(duration)}</span>
      </>;
      return availableCardIds.has(session.cardId)
        ? <button type="button" className="usage-recent-row" key={session.id} onClick={() => onOpenCard(session.cardId)} aria-label={`${session.cardTitle}, ${outcomeLabel[outcome]}, ${details} ${memory}, Karte öffnen`}>{content}</button>
        : <div className="usage-recent-row is-missing" key={session.id} title="Karte nicht mehr verfügbar">{content}</div>;
    })}</div> : <p className="usage-empty">Keine gespeicherten Läufe in diesem Zeitraum.</p>}
  </section>;
}

export function UsageSourceBreakdown({ usage, availableWorkflowIds, onOpenWorkflow }: {
  usage: ProjectUsage; availableWorkflowIds: ReadonlySet<string>; onOpenWorkflow: (id: string) => void;
}) {
  return <>
    <div className="usage-origin"><div className="usage-section-head"><h3>Startwege</h3><span>gespeicherte Zuordnung</span></div>
      <dl>{([
        ['queue', 'Projektwarteschlange'], ['workflow', 'Workflow'], ['direct', 'Ohne Workflow'], ['unknown', 'Historisch ungeklärt'],
      ] as const).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{usage.origins[key]}</dd></div>)}</dl>
    </div>
    <div className="usage-workflows"><div className="usage-section-head"><h3>Workflows</h3><span>{usage.workflows.length} mit belegtem Lauf</span></div>
      {usage.workflows.length ? <div className="usage-workflow-list">{usage.workflows.slice(0, 6).map((workflow) =>
        availableWorkflowIds.has(workflow.id) ? <button type="button" key={workflow.id} onClick={() => onOpenWorkflow(workflow.id)}>
          <span><strong>{workflow.name}</strong><small>{workflow.origin === 'queue' ? 'Projektwarteschlange' : 'Workflow'} · {formatUsageDuration(workflow.durationMs)}{workflow.failed ? ` · ${workflow.failed} fehlgeschlagen` : ''}</small></span>
          <span>{runCount(workflow.runs)}</span>
        </button> : <div className="usage-workflow-missing" key={workflow.id}>
          <span><strong>{workflow.name}</strong><small>Workflow entfernt · {formatUsageDuration(workflow.durationMs)}</small></span>
          <span>{runCount(workflow.runs)}</span>
        </div>)}</div> : <p className="usage-empty">Noch kein verknüpfter Workflow-Lauf in diesem Zeitraum.</p>}
      {usage.workflows.length > 6 ? <p className="usage-more">{usage.workflows.length - 6} weitere Workflows im Zeitraum.</p> : null}
    </div>
  </>;
}

export function UsageTelemetry({ usage }: { usage: ProjectUsage }) {
  const tokens = usage.tokens;
  if (!tokens) return <p className="usage-telemetry"><strong>Token und Kosten</strong>
    <span>Kein verifizierter Wert verfügbar. Terminaltext und Kontextlänge zählen nicht als Verbrauchsbeleg.</span></p>;
  const missing = usage.runs - tokens.measuredRuns;
  return <section className="usage-telemetry usage-token-summary" aria-label="Gemeldeter Tokenverbrauch">
    <strong>{tokenDetails(tokens, usage.runs)}</strong>
    <span>Codex CLI meldet den Verbrauch beim Abschluss eines Einzellaufs. Die Eingabe enthält den Cache-Anteil.
      {missing > 0 && ` Für ${missing} ${missing === 1 ? 'Lauf fehlt' : 'Läufe fehlt'} ein Verbrauchsbeleg.`} Kosten sind unbekannt.</span>
  </section>;
}

export function UsagePanel({ snapshot, now, initialPeriod = 7, onShowAgent, onOpenWorkflow, onOpenCard }: Props) {
  const [period, setPeriod] = useState<UsagePeriod>(initialPeriod);
  const [visibleCards, setVisibleCards] = useState(8);
  const [loaded, setLoaded] = useState<{ scope: string; page: UsageSessionPage } | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const currentDay = new Date(now).toDateString();
  const scope = JSON.stringify([snapshot.project.id, period, currentDay]);
  const page = loaded?.scope === scope ? loaded.page : null;
  const sessionRevision = snapshot.sessions.map((item) => `${item.id}:${item.state}:${item.endedAt ?? ''}`).join('|');
  useEffect(() => {
    let active = true;
    setLoaded(null);
    setError(false);
    void window.studio.usageSessions({ projectId: snapshot.project.id, since: usageStart(Date.now(), period).toISOString() })
      .then((result) => { if (active) setLoaded({ scope, page: result }); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [snapshot.project.id, period, scope, sessionRevision, retry]);
  const usage = useMemo(() => page ? projectUsage(page, snapshot.agents, now, period) : null, [page, snapshot.agents, now, period]);
  const recent = useMemo(() => page ? recentUsageSessions(page, now, period) : [], [page, now, period]);
  const availableCardIds = useMemo(() => new Set(snapshot.cards.map((card) => card.id)), [snapshot.cards]);
  const maxRuns = Math.max(1, ...(usage?.days.map((day) => day.runs) ?? []));
  return <section className="usage-panel" aria-label="Projektnutzung">
    <div className="usage-toolbar"><p>Gespeicherte lokale Agentenläufe dieses Projekts</p><div className="usage-period" role="group" aria-label="Zeitraum">
      <button type="button" aria-pressed={period === 7} onClick={() => { setPeriod(7); setVisibleCards(8); }}>7 Tage</button>
      <button type="button" aria-pressed={period === 30} onClick={() => { setPeriod(30); setVisibleCards(8); }}>30 Tage</button>
    </div></div>
    {error ? <div className="usage-load-state" role="alert">Nutzungsdaten konnten nicht geladen werden. <button type="button" className="secondary-button small" onClick={() => setRetry((value) => value + 1)}>Erneut laden</button></div>
      : !usage ? <p className="usage-load-state" role="status">Nutzungsdaten werden geladen…</p> : <>
    {usage.truncated ? <p className="usage-limit" role="status">Mehr als 10.000 Läufe im Zeitraum: Die folgenden Zahlen zeigen nur die neuesten 10.000.</p> : null}
    <div className="usage-numbers" aria-label="Nutzungszahlen">
      <div className="usage-primary"><strong>{usage.runs}</strong><span>Agentenläufe gestartet{usage.truncated ? ' (Teilmenge)' : ''}</span></div>
      <div><strong>{usage.agents.length}</strong><span>Agenten genutzt</span></div>
      <div><strong>{usage.active}</strong><span>aktive Läufe</span></div>
      <div><strong>{usage.failed}</strong><span>fehlgeschlagene Läufe</span></div>
      <div><strong>{usage.runs > 0 && usage.unknownDurationCount === usage.runs ? '–' : formatUsageDuration(usage.knownDurationMs)}</strong><span>summierte Laufzeit{usage.unknownDurationCount ? ` · ${usage.unknownDurationCount} ohne Zeitbeleg` : ''}</span></div>
    </div>
    <UsageTelemetry usage={usage} />
    <div className="usage-outcomes" aria-label="Weitere Laufergebnisse"><strong>Weitere Ergebnisse</strong><span>{usage.completed} erfolgreich beendet</span><span>{usage.stopped} gestoppt</span><span>{usage.unknownOutcome} ungeklärt</span><small>Ein Lauf gilt nur mit Exit-Code 0 als erfolgreich beendet.</small></div>
    <div className="usage-analysis">
      <section className="usage-history" aria-label="Läufe nach Tag"><div className="usage-section-head"><h3>Verlauf</h3><span>Starts pro Tag</span></div>
        <div className="usage-bars" role="img" aria-label={[runCount(usage.runs), ...usage.days.filter(day => day.runs).map(day => `${day.label} ${runCount(day.runs)}`)].join(', ')}>
          {usage.days.map((day, index) => <div className="usage-day" key={day.key} title={`${day.label}: ${runCount(day.runs)}`}>
            <span className="usage-bar-track"><span style={{ height: `${day.runs ? Math.max(8, day.runs / maxRuns * 100) : 0}%` }} /></span>
            {period === 7 || index % 6 === 0 || index === period - 1 ? <small>{day.label}</small> : <small aria-hidden="true">·</small>}
          </div>)}
        </div>
      </section>
      <section className="usage-agents" aria-label="Nutzung nach Agent"><div className="usage-section-head"><h3>Agenten</h3><span>{usage.agents.length} im Zeitraum</span></div>
        {usage.agents.length ? <UsageAgentList agents={usage.agents} onShowAgent={(id) => onShowAgent(id, period)} /> : <p className="usage-empty">In diesem Zeitraum wurde kein Agentenlauf gestartet.</p>}
        <UsageSourceBreakdown usage={usage} availableWorkflowIds={new Set(snapshot.workflows.map((workflow) => workflow.id))} onOpenWorkflow={onOpenWorkflow} />
      </section>
    </div>
    <UsageRecentRuns sessions={recent} agents={snapshot.agents} availableCardIds={availableCardIds} now={now} onOpenCard={onOpenCard} />
    <section className="usage-cards" aria-label="Nutzung nach Aufgabe">
      <div className="usage-section-head"><h3>Aufgaben</h3><span>{usage.cards.length} mit gespeichertem Lauf</span></div>
      {usage.cards.length ? <div className="usage-card-list">{usage.cards.slice(0, visibleCards).map((card) => {
        const details = cardDetails(card);
        const tokens = tokenDetails(card.tokens, card.runs);
        const content = <><span className="usage-card-title">{card.title}</span><span className="usage-card-details">{details}</span>
          <span className="usage-run-tokens">{tokens}</span></>;
        return availableCardIds.has(card.id)
          ? <button type="button" key={card.id} className="usage-card-row" onClick={() => onOpenCard(card.id)} aria-label={`${card.title}, ${details}, ${tokens}, Aufgabe öffnen`}>{content}</button>
          : <div key={card.id} className="usage-card-row is-missing">{content}<span>Aufgabe nicht mehr verfügbar</span></div>;
      })}</div> : <p className="usage-empty">In diesem Zeitraum gibt es keine gespeicherten Aufgabenläufe.</p>}
      {usage.cards.length > visibleCards ? <button type="button" className="usage-card-toggle" onClick={() => setVisibleCards((value) => value + 40)}>
        Weitere {Math.min(40, usage.cards.length - visibleCards)} Aufgaben anzeigen
      </button> : null}
    </section>
    <p className="usage-provenance">Quelle: lokale Sitzungseinträge und gespeicherte Startzuordnung. Laufzeiten sind summiert; parallele Läufe überschneiden sich. Vor dieser Zuordnung gespeicherte Sitzungen ohne eindeutigen Workflow-Beleg erscheinen als „Historisch ungeklärt“.</p>
    </>}
  </section>;
}

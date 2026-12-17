import { useUiLanguage } from '../ui-language';
import { languageLocale, type LanguagePreference } from '../language';
import { activityFormats, activityText, countLabel, displayDuration, displayTokens } from './activity-language';
import { ArrowUpRight } from 'lucide-react';
import { AgentIdentity } from './AgentIdentity';
import { useEffect, useMemo, useState } from 'react';
import type { ProjectSnapshot } from '../../shared/types';
import type { UsageSession, UsageSessionPage } from '../../shared/usage';
import { includeTokens } from '../token-usage';
import { formatUsageDuration, projectUsage, recentUsageSessions, usageOrigin, usageOutcome, usageRunDurationMs, usageStart, type AgentUsage, type CardUsage, type ProjectUsage, type UsagePeriod } from '../usage-data';
import '../usage.css';

interface Props { snapshot: ProjectSnapshot; now: number; initialPeriod?: UsagePeriod; onShowAgent: (id: string, period: UsagePeriod) => void; onOpenWorkflow: (id: string) => void; onOpenCard: (id: string) => void }

function cardDetails(card: CardUsage, language: LanguagePreference): string {
  const t = activityText[language];
  const duration = card.unknownDurationCount === card.runs ? t.noDuration : displayDuration(formatUsageDuration(card.durationMs), language);
  const missing = card.unknownDurationCount && card.unknownDurationCount < card.runs
    ? ` · ${card.unknownDurationCount} ${t.missingTime}` : '';
  return `${card.runs} ${countLabel(language, card.runs, 'run')} · ${card.agents} ${countLabel(language, card.agents, 'agent')} · ${duration}${missing}${card.failed ? ` · ${card.failed} ${t.errorCount}` : ''}${card.active ? ` · ${card.active} ${t.active}` : ''}`;
}

function runCount(count: number, language: LanguagePreference) {
  return `${count} ${countLabel(language, count, 'run')}`;
}

function agentDuration(agent: AgentUsage, language: LanguagePreference): string {
  const t = activityText[language];
  if (agent.unknownDurationCount === agent.runs) return t.noDuration;
  return `${displayDuration(formatUsageDuration(agent.durationMs), language)} ${t.knownDuration}${agent.unknownDurationCount ? ` · ${agent.unknownDurationCount} ${t.missingTime}` : ''}`;
}

function agentOutcomes(agent: AgentUsage, language: LanguagePreference): string {
  const t = activityText[language];
  return `${agent.completed} ${t.successCount} · ${agent.failed} ${t.errorCount} · ${agent.stopped} ${t.halted} · ${agent.unknownOutcome} ${t.unknown} · ${agent.active} ${t.active}`;
}

export function UsageAgentList({ agents, onShowAgent }: { agents: AgentUsage[]; onShowAgent: (id: string) => void }) {
  const language = useUiLanguage();
  const t = activityText[language];
  return <div className="usage-agent-list">{agents.map((agent) => <button type="button" className="usage-agent" key={agent.id}
    onClick={() => onShowAgent(agent.id)} title={t.showInActivity}>
    <span className="sr-only">{t.showInActivity} </span>
    <AgentIdentity className="usage-agent-name" agentId={agent.id} name={agent.name} />
    <span className="usage-agent-count">{runCount(agent.runs, language)} <ArrowUpRight size={14} aria-hidden="true" /></span>
    <span className="usage-agent-outcome-meter" aria-hidden="true">
      {(['completed', 'failed', 'stopped', 'unknownOutcome', 'active'] as const).map((outcome) =>
        agent[outcome] ? <span key={outcome} className={`is-${outcome}`} style={{ width: `${agent[outcome] / agent.runs * 100}%` }} /> : null)}
    </span>
    <small className="usage-agent-outcomes">{agentOutcomes(agent, language)}</small>
    <small>{agentDuration(agent, language)}</small>
  </button>)}</div>;
}

export function UsageRecentRuns({ sessions, agents, availableCardIds, now, onOpenCard }: {
  sessions: UsageSession[];
  agents: ProjectSnapshot['agents'];
  availableCardIds: ReadonlySet<string>;
  now: number;
  onOpenCard: (id: string) => void;
}) {
  const language = useUiLanguage();
  const t = activityText[language];
  const originLabel = { direct: t.direct, workflow: t.workflow, queue: t.queue, unknown: t.unknownOrigin } as const;
  const outcomeLabel = { running: t.running, failed: t.failed, stopped: t.stopped, completed: t.successful, unknown: t.unknownOutcome } as const;
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  return <section className="usage-recent" aria-label={t.recentAgents}>
    <div className="usage-section-head"><h3>{t.recent}</h3><span>{t.sessions}</span></div>
    {sessions.length ? <div className="usage-recent-list">{sessions.map((session) => {
      const outcome = usageOutcome(session);
      const agent = agentsById.get(session.agentId);
      const duration = usageRunDurationMs(session, now);
      const details = displayTokens(includeTokens(undefined, session.tokens), 1, language);
      const memory = session.memory ? `${t.memory} · ${session.memory.sources} ${countLabel(language, session.memory.sources, 'source')} · ${session.memory.excerptCharacters.toLocaleString(languageLocale(language))} ${t.excerpt}` : '';
      const content = <>
        <time dateTime={session.startedAt}>{new Date(session.startedAt).toLocaleString(languageLocale(language), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>
        <span className="usage-recent-work"><strong>{session.cardTitle}</strong><small>{agent ? <AgentIdentity agent={agent} /> : t.removedAgent} · {originLabel[usageOrigin(session)]}</small>
          <span className="usage-run-tokens">{details}</span>{memory && <small>{memory}</small>}</span>
        <span className={`usage-recent-state is-${outcome}`}>{outcomeLabel[outcome]}</span>
        <span className="usage-recent-duration">{duration === null ? t.unknownTime : displayDuration(formatUsageDuration(duration), language)}</span>
      </>;
      return availableCardIds.has(session.cardId)
        ? <button type="button" className="usage-recent-row" key={session.id} onClick={() => onOpenCard(session.cardId)} aria-label={`${session.cardTitle}, ${outcomeLabel[outcome]}, ${details} ${memory}, ${t.openCard}`}>{content}</button>
        : <div className="usage-recent-row is-missing" key={session.id} title={t.noCard}>{content}</div>;
    })}</div> : <p className="usage-empty">{t.noRuns}</p>}
  </section>;
}

export function UsageSourceBreakdown({ usage, availableWorkflowIds, onOpenWorkflow }: {
  usage: ProjectUsage; availableWorkflowIds: ReadonlySet<string>; onOpenWorkflow: (id: string) => void;
}) {
  const language = useUiLanguage();
  const t = activityText[language];
  return <>
    <div className="usage-origin"><div className="usage-section-head"><h3>{t.origins}</h3><span>{t.recorded}</span></div>
      <dl>{([
        ['queue', t.projectQueue], ['workflow', t.workflow], ['direct', t.withoutWorkflow], ['unknown', t.historical],
      ] as const).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{usage.origins[key]}</dd></div>)}</dl>
    </div>
    <div className="usage-workflows"><div className="usage-section-head"><h3>{t.workflows}</h3><span>{usage.workflows.length} {t.withRuns}</span></div>
      {usage.workflows.length ? <div className="usage-workflow-list">{usage.workflows.slice(0, 6).map((workflow) =>
        availableWorkflowIds.has(workflow.id) ? <button type="button" key={workflow.id} onClick={() => onOpenWorkflow(workflow.id)}>
          <span><strong>{workflow.name}</strong><small>{workflow.origin === 'queue' ? t.projectQueue : t.workflow} · {displayDuration(formatUsageDuration(workflow.durationMs), language)}{workflow.failed ? ` · ${workflow.failed} ${t.errorCount}` : ''}</small></span>
          <span>{runCount(workflow.runs, language)}</span>
        </button> : <div className="usage-workflow-missing" key={workflow.id}>
          <span><strong>{workflow.name}</strong><small>{t.removedWorkflow} {displayDuration(formatUsageDuration(workflow.durationMs), language)}</small></span>
          <span>{runCount(workflow.runs, language)}</span>
        </div>)}</div> : <p className="usage-empty">{t.noWorkflow}</p>}
      {usage.workflows.length > 6 ? <p className="usage-more">{usage.workflows.length - 6} {t.moreWorkflows}</p> : null}
    </div>
  </>;
}

export function UsageTelemetry({ usage }: { usage: ProjectUsage }) {
  const language = useUiLanguage();
  const t = activityText[language];
  const tokens = usage.tokens;
  if (!tokens) return <p className="usage-telemetry"><strong>{t.costs}</strong>
    <span>{t.noMeasurement}</span></p>;
  const missing = usage.runs - tokens.measuredRuns;
  return <section className="usage-telemetry usage-token-summary" aria-label={t.reported}>
    <strong>{displayTokens(tokens, usage.runs, language)}</strong>
    <span>{t.tokenHint}
      {missing > 0 && (language === 'de' ? ` Für ${missing} ${missing === 1 ? 'Lauf fehlt' : 'Läufe fehlt'} ein Verbrauchsbeleg.` : ` ${t.missingTokens}: ${missing}.`)} {t.costUnknown}</span>
  </section>;
}

export function UsagePanel({ snapshot, now, initialPeriod = 7, onShowAgent, onOpenWorkflow, onOpenCard }: Props) {
  const language = useUiLanguage();
  const t = activityText[language];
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
  const days = usage?.days.map(day => ({
    ...day, label: activityFormats[language].shortDay.format(new Date(day.key + 'T12:00:00')),
  })) ?? [];
  const maxRuns = Math.max(1, ...(usage?.days.map((day) => day.runs) ?? []));
  return <section className="usage-panel" aria-label={t.usagePanel}>
    <div className="usage-toolbar"><p>{t.summary}</p><div className="usage-period" role="group" aria-label={t.period}>
      <button type="button" aria-pressed={period === 7} onClick={() => { setPeriod(7); setVisibleCards(8); }}>{t.week}</button>
      <button type="button" aria-pressed={period === 30} onClick={() => { setPeriod(30); setVisibleCards(8); }}>{t.month}</button>
    </div></div>
    {error ? <div className="usage-load-state" role="alert">{t.usageError} <button type="button" className="secondary-button small" onClick={() => setRetry((value) => value + 1)}>{t.retry}</button></div>
      : !usage ? <p className="usage-load-state" role="status">{t.loadingUsage}</p> : <>
    {usage.truncated ? <p className="usage-limit" role="status">{t.limit}</p> : null}
    <div className="usage-numbers" aria-label={t.numbers}>
      <div className="usage-primary"><strong>{usage.runs}</strong><span>{t.startedRuns}{usage.truncated ? ' ' + t.subset : ''}</span></div>
      <div><strong>{usage.agents.length}</strong><span>{t.usedAgents}</span></div>
      <div><strong>{usage.active}</strong><span>{t.activeRuns}</span></div>
      <div><strong>{usage.failed}</strong><span>{t.failedRuns}</span></div>
      <div><strong>{usage.runs > 0 && usage.unknownDurationCount === usage.runs ? '–' : displayDuration(formatUsageDuration(usage.knownDurationMs), language)}</strong><span>{t.totalTime}{usage.unknownDurationCount ? ` · ${usage.unknownDurationCount} ${t.missingTime}` : ''}</span></div>
    </div>
    <UsageTelemetry usage={usage} />
    <div className="usage-outcomes" aria-label={t.moreOutcomes}><strong>{t.outcomes}</strong><span>{usage.completed} {t.completed}</span><span>{usage.stopped} {t.halted}</span><span>{usage.unknownOutcome} {t.unknown}</span><small>{t.exitHint}</small></div>
    <div className="usage-analysis">
      <section className="usage-history" aria-label={t.byDay}><div className="usage-section-head"><h3>{t.history}</h3><span>{t.starts}</span></div>
        <div className="usage-bars" role="img" aria-label={[runCount(usage.runs, language), ...days.filter(day => day.runs).map(day => `${day.label} ${runCount(day.runs, language)}`)].join(', ')}>
          {days.map((day, index) => <div className="usage-day" key={day.key} title={`${day.label}: ${runCount(day.runs, language)}`}>
            <span className="usage-bar-track"><span style={{ height: `${day.runs ? Math.max(8, day.runs / maxRuns * 100) : 0}%` }} /></span>
            {period === 7 || index % 6 === 0 || index === period - 1 ? <small>{day.label}</small> : <small aria-hidden="true">·</small>}
          </div>)}
        </div>
      </section>
      <section className="usage-agents" aria-label={t.byAgent}><div className="usage-section-head"><h3>{t.agents}</h3><span>{usage.agents.length} {t.during}</span></div>
        {usage.agents.length ? <UsageAgentList agents={usage.agents.map(agent => snapshot.agents.some(profile => profile.id === agent.id)
          ? agent : { ...agent, name: t.removedAgent })} onShowAgent={(id) => onShowAgent(id, period)} /> : <p className="usage-empty">{t.noAgents}</p>}
        <UsageSourceBreakdown usage={usage} availableWorkflowIds={new Set(snapshot.workflows.map((workflow) => workflow.id))} onOpenWorkflow={onOpenWorkflow} />
      </section>
    </div>
    <UsageRecentRuns sessions={recent} agents={snapshot.agents} availableCardIds={availableCardIds} now={now} onOpenCard={onOpenCard} />
    <section className="usage-cards" aria-label={t.byTask}>
      <div className="usage-section-head"><h3>{t.tasks}</h3><span>{usage.cards.length} {t.withSession}</span></div>
      {usage.cards.length ? <div className="usage-card-list">{usage.cards.slice(0, visibleCards).map((card) => {
        const details = cardDetails(card, language);
        const tokens = displayTokens(card.tokens, card.runs, language);
        const content = <><span className="usage-card-title">{card.title}</span><span className="usage-card-details">{details}</span>
          <span className="usage-run-tokens">{tokens}</span></>;
        return availableCardIds.has(card.id)
          ? <button type="button" key={card.id} className="usage-card-row" onClick={() => onOpenCard(card.id)} aria-label={`${card.title}, ${details}, ${tokens}, ${t.openTask}`}>{content}</button>
          : <div key={card.id} className="usage-card-row is-missing">{content}<span>{t.noTask}</span></div>;
      })}</div> : <p className="usage-empty">{t.noTasks}</p>}
      {usage.cards.length > visibleCards ? <button type="button" className="usage-card-toggle" onClick={() => setVisibleCards((value) => value + 40)}>
        {t.show} {Math.min(40, usage.cards.length - visibleCards)} {t.moreTasks}
      </button> : null}
    </section>
    <p className="usage-provenance">{t.provenance}</p>
    </>}
  </section>;
}

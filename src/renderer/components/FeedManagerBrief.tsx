import { useLayoutEffect, useRef, useState } from 'react';
import type { TeamManagerBrief } from '../../main/team-manager-brief';
import type { TeamMemberRunEvent } from '../../main/team-workspace';
import { isAdviceProgram } from '../../shared/advice';
import type { AgentFeedItem } from '../agent-feed-types';
import type { LanguagePreference } from '../language';
import { projectActivityText } from '../team-project-language';
import { readConfirmedProject, type TeamReadScope } from './useTeamProjectRead';

interface Props {
  target: TeamReadScope;
  items: AgentFeedItem[];
  language: LanguagePreference;
  onCard: (id: string) => void;
}

const copy = {
  de: {
    ask: 'Managerbericht anfordern', busy: 'Manager fasst zusammen …', sources: 'Quellen',
    hint: 'Erstellt mit {name} einen Bericht aus bis zu 20 Teammeldungen der letzten 24 Stunden. Es können Modellkosten anfallen.',
    empty: 'Keine Laufmeldungen in den letzten 24 Stunden.',
    failed: 'Kein aktueller Bericht verfügbar. Prüfe den Teamzugang und versuche es erneut.',
  },
  en: {
    ask: 'Request manager brief', busy: 'Preparing brief…', sources: 'Sources',
    hint: 'Uses {name} to summarize up to 20 team events from the past 24 hours. Model charges may apply.',
    empty: 'No run events in the last 24 hours.',
    failed: 'No current brief available. Check team access and try again.',
  },
  fr: {
    ask: 'Demander un bilan', busy: 'Préparation du bilan…', sources: 'Sources',
    hint: 'Avec {name}, résume jusqu’à 20 événements de l’équipe des dernières 24 heures. Des frais peuvent s’appliquer.',
    empty: 'Aucun événement d’exécution au cours des dernières 24 heures.',
    failed: 'Bilan indisponible. Vérifiez votre accès à l’équipe et réessayez.',
  },
  'zh-CN': {
    ask: '请求经理简报', busy: '正在生成简报…', sources: '来源',
    hint: '使用 {name} 汇总过去 24 小时内最多 20 条团队事件。可能产生模型费用。',
    empty: '过去 24 小时内没有运行事件。', failed: '暂无最新简报。请检查团队访问权限后重试。',
  },
  ru: {
    ask: 'Запросить сводку менеджера', busy: 'Подготовка сводки…', sources: 'Источники',
    hint: 'С помощью {name} будет создана сводка по 20 последним событиям команды за сутки. За использование модели может взиматься плата.',
    empty: 'За последние сутки нет событий запуска.',
    failed: 'Свежая сводка недоступна. Проверьте доступ к команде и повторите попытку.',
  },
};

interface Selection { key: string; name: string }
interface View { selection: Selection; busy?: boolean; report?: TeamManagerBrief; failed?: boolean }

/** Resolve a local owner without opening a stopped host. Never forward a feed item to the manager. */
async function inspect(target: TeamReadScope, checkSources: boolean, current: () => boolean) {
  const { workspaceId, projectId } = target;
  let expectedMemberId = target.expectedMemberId;
  if (expectedMemberId === undefined) {
    const link = await window.studio.teamProjectLink(projectId);
    if (!current() || link?.workspaceId !== workspaceId) throw Error();
    expectedMemberId = (await window.studio.hostedTeamMemberActivity(projectId))?.ownerMemberId;
    if (!expectedMemberId || !current()) throw Error();
  }
  const { data } = await readConfirmedProject({ workspaceId, projectId, expectedMemberId }, async (scope, { member, project }) => {
    if (!current() || member.role !== 'owner' || project.archived) throw Error();
    const [manager, page] = await Promise.all([
      window.studio.teamManagerSettings(workspaceId, scope.expectedMemberId),
      checkSources ? window.studio.teamMemberRunEvents(scope) : undefined,
    ]);
    if (!current() || manager.workspaceId !== workspaceId || !manager.agentId || !manager.agentName ||
      !isAdviceProgram(manager.agentKind) || manager.agentEnabled !== true || manager.repliesSupported !== true ||
      !Number.isSafeInteger(manager.revision) || manager.revision < 0 ||
      page?.events.some(event => event.projectId !== projectId)) throw Error();
    const key = JSON.stringify([scope.expectedMemberId, project.id, project.name, project.canEditDraft,
      project.canManageTask, project.canStartAgent, project.canShareResult, project.canProposePlan, project.canAcceptPlan,
      manager.revision, manager.agentId, manager.agentName, manager.model, manager.effort]);
    return { scope, selection: { key, name: manager.agentName }, events: page?.events ?? [] };
  });
  if (!current() || target.expectedMemberId === undefined &&
    (await window.studio.teamProjectLink(projectId))?.workspaceId !== workspaceId) throw Error();
  return data;
}

const receipt = (event: TeamMemberRunEvent) => JSON.stringify([event.sequence, event.projectId, event.runId, event.cardId,
  event.cardTitle, event.actorId, event.actorName, event.kind, event.occurredAt, event.reviewMove?.movedAt,
  event.reviewMove?.committedRevision, event.reviewMove?.afterGroupCheck]);

function verified(report: TeamManagerBrief, events: TeamMemberRunEvent[], projectId: string, items: AgentFeedItem[]) {
  const time = Date.parse(report.observedAt);
  if (report.projectId !== projectId || !Number.isFinite(time) || events.some(event =>
    !(Date.parse(event.occurredAt) <= time) || event.reviewMove && Date.parse(event.reviewMove.movedAt) > time)) return false;
  const recent = events.filter(event => Date.parse(event.occurredAt) >= time - 86_400_000).slice(-20);
  if (!report.generated) return !report.sources.length && !recent.length;
  return !!report.summary.trim() && report.summary.length <= 1000 && report.sources.length > 0 && report.sources.length <= 10 &&
    new Set(report.sources.map(source => source.sequence)).size === report.sources.length &&
    report.sources.every(source => recent.some(event => receipt(event) === receipt(source)) &&
      items.some(item => item.runId === source.runId && item.cardId === source.cardId && item.cardTitle === source.cardTitle));
}

export function FeedManagerBrief({ target, items, ...rest }: Props) {
  const { workspaceId, projectId, expectedMemberId } = target;
  const team = items.filter(item => item.source === 'team' && item.projectId === projectId && item.runId && item.cardId);
  if (!workspaceId || !projectId || (expectedMemberId !== undefined && !expectedMemberId) || !team.length) return null;
  // A new object from a routine poll is harmless. A new account, run or transition retires the whole request.
  const facts = team.map(row => JSON.stringify([row.id, row.runId, row.cardId, row.cardTitle, row.agentName, row.state,
    row.state === 'running' ? null : row.at, row.canOpenCard, row.superseded])).sort();
  const key = JSON.stringify([workspaceId, projectId, expectedMemberId, facts]);
  return <BriefSession key={key} target={target} items={team} {...rest} />;
}

function BriefSession({ target, items, language, onCard }: Props) {
  const [view, setView] = useState<View>();
  const request = useRef<() => void>(() => {});
  const spoken = useRef(language);
  spoken.current = language;
  useLayoutEffect(() => {
    let generation = 0;
    let reading = false;
    let shown: View | undefined;
    const show = (next?: View) => { shown = next; setView(next); };
    const reset = () => { ++generation; reading = false; show(); };
    const refresh = async (failedSelection?: string) => {
      if (reading || document.hidden) return;
      reading = true;
      const token = generation;
      const current = () => token === generation && !document.hidden;
      const prior = shown?.report;
      const timeout = window.setTimeout(() => { if (current()) reset(); }, 15_000);
      try {
        const { selection, events } = await inspect(target, !!prior, current);
        if (!current()) return;
        if (selection.key !== shown?.selection.key) {
          reset();
          show({ selection, failed: selection.key === failedSelection });
        } else if (prior && shown?.report === prior && !verified(prior, events, target.projectId, items)) {
          show({ selection, failed: true });
        }
      } catch { if (current()) reset(); }
      finally { window.clearTimeout(timeout); if (current()) reading = false; }
    };
    request.current = async () => {
      if (!shown || shown.busy || document.hidden) return;
      const { selection } = shown;
      const token = ++generation;
      const current = () => token === generation && !document.hidden;
      reading = false;
      show({ selection, busy: true });
      try {
        const before = await inspect(target, false, current);
        if (!current() || before.selection.key !== selection.key) throw Error();
        // This is the only billable call. There is deliberately no retry.
        const report = await window.studio.teamManagerBrief({ ...before.scope, language: spoken.current });
        if (!current()) return;
        const after = await inspect(target, true, current);
        if (!current() || after.selection.key !== selection.key ||
          !verified(report, after.events, target.projectId, items)) throw Error();
        show({ selection, report });
      } catch {
        if (current()) {
          reset();
          await refresh(selection.key);
        }
      }
    };
    const reload = () => { reset(); void refresh(); };
    const changed = (event: Event) => {
      if ((event as CustomEvent).detail?.workspaceId === target.workspaceId) reload();
    };
    const check = () => { void refresh(); };
    check();
    const timer = window.setInterval(check, 5_000);
    document.addEventListener('visibilitychange', reload);
    window.addEventListener('branchloom:team-manager-settings-changed', changed);
    window.addEventListener('offline', reset);
    window.addEventListener('online', check);
    return () => {
      ++generation;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', reload);
      window.removeEventListener('branchloom:team-manager-settings-changed', changed);
      window.removeEventListener('offline', reset);
      window.removeEventListener('online', check);
    };
  }, []);

  if (!view) return null;
  const t = copy[language], labels = projectActivityText[language];
  const hint = t.hint.replace('{name}', () => view.selection.name);
  const { report } = view;
  return <>
    <button className="agent-feed-action" type="button" disabled={view.busy} aria-busy={!!view.busy}
      title={hint} aria-description={hint} onClick={() => request.current()}>
      {view.busy ? t.busy : t.ask}
    </button>
    {view.failed && <p className="agent-feed-brief-note" role="status">{t.failed}</p>}
    {report && <div className="agent-feed-brief" role="status">
      <p lang={report.generated ? report.language : language}>{report.generated ? report.summary : t.empty}</p>
      {report.generated && <div className="agent-feed-brief-sources">
        <span>{t.sources}</span>
        {report.sources.map(source => {
          const label = labels[source.kind === 'failed' ? 'error' : source.kind === 'owner_resolved' ? 'resolved'
            : source.kind === 'stop_requested' ? 'stop' : source.kind];
          const text = '#' + source.sequence + ' · ' + source.cardTitle;
          const title = [source.actorName, label, labels.time.format(new Date(source.occurredAt))].join(' · ');
          return items.some(item => item.runId === source.runId && item.cardId === source.cardId && item.canOpenCard)
            ? <button type="button" className="text-button" key={source.sequence} title={title}
              aria-label={text + ' · ' + title} onClick={() => onCard(source.cardId)}>{text}</button>
            : <span key={source.sequence} title={title}>{text}</span>;
        })}
      </div>}
    </div>}
  </>;
}

import { languageLocale, type LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import { cardAgentCopy } from './card-agent-language';
import type { ProjectSnapshot } from '../../shared/types';
import { levelName } from './AgentSetup';

type Placement = { kind: string; detail: string };

/** Saved column configuration, workflow steps and recorded sessions have different meanings. */
export function projectAgentAssignments(snapshot: ProjectSnapshot, language: LanguagePreference = 'de'): Map<string, Placement[]> {
  const t = agentLabels(language);
  const workflowState = { draft: t('draft'), running: t('running'), paused: t('paused'), done: t('finished'), cancelled: t('stoppedState') };
  const sessionState = { running: t('running'), exited: t('finished'), stopped: t('stoppedState'), failed: t('failedState') };
  const result = new Map<string, Placement[]>();
  const add = (agentId: string, kind: string, detail: string) => {
    const rows = result.get(agentId) ?? [];
    rows.push({ kind, detail });
    result.set(agentId, rows);
  };
  const id = snapshot.project.id;
  const cards = new Map(snapshot.cards.filter(card => card.projectId === id).map(card => [card.id, card.title]));
  const columns = new Map(snapshot.columns.filter(column => column.projectId === id).map(column => [column.id, column]));
  const latest = new Map<string, ProjectSnapshot['sessions'][number]>();
  for (const session of snapshot.sessions) {
    if (session.projectId !== id) continue;
    const previous = latest.get(session.agentId);
    if (!previous || session.startedAt > previous.startedAt) latest.set(session.agentId, session);
    if (session.state === 'running') add(session.agentId, t('runningSession'), cards.get(session.cardId) ?? t('cardUnavailable'));
  }
  for (const column of columns.values()) {
    if (column.agentId) add(column.agentId, t('column'), [column.name, column.autoStart ? t('autoStart') : t('manualStart'),
      column.model, column.effort && levelName(column.effort, language)].filter(Boolean).join(' · '));
  }
  for (const [cardId, choice] of Object.entries(snapshot.cardAgents ?? {})) {
    const title = cards.get(cardId);
    if (title) add(choice.agentId, cardAgentCopy(language)('fixedPlace'), [title, choice.model, choice.effort && levelName(choice.effort, language)].filter(Boolean).join(' · '));
  }
  for (const workflow of snapshot.workflows) {
    if (workflow.projectId !== id) continue;
    workflow.steps.forEach((step, index) => {
      if (!step.agentId) return;
      const label = columns.get(step.columnId)?.name;
      add(step.agentId, t('workflow'), [workflow.name, workflowState[workflow.state], t('step', index + 1),
        label, step.model, step.effort && levelName(step.effort, language), step.requireApproval ? t('approval') : null].filter(Boolean).join(' · '));
    });
  }
  for (const session of latest.values()) {
    if (session.state !== 'running') add(session.agentId, t('lastSession'),
      [cards.get(session.cardId) ?? t('cardUnavailable'), sessionState[session.state],
        new Date(session.startedAt).toLocaleDateString(languageLocale(language))].join(' · '));
  }
  return result;
}

export function AgentAssignments({ rows = [] }: { rows?: Placement[] }) {
  const t = agentLabels(useUiLanguage());
  if (!rows.length) return <p className="agent-deployment-empty">{t('noAssignment')}</p>;
  const list = (items: Placement[]) => <dl className="agent-deployments">
    {items.map(({ kind, detail }, index) => <div key={index}><dt>{kind}</dt><dd>{detail}</dd></div>)}
  </dl>;
  return <div className="agent-deployment-list">
    {list(rows.slice(0, 3))}
    {rows.length > 3 && <details><summary>{t('more', rows.length - 3)}</summary>{list(rows.slice(3))}</details>}
  </div>;
}

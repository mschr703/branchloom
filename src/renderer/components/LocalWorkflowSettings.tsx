import { isQueueRoute } from '../../shared/queue-route';
import { useEffect, useState } from 'react';
import { ArrowRight, Columns3, GitBranch } from 'lucide-react';
import { columnRules } from '../../shared/phase-rules';
import type { Column, ProjectQueue, ProjectSnapshot } from '../../shared/types';
import { boardLabels } from '../board-language';
import type { LanguagePreference } from '../language';
import { AgentIdentity } from './AgentIdentity';
import { levelName } from './AgentSetup';
import { phaseRulesCopy } from './phase-rules-language';
import { settingsCopy } from './settings-language';
import { SettingGroup } from './SettingRows';
import { sectionName } from './settings-section-language';
import { SettingsScope } from './SettingsSearch';
import { workflowLabels } from './workflow-language';

const queueRules = [
  ['continueBlocked', 'continueBlocked'], ['autoResumeIdle', 'autoNetwork'], ['autoResumeAfterRestart', 'autoRestart'],
  ['autoTest', 'autoTest'], ['autoQa', 'autoPreview'], ['autoApproveRouteSteps', 'preapprove'], ['autoIntegrateUnreviewed', 'integrate'],
] as const satisfies readonly (readonly [keyof ProjectQueue, Parameters<ReturnType<typeof workflowLabels>>[0]])[];

/** Read only. Column rules are changed on the board, the queue and routes in the workflow view. */
export function LocalWorkflowSettings({ projectId, path, language, onOpenWorkflows, onOpenBoard }: {
  projectId: string; path: string; language: LanguagePreference; onOpenWorkflows?: () => void; onOpenBoard?: () => void;
}) {
  const t = settingsCopy[language];
  const flow = workflowLabels(language);
  const board = boardLabels(language);
  const rules = phaseRulesCopy(language);
  const [snapshot, setSnapshot] = useState<ProjectSnapshot>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setFailed(false);
    void window.studio.snapshot(projectId).then(value => { if (active) setSnapshot(value); })
      .catch(() => { if (active) { setSnapshot(undefined); setFailed(true); } });
    return () => { active = false; };
  }, [projectId, attempt]);

  function rule(column: Column) {
    const agent = snapshot?.agents.find(item => item.id === column.agentId);
    if (!agent) return board('noAgentYet');
    const model = column.model ?? agent.model;
    return <>
      <AgentIdentity agent={agent} />{agent.enabled ? '' : t.disabled}
      <small>{[rules(columnRules(snapshot?.phaseRules, column).start), model, column.effort && levelName(column.effort, language)].filter(Boolean).join(' · ')}</small>
      {model && <small>{column.model ? t.modelFromColumn : t.modelFromProfile}</small>}
    </>;
  }

  const queue = snapshot?.queue;
  const enabled = queueRules.filter(([key]) => queue?.[key]);
  return <div className="shared-project-settings local-workflow-settings">
    <div className="app-settings-panel-heading">
      <h3>{sectionName('workflows', language)}</h3>
      {onOpenWorkflows && <button className="secondary-button" type="button" onClick={onOpenWorkflows}>
        {t.openWorkflows} <ArrowRight size={16} aria-hidden="true" />
      </button>}
      <SettingsScope scope="project" language={language} path={path} />
    </div>
    {failed ? <div role="alert">{t.workflowRulesError}
      <button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>{t.retry}</button>
    </div> : !snapshot ? <p role="status">{t.workflowRulesLoading}</p> : <>
      <SettingGroup icon={GitBranch} title={t.workflowRules} hint={t.workflowRulesHint}><dl>
        <div><dt>{flow('saved')}</dt><dd>{snapshot.workflows.filter(item => !isQueueRoute(item)).length}</dd></div>
        <div><dt>{flow('queue')}</dt>
          <dd>{flow(!queue || queue.state === 'off' ? 'off' : queue.state === 'running' ? 'active' : 'paused')}</dd></div>
      </dl>
      {enabled.length > 0 && <ul aria-label={flow('queue')}>{enabled.map(([key, label]) => <li key={key}>{flow(label)}</li>)}</ul>}
      </SettingGroup>
      <SettingGroup icon={Columns3} title={t.columnRules} action={onOpenBoard && <button className="secondary-button" type="button" onClick={onOpenBoard}>
        {t.openBoard} <ArrowRight size={16} aria-hidden="true" /></button>}><dl className="local-workflow-columns">{[...snapshot.columns].sort((left, right) => left.position - right.position).map(column =>
        <div key={column.id}><dt>{column.name}</dt><dd>{rule(column)}</dd></div>)}</dl></SettingGroup>
    </>}
  </div>;
}

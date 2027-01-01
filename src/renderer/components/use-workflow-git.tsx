import { useEffect, useRef, useState } from 'react';
import { STUDIO_REPOSITORY_REQUIRED, WORKTREE_REPOSITORY_REQUIRED } from '../../shared/project-git-setup';
import type { LanguagePreference } from '../language';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import { ProjectGitSetup } from './ProjectGitSetup';
import { workflowLabels } from './workflow-language';
import { revealWorkflowStep } from './WorkflowStepCards';

// A previous Studio refusal is advice only. The profile or Studio setting may have changed.
const studioIssue = (flow: Workflow) => flow.state === 'paused' && !flow.steps[flow.currentStep]?.useWorktree &&
  !flow.waitingForExit && !flow.question && flow.startError?.message === STUDIO_REPOSITORY_REQUIRED;

/** One passive check per project, even with many draft cards. Saving Git never starts work. */
export function useWorkflowGit(snapshot: ProjectSnapshot, listed: Workflow[], editing: boolean, language: LanguagePreference) {
  const t = workflowLabels(language);
  const supported = !snapshot.team && typeof window !== 'undefined' && typeof window.studio?.projectGitSetup === 'function';
  const checks = supported && !editing ? listed.filter(flow => {
    const step = flow.steps[flow.currentStep];
    return !flow.plan && !flow.queueSkip && !flow.limitWait && !flow.slotWait &&
      (flow.state === 'draft' || flow.state === 'paused' && (!flow.pauseReason || flow.pauseReason === 'user')) &&
      step?.agentId && (step.useWorktree || studioIssue(flow));
  }) : [];
  const copies = checks.filter(flow => !studioIssue(flow));
  const key = checks.length ? JSON.stringify([snapshot.project.id, snapshot.project.path,
    checks.map(flow => [flow.id, flow.currentStep, flow.startError?.at, studioIssue(flow)])]) : '';
  const [checked, setChecked] = useState<{ key: string; repository: boolean; ok: boolean }>();
  const [saving, setSaving] = useState(false);
  const [selected, select] = useState<string>();
  const first = copies.find(item => item.id === selected) ?? copies[0] ?? checks[0];
  const holder = useRef<HTMLDivElement>(null);
  const ok = checked?.key === key && checked.ok && !saving;
  useEffect(() => {
    if (!key) { setChecked(undefined); setSaving(false); }
  }, [key]);
  // The folder status arrives after the draft first receives focus and changes the row's height.
  useEffect(() => {
    const row = holder.current?.closest('article');
    if (row && document.activeElement === row && checked?.key === key) {
      if (checked.ok) revealWorkflowStep(row);
      else row.scrollIntoView?.({ block: 'center' });
    }
  }, [checked, key]);
  const before = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (ok && before.current === key) {
      const panel = holder.current;
      if (panel && (document.activeElement === document.body || panel.contains(document.activeElement))) {
        const row = panel.closest('article');
        row?.focus({ preventScroll: true });
        row?.scrollIntoView?.({ block: 'nearest' });
      }
    }
    before.current = !ok && checked?.key === key && !checked.ok ? key : undefined;
  }, [checked, key, ok]);
  function blocked(flow: Workflow) { return !ok && (copies.includes(flow) || saving && checks.includes(flow)); }
  function focus() {
    const panel = holder.current;
    panel?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
    panel?.scrollIntoView?.({ block: 'center' });
  }
  function panel(flow: Workflow) {
    if (flow !== first) return null;
    return <div hidden={ok} key={key} ref={holder} className="workflow-git-check">
      <ProjectGitSetup projectId={snapshot.project.id} language={language} currentOnly={copies.length ? true : 'studio'}
        onSaving={setSaving} onRead={location => {
          const repository = location.status === 'connected';
          setChecked({ key, repository, ok: location.status === 'team' || repository && (!copies.length || !location.missingCommit) });
        }} />
    </div>;
  }
  return { blocked, panel, saving, select,
    message(flow: Workflow) {
      if (!checks.includes(flow) || ok && !checked.repository) return;
      const studio = studioIssue(flow);
      if (studio && checked?.key === key && checked.repository && !saving)
        return <span role="status">{t('studioGitFound')}</span>;
      if (!studio && ok)
        return flow.startError?.message === WORKTREE_REPOSITORY_REQUIRED ? <span role="status">{t('gitFound')}</span> : undefined;
      const hint = t(studio ? 'studioNeedsGit' : 'needsGit');
      return flow === first ? hint : <button type="button" className="text-button" onClick={focus}>{hint}</button>;
    } };
}

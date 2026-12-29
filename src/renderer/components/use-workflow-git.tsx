import { useEffect, useRef, useState } from 'react';
import { WORKTREE_REPOSITORY_REQUIRED } from '../../shared/project-git-setup';
import type { LanguagePreference } from '../language';
import type { ProjectSnapshot, Workflow } from '../../shared/types';
import { ProjectGitSetup } from './ProjectGitSetup';
import { workflowLabels } from './workflow-language';
import { revealWorkflowStep } from './WorkflowStepCards';

/** One passive check per project, even with many draft cards. Saving Git never starts work. */
export function useWorkflowGit(snapshot: ProjectSnapshot, listed: Workflow[], editing: boolean, language: LanguagePreference) {
  const t = workflowLabels(language);
  const supported = !snapshot.team && typeof window !== 'undefined' && typeof window.studio?.projectGitSetup === 'function';
  const copies = supported && !editing ? listed.filter(flow => {
    const step = flow.steps[flow.currentStep];
    return !flow.plan && !flow.queueSkip && !flow.limitWait && !flow.slotWait &&
      (flow.state === 'draft' || flow.state === 'paused' && (!flow.pauseReason || flow.pauseReason === 'user')) &&
      step?.agentId && step.useWorktree;
  }) : [];
  const key = copies.length ? JSON.stringify([snapshot.project.id, snapshot.project.path,
    copies.map(flow => [flow.id, flow.currentStep, flow.startError?.at])]) : '';
  const [checked, setChecked] = useState<{ key: string; ok: boolean }>();
  const [saving, setSaving] = useState(false);
  const [selected, select] = useState<string>();
  const first = copies.find(item => item.id === selected) ?? copies[0];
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
  function blocked(flow: Workflow) { return !ok && copies.includes(flow); }
  function focus() {
    const panel = holder.current;
    panel?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
    panel?.scrollIntoView?.({ block: 'center' });
  }
  function panel(flow: Workflow) {
    if (flow !== first) return null;
    return <div hidden={ok} key={key} ref={holder} className="workflow-git-check">
      <ProjectGitSetup projectId={snapshot.project.id} language={language} currentOnly
        onSaving={setSaving} onRead={location => setChecked({ key, ok: location.status === 'team' ||
          location.status === 'connected' && !location.missingCommit })} />
    </div>;
  }
  return { blocked, panel, saving, select,
    readyAfterSetup(flow: Workflow) {
      return ok && copies.includes(flow) && flow.startError?.message === WORKTREE_REPOSITORY_REQUIRED;
    },
    hint(flow: Workflow) {
      return flow === first ? t('needsGit') :
        <button type="button" className="text-button" onClick={focus}>{t('needsGit')}</button>;
    } };
}

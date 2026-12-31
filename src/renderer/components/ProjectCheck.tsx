import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ListChecks, X } from 'lucide-react';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import type { LanguagePreference } from '../language';
import { useModalDialog } from '../use-modal-dialog';
import { canLeaveFeedback } from '../trial-feedback-leave';
import { projectCheckText } from './project-check-language';
import { ProjectCheckPanel } from './ProjectCheckPanel';
import { useTeamProjectRead } from './useTeamProjectRead';
import './project-check.css';

interface Props {
  projectId: string;
  remote?: Required<TeamAgentScope>;
  language: LanguagePreference;
  onOpenCard: (id: string) => void;
}

/** Sharing the local board does not implicitly grant permission for this check. */
export function HostedProjectCheck({ workspaceId, ...props }: Omit<Props, 'remote'> & { workspaceId: string }) {
  const { data, kept } = useTeamProjectRead({ workspaceId, projectId: props.projectId }, async (scope, { member, project }) =>
    member.role === 'owner' && !member.planningOnly && project.canReadCode === true && project.canStartAgent === true && !project.archived
      ? scope : undefined);
  // A silent team server refused nothing. The goal and the steps somebody is writing stay, and every action still asks again.
  const remote = data ?? kept;
  return remote ? <ProjectCheckButton {...props} key={remote.expectedMemberId} remote={remote} /> : null;
}

function CheckDialog({ close, returnTo, ...props }: Props & { close: () => void; returnTo: () => HTMLButtonElement | null }) {
  const title = useId();
  const dialog = useModalDialog(returnTo);
  useLayoutEffect(() => { dialog.current?.querySelector('h2')?.focus(); }, [dialog]);
  const t = projectCheckText.speak(props.language);
  const dismiss = () => { if (canLeaveFeedback(dialog.current)) close(); };
  return <dialog className="project-check" aria-labelledby={title} ref={dialog} onCancel={event => {
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  }}>
    <header>
      <div><h2 id={title} tabIndex={-1}>{t('Projekt prüfen')}</h2></div>
      <button type="button" className="icon-button" aria-label={t('Schließen')} onClick={dismiss}>
        <X size={18} aria-hidden="true" />
      </button>
    </header>
    <ProjectCheckPanel {...props} onOpenCard={id => {
      if (!canLeaveFeedback(dialog.current)) return;
      close();
      props.onOpenCard(id);
    }} />
  </dialog>;
}

/** Opening Results is read-only. Even the check setup is loaded only on demand. */
export function ProjectCheckButton(props: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const t = projectCheckText.speak(props.language);
  return <>
    <button ref={trigger} className="secondary-button project-check-open" type="button" aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)}>
      <ListChecks size={16} aria-hidden="true" /> {t('Projekt prüfen')}
    </button>
    {open && <CheckDialog {...props} close={() => setOpen(false)} returnTo={() => trigger.current} />}
  </>;
}

import { useUiLanguage } from '../ui-language';
import { teamAccessText } from './team-access-language';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { X } from 'lucide-react';
import { TeamWorkspaceSettings } from './TeamWorkspaceSettings';

type AccessProps = ComponentProps<typeof TeamWorkspaceSettings>;

// Two cursors meeting on the same board. No demo members or activity.
function SharedBoardIllustration() {
  return <svg className="team-entry-art" aria-hidden="true" viewBox="0 0 310 168" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <g stroke="var(--border)" strokeWidth="1.25">
      <path d="M12 38h285M78 11v146M232 11v146M155 11v146" strokeDasharray="3 6" />
      {[87, 164, 241].map((x) => <g key={x}>
        <path d={`M${x} 23h21m5 0h8`} strokeWidth="3" />
        <rect x={x} y="50" width="57" height="37" rx="5" fill="var(--surface)" />
        <path d={`M${x + 9} 62h32m-32 7h20`} strokeWidth="2" />
      </g>)}
      <rect x="164" y="95" width="57" height="34" rx="5" fill="var(--surface)" />
      <path d="M173 106h37m-37 7h20" strokeWidth="2" />
    </g>
    <g transform="rotate(-8 80 82)">
      <rect x="34" y="66" width="95" height="55" rx="6" fill="var(--surface)" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="49" cy="82" r="5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M61 82h47m-62 17h61m-61 7h38" stroke="var(--soft)" strokeWidth="2.5" />
    </g>
    <path d="M104 101l12 29 4-12 13-5z" fill="#5277b6" stroke="var(--surface)" strokeWidth="2" />
    <path d="M176 68l24-17-1 13 9 8z" fill="#be744d" stroke="var(--surface)" strokeWidth="2" />
    <path d="M242 114h14c11 0 16-6 16-14" stroke="var(--soft)" strokeWidth="1.5" strokeDasharray="3 5" />
    <path d="M267 103l5-6 5 6" stroke="var(--soft)" strokeWidth="1.5" />
  </svg>;
}

export function TeamEntry({ onBusyChange, onConnectionChange, ...props }: AccessProps) {
  const t = teamAccessText[useUiLanguage()];
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  return <div className="team-entry">
    <div className="team-entry-intro">
      <SharedBoardIllustration />
      <h2>{t.teamwork}</h2>
      <p>{t.intro}</p>
    </div>
    <TeamWorkspaceSettings {...props} onBusyChange={onBusyChange} onConnectionChange={(...args) => {
      // The completed join can open its own workspace before the form's final render.
      onBusyChange?.(false);
      onConnectionChange?.(...args);
    }} />
  </div>;
}

export function TeamAccessDialog({ onDismiss, teamName, ...props }: AccessProps & {
  teamName: string; onDismiss: () => void;
}) {
  const t = teamAccessText[useUiLanguage()];
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog className="team-access-dialog" aria-labelledby="team-access-heading" ref={dialog}
    onCancel={(event) => { event.preventDefault(); if (!busy) onDismiss(); }}>
    <header>
      <div>
        <h2 id="team-access-heading">{props.mode === 'invite' ? t.inviteMember
          : props.mode === 'rights' ? t.manageAccess : t.redeem}</h2>
        {props.mode !== 'start' && <p>{teamName}{props.projectName && props.projectName !== teamName ? ` · ${props.projectName}` : ''}</p>}
      </div>
      <button type="button" className="icon-button" disabled={busy} onClick={onDismiss} aria-label={t.close}><X size={18} /></button>
    </header>
    <TeamWorkspaceSettings {...props} joinOnly={props.mode === 'start'} onBusyChange={setBusy} />
  </dialog>;
}

import { useUiLanguage } from '../ui-language';
import { teamAccessText } from './team-access-language';
import { AccountActions } from './AccountEntry';
import { accountText } from './account-language';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { KeyRound, Laptop, Plus, UsersRound, X } from 'lucide-react';
import { TeamWorkspaceSettings } from './TeamWorkspaceSettings';

type AccessProps = ComponentProps<typeof TeamWorkspaceSettings>;

import { SharedBoardIllustration } from './SharedBoardIllustration';

export function TeamEntry({ onBusyChange, onConnectionChange, ...props }: AccessProps) {
  const t = teamAccessText[useUiLanguage()];
  const identity = useContext(AccountActions);
  const a = accountText(useUiLanguage());
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  return <div className="team-entry">
    <div className="team-entry-intro">
      <SharedBoardIllustration />
      <h2>{t.teamwork}</h2>
      <p>{t.intro}</p>
    </div>
    {props.projectId && identity ? <section className="team-entry-actions">
      <h3>{props.projectName}</h3>
      <p>{a('privacy')}</p>
      <button type="button" className="primary-button" onClick={() => identity.open({ page: 'share', projectId: props.projectId })}>
        <UsersRound size={17} />{a('share')}</button>
      <button type="button" className="text-button" onClick={() => identity.open({ page: 'devices', projectId: props.projectId })}>
        <Laptop size={16} />{a('devices')}</button>
      <button type="button" className="text-button" onClick={() => identity.open({ page: 'join' })}>
        <KeyRound size={16} />{a('join')}</button>
      <button type="button" className="text-button" onClick={() => identity.open({ page: 'localTeam', projectId: props.projectId })}>
        <Plus size={16} />{a('localTeam')}</button>
    </section> : <TeamWorkspaceSettings {...props} joinOnly={props.joinOnly ?? (!!identity && !props.projectId)}
      onBusyChange={onBusyChange} onConnectionChange={(...args) => {
      // The completed join can open its own workspace before the form's final render.
      onBusyChange?.(false);
      onConnectionChange?.(...args);
    }} />}
  </div>;
}

export function TeamAccessDialog({ onDismiss, teamName, ...props }: AccessProps & {
  teamName: string; onDismiss: () => void;
}) {
  const t = teamAccessText[useUiLanguage()];
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  // Closed before it leaves the page, the dialog gives the keyboard back to where it came from.
  useLayoutEffect(() => {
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

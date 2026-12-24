import { useLayoutEffect, useRef, useState } from 'react';
import { UserMinus, X } from 'lucide-react';
import { teamFailure } from '../team-failure';
import { useUiLanguage } from '../ui-language';
import { useRepositoryAccess } from './RepositoryAccess';
import { teamAccessText } from './team-access-language';
import { teamProjectText } from './team-project-language';

type Scope = { workspaceId: string; projectId: string; expectedMemberId: string };

export function TeamMemberRemoveButton({ onOpen }: { onOpen: () => void }) {
  return <button type="button" className="team-member-remove" aria-haspopup="dialog" onClick={event => {
    // The menu closes first. After a cancel the keyboard is back at its button.
    const menu = event.currentTarget.closest('details');
    if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); }
    onOpen();
  }}>
    <UserMinus size={16} aria-hidden="true" />{teamAccessText[useUiLanguage()].removeMember}</button>;
}

/** The row of the person can disappear while this is open. A failed GitHub removal still needs a place to be read. */
export function TeamMemberRemoveDialog({ member, scope, local, onRemoved, onClose }: {
  member: { id: string; displayName: string };
  scope: Scope;
  /** The team lives on this device. */
  local: boolean;
  onRemoved: () => void;
  onClose: () => void;
}) {
  const language = useUiLanguage();
  const t = teamProjectText[language], a = teamAccessText[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [removing, setRemoving] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState('');
  const git = useRepositoryAccess(scope, removing);
  const busy = removing || git.busy;
  // Closed before it leaves the page, the dialog gives the keyboard back to where it came from.
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancel.current?.focus();
    return () => element.close();
  }, []);
  async function remove() {
    if (busy || git.loading) return;
    setRemoving(true); setError('');
    try {
      if (local) await window.studio.revokeTeamMember({ projectId: scope.projectId, memberId: member.id });
      else await window.studio.revokeHostedMember({ workspaceId: scope.workspaceId, memberId: member.id, expectedMemberId: scope.expectedMemberId });
      setRemoved(true);
      const complete = await git.afterRemoval({ memberId: member.id });
      onRemoved();
      if (complete) onClose();
    } catch (reason) { setError(teamFailure(reason, language)); }
    finally { setRemoving(false); }
  }
  return <dialog ref={dialog} className="team-access-dialog team-remove-dialog" aria-labelledby="team-remove-heading"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header>
      <h2 id="team-remove-heading">{t[removed ? 'removedMember' : 'removeTitle'].replace('{name}', () => member.displayName)}</h2>
      <button type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label={a.close}><X size={18} /></button>
    </header>
    {!removed && <><p>{t.removeInfo}</p>{git.revokePrompt({ memberId: member.id })}</>}
    {git.feedback}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button ref={cancel} type="button" className="secondary-button" disabled={busy} onClick={onClose}>{removed ? a.close : t.cancel}</button>
      {!removed && <button type="button" className="danger-button" disabled={busy || git.loading} onClick={() => void remove()}>{a.removeMember}</button>}
    </div>
  </dialog>;
}

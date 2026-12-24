import { useCallback, useEffect, useRef, useState } from 'react';
import type { TeamProjectDirectory } from '../../shared/cloud-account';
import { useUiLanguage } from '../ui-language';
import { teamAccessText, teamRoleName } from './team-access-language';
import { teamProjectText } from './team-project-language';
import { teamFailure } from '../team-failure';
import './team-without-access.css';

export type WaitingMember = Omit<TeamProjectDirectory['members'][number], 'role'> & {
  role: TeamProjectDirectory['members'][number]['role']; planningOnly?: boolean };

/** What the role allows. Someone who only looks on cannot be given more here. */
export const roleAccess = ({ role }: Pick<WaitingMember, 'role'>) => role === 'viewer' ? 'read' as const : 'edit' as const;

/** People of a cloud team who do not see one of its projects yet. Null while unknown, or where the team server has no such list. */
export function useWaitingMembers(scope: { workspaceId: string; projectId: string; expectedMemberId: string } | undefined) {
  const { workspaceId, projectId, expectedMemberId } = scope ?? {};
  const supported = typeof window !== 'undefined' && typeof window.studio?.teamProjectDirectory === 'function' &&
    typeof window.studio.changeManagedProjectAccess === 'function';
  const [members, setMembers] = useState<WaitingMember[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!supported || !workspaceId || !projectId || !expectedMemberId) { setMembers(null); return; }
    let live = true;
    void window.studio.teamProjectDirectory({ workspaceId, expectedMemberId }).then(data => {
      if (!live) return;
      if (data.workspaceId !== workspaceId || data.memberId !== expectedMemberId) throw Error('CLOUD_CONFLICT');
      const project = data.projects.find(item => item.id === projectId);
      const access = new Map(project?.access.map(item => [item.memberId, item.access]));
      setFailed(false);
      // Everyone in the team sees the first project.
      setMembers(!project || project.primary || project.archived ? []
        : data.members.filter(member => member.memberId !== expectedMemberId && (access.get(member.memberId) ?? 'none') === 'none'));
    }).catch(reason => {
      // Teams without this list answer in another way. Only a missing answer is worth another try.
      if (live) setFailed(/CLOUD_(?:UNAVAILABLE|LIMIT)/.test(String(reason)));
    });
    return () => { live = false; };
  }, [supported, workspaceId, projectId, expectedMemberId, attempt]);
  const reload = useCallback(() => setAttempt(value => value + 1), []);
  const give = useCallback(async (member: WaitingMember) => {
    const access = roleAccess(member);
    try {
      const saved = await window.studio.changeManagedProjectAccess({ workspaceId: workspaceId!, expectedMemberId: expectedMemberId!,
        projectId: projectId!, memberId: member.memberId, access, expectedAccess: 'none' });
      if (saved.projectId !== projectId || saved.memberId !== member.memberId || saved.access !== access) throw Error('CLOUD_CONFLICT');
      setMembers(rows => rows && rows.filter(row => row.memberId !== member.memberId));
    } finally { reload(); }
  }, [workspaceId, projectId, expectedMemberId, reload]);
  return { members, failed, reload, give };
}

export function TeamWithoutAccess({ heading, next, members, failed, busy, onRetry, onGive }: {
  heading: string;
  /** The heading of what follows, needed only while this part is there. */
  next?: string;
  members: WaitingMember[] | null;
  failed?: boolean;
  busy: boolean;
  onRetry?: () => void;
  /** Rejects when the team did not confirm it. */
  onGive: (member: WaitingMember) => Promise<void>;
}) {
  const language = useUiLanguage();
  const t = teamAccessText[language], p = teamProjectText[language];
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const note = useRef<HTMLParagraphElement>(null);
  // The button of this person is gone now. Keep the keyboard in the same place.
  useEffect(() => { if (feedback && !busy && document.activeElement === document.body) note.current?.focus(); }, [feedback, busy]);
  async function give(member: WaitingMember) {
    if (busy) return;
    setFeedback(null);
    try {
      await onGive(member);
      setFeedback({ text: t.accessGiven.replace('{name}', () => member.displayName) });
    } catch (reason) {
      setFeedback({ error: true, text: String(reason).includes('TEAM_MEMBER_GITHUB_') ? teamFailure(reason, language)
        : String(reason).includes('CLOUD_CONFLICT') ? p.changed
          : String(reason).includes('CLOUD_UNAVAILABLE') ? t.offline + ' ' + p.accessUnknown : p.accessUnknown });
    }
  }
  if (!members?.length && !feedback && !failed) return null;
  const retry = failed && <button type="button" className="text-button" disabled={busy}
    onClick={() => { setFeedback(null); onRetry?.(); }}>{t.retry}</button>;
  return <><section className="team-without-access" aria-labelledby="team-without-access-heading">
    <h3 id="team-without-access-heading">{heading}</h3>
    {!!members?.length && <>
      <p className="team-workspace-muted">{t.alreadyInTeamHint}</p>
      <ul>{members.map(member => <li key={member.memberId}>
        <span><strong>{member.displayName}</strong>
          <small>{teamRoleName(language, member)} · {roleAccess(member) === 'edit' ? t.willEdit : t.willRead}</small></span>
        <button type="button" className="secondary-button" disabled={busy} aria-label={`${t.giveAccess}: ${member.displayName}`}
          onClick={() => void give(member)}>{t.giveAccess}</button>
      </li>)}</ul>
    </>}
    {failed && !feedback?.error && <p role="alert">{t.membersUnread} {retry}</p>}
    {feedback && <p ref={note} tabIndex={-1} className={feedback.error ? 'inline-error' : 'inline-note'}
      role={feedback.error ? 'alert' : 'status'}>{feedback.text}{feedback.error && retry && <> {retry}</>}</p>}
  </section>
    {next && <h3 className="team-invite-new">{next}</h3>}</>;
}

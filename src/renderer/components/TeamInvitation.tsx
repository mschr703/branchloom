import { useUiLanguage } from '../ui-language';
import { teamAccessText } from './team-access-language';
import { languageLocale } from '../language';
import { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw, UsersRound } from 'lucide-react';
import type { CloudCapacity } from '../../shared/cloud-account';
import type { AssignableTeamRole } from '../../main/team-workspace';
import './team-invitation.css';

export function useInvitationCapacity(workspaceId: string | undefined, remote: boolean) {
  const [state, setState] = useState<{ id: string; value: CloudCapacity | null; failed?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const supported = remote && typeof window !== 'undefined' && Boolean(workspaceId && window.studio?.cloudTeamCapacity);
  useEffect(() => {
    if (!supported || !workspaceId) { setState(null); return; }
    let live = true;
    let pending = false;
    const load = async () => {
      if (pending || !live) return;
      pending = true;
      try {
        const value = await window.studio.cloudTeamCapacity(workspaceId);
        if (live) setState({ id: workspaceId, value });
      } catch {
        if (live) setState(previous => ({ id: workspaceId,
          value: previous?.id === workspaceId ? previous.value : null, failed: true }));
      } finally { pending = false; }
    };
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 15_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, supported, attempt]);
  const current = supported && state?.id === workspaceId ? state : null;
  const capacity = current?.value;
  return { capacity, full: Boolean(capacity && capacity.used >= capacity.seats),
    checking: supported && !current, failed: current?.failed, retry: () => { setState(null); setAttempt(value => value + 1); } };
}

export function InvitationCapacity({ state }: { state: ReturnType<typeof useInvitationCapacity> }) {
  const language = useUiLanguage();
  const t = teamAccessText[language];
  const { capacity, checking, failed, full } = state;
  if (checking) return <p role="status" className="team-workspace-muted">{t.checkingAccess}</p>;
  if (failed) return <div className="team-invite-capacity">
    <span>{t.seatsUnknown}
      {capacity && <small>{t.lastKnown} {capacity.used} {t.of} {capacity.seats} {t.seatsUsed}</small>}</span><button type="button" className="text-button"
      onClick={state.retry}>{t.retry}</button>
  </div>;
  if (!capacity) return null;
  return <div className="team-invite-capacity" role="status">
    <UsersRound size={17} aria-hidden="true" />
    <div><strong>{capacity.used} {t.of} {capacity.seats} {t.seatsUsed}</strong>
      <small>{full ? t.seatsFull
        : t.seatHint}</small>
      <small>{t.accessUntil} {new Date(capacity.endsAt).toLocaleString(languageLocale(language), {
        dateStyle: 'medium', timeStyle: 'short',
      })} {t.localTime}</small>
    </div>
    <button className="icon-button" type="button" title={t.refresh} aria-label={t.refreshSeats}
      onClick={state.retry}><RefreshCw size={15} /></button>
  </div>;
}

export function InviteRoleHint({ role }: { role: AssignableTeamRole }) {
  const t = teamAccessText[useUiLanguage()];
  const descriptions: Record<AssignableTeamRole, string> = {
    viewer: t.viewerRole,
    planner: t.plannerRole,
    editor: t.editorRole,
    developer: t.developerRole,
    admin: t.adminRole,
  };
  return <small className="team-invite-role-hint" id="team-invite-role-hint">{descriptions[role]}</small>;
}

/** The service decides again whenever the code is created or used and before any later role with code. */
export function InviteGithub({ role, required, disabled, onChange }: {
  role: AssignableTeamRole; required: boolean; disabled: boolean; onChange: (required: boolean) => void;
}) {
  const t = teamAccessText[useUiLanguage()];
  const fixed = role !== 'planner';
  return <div className="team-invite-github">
    <label><input type="checkbox" checked={required} disabled={disabled || fixed} aria-describedby="team-invite-github-hint"
      onChange={event => onChange(event.currentTarget.checked)} />{t.githubRequired}</label>
    <small id="team-invite-github-hint">{fixed ? t.githubLocked : t.githubChoice}</small>
  </div>;
}

export function CopyInvite({ code, copy, joinUrl }: { code: string; copy: (code: string) => Promise<boolean>; joinUrl?: string }) {
  const t = teamAccessText[useUiLanguage()];
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 3500);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = joinUrl ? t.copyInvite : t.copyCode;
  return <button type="button" className={joinUrl ? 'primary-button team-copy-invitation' : 'secondary-button team-copy-invitation'}
    aria-label={label} onClick={async () => setCopied(await copy(joinUrl ? joinUrl + '\n' + code : code))}>
    {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
    {copied ? t.copied : label}
  </button>;
}

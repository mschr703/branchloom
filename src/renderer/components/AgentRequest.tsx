import { useState } from 'react';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { TeamAgentRequest, TeamAgentScope } from '../../shared/team-agent-setup';
import { notifyInboxChanged } from '../decision-navigation';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { useAgentRequestText } from './agent-request-language';
import { useDecisionPart } from './DecisionParts';
import './team-agent-setup.css';
import './team-waiting-results.css';

/** Older team servers know no requests. Asking in the chat works everywhere. */
const unknownThere = (reason: unknown) => String(reason).endsWith('Bitte den Teamserver aktualisieren.');

/** For a member who may not start their own agents here: ask for it, and see what became of that. */
export function AskForAgents({ scope, memberId, ownerName, request, onChat, onChanged }: {
  scope: TeamAgentScope; memberId: string; ownerName?: string; request?: TeamAgentRequest;
  /** Prepares a message to the owner. The person sends it. */ onChat?: () => void; onChanged?: () => void;
}) {
  const t = useAgentRequestText(), language = useUiLanguage(), [busy, setBusy] = useState(false), [failure, setFailure] = useState('');
  // The next read of the members can be older than this answer. It counts until the list says something new.
  const listed = JSON.stringify(request ?? null), [answer, setAnswer] = useState<{ over: string; request: TeamAgentRequest | null }>();
  const now = answer?.over === listed ? answer.request : request, owner = ownerName || t('Der Owner');
  const change = async (action: 'ask' | 'withdraw') => {
    setBusy(true); setFailure('');
    try {
      const { request: next } = await window.studio.changeAgentRequest({ ...scope, action, memberId });
      setAnswer({ over: listed, request: next }); onChanged?.();
    } catch (reason) { if (!unknownThere(reason)) setFailure(shownFailure(language, reason)); else if (onChat) onChat(); else setFailure(t('Frag {0} im Teamchat danach.', owner)); }
    finally { setBusy(false); }
  };
  const waits = now && !now.declinedAt;
  return <div className="team-agent-request">
    <p role={now ? 'status' : undefined}>{!now ? t('Um hier eigene Agenten zu starten, brauchst du eine Freigabe.') : waits ? t('Freigabe angefragt. {0} entscheidet.', owner) : t('{0} gibt eigene Agenten gerade nicht frei.', owner)}</p>
    <button type="button" className={waits ? 'text-button' : 'secondary-button small'} disabled={busy} onClick={() => void change(waits ? 'withdraw' : 'ask')}>
      {waits ? t('Anfrage zurückziehen') : now ? t('Noch einmal anfragen') : t('Freigabe anfragen')}</button>
    {failure && <p className="inline-error" role="alert">{failure}</p>}
  </div>;
}

/** Who would like to start their own agents. The owner decides here, the same permission as in the member list. */
export function TeamAgentRequests({ workspaceId, projectId, members, onChanged }: TeamAgentScope & { members: TeamProjectMember[] | null; onChanged: () => void }) {
  const t = useAgentRequestText(), language = useUiLanguage(), [busy, setBusy] = useState(''), [failure, setFailure] = useState(''), [allowed, setAllowed] = useState('');
  const [answered, setAnswered] = useState<string[]>([]), key = (id: string, request: TeamAgentRequest) => `${id} ${request.askedAt}`;
  const waiting = (members ?? []).flatMap(member => member.agentRequest && !member.agentRequest.declinedAt && !answered.includes(key(member.id, member.agentRequest)) ? [{ member, request: member.agentRequest }] : [])
    .sort((a, b) => Date.parse(a.request.askedAt) - Date.parse(b.request.askedAt));
  useDecisionPart(waiting.length || allowed ? 'open' : members ? 'quiet' : 'loading');
  if (!waiting.length && !allowed) return null;
  const decide = async ({ member, request }: typeof waiting[number], grant: boolean) => {
    setBusy(member.id); setFailure(''); setAllowed('');
    try {
      if (grant) await window.studio.setTeamAgentStart({ workspaceId, projectId, memberId: member.id, grant: true, expectedRoleRevision: member.roleRevision, expectedCanStartAgent: member.canStartAgent });
      else await window.studio.changeAgentRequest({ workspaceId, projectId, action: 'decline', memberId: member.id, askedAt: request.askedAt });
      setAnswered(old => [...old, key(member.id, request)]);
      if (grant) setAllowed(t('{0} kann jetzt eigene Agenten starten.', member.displayName));
    } catch (reason) { setFailure(shownFailure(language, reason)); }
    finally { setBusy(''); onChanged(); notifyInboxChanged(); }
  };
  return <section className="team-waiting-results" aria-label={t('Anfragen')}>
    <h3>{t('Anfragen')}</h3>
    {waiting.length > 0 && <ul>{waiting.map(item => <li key={item.member.id}>
      <div><strong>{t('{0} möchte eigene Agenten starten', item.member.displayName)}</strong>
        <small><span>{t('Sie laufen auf dem Computer und mit dem Konto von {0}.', item.member.displayName)}</span>
          <time dateTime={item.request.askedAt}>{t.date(item.request.askedAt, { dateStyle: 'short', timeStyle: 'short' })}</time></small></div>
      <span className="team-waiting-actions">
        <button type="button" className="text-button" disabled={busy !== ''} aria-description={item.member.displayName} onClick={() => void decide(item, false)}>{t('Nicht jetzt')}</button>
        <button type="button" className="secondary-button" disabled={busy !== ''} aria-description={item.member.displayName} onClick={() => void decide(item, true)}>{t('Freigeben')}</button>
      </span>
    </li>)}</ul>}
    {allowed && <p className="team-waiting-done" role="status">{allowed}</p>}
    {failure && <p className="inline-error" role="alert">{failure}</p>}
  </section>;
}

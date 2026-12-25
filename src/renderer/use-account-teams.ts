import { useEffect, useRef, useState } from 'react';
import type { PersonalAccount } from '../shared/personal-account';
import type { TeamProjects } from './use-team-projects';

/** An outage or another step on the same connections. Everything else needs a new answer from the account. */
const PASSING = /CLOUD_(?:UNAVAILABLE|LIMIT|ACTIVE|CONFLICT)/;
const PAUSE = 30_000;

/**
 * A team only shows its projects through its own connection, and those end together with the sign-in.
 * Whoever is signed in gets all their teams back, without opening each one first.
 */
export function useAccountTeams({ personal, confirmedPersonal: account, reload }: {
  personal: PersonalAccount | null; confirmedPersonal: PersonalAccount | null; reload: () => Promise<unknown>;
}, teams: TeamProjects & { reread: () => void }) {
  const latest = useRef({ account, teams });
  latest.current = { account, teams };
  const running = useRef(false);
  const refused = useRef(new Set<string>());
  const [attempt, setAttempt] = useState(0);
  // Reading the connections can fail as a whole. Then nobody knows which ones are missing.
  const known = !teams.loading && !(teams.unavailable && !teams.connections.length);
  // A new invitation after a removal comes with a new member. A separate sign-in to the same team stays as it is.
  const absent = !known ? '' : account?.teams.filter(team => team.projects.length && !teams.connections.some(row =>
    row.workspaceId === team.workspaceId && (!row.personal || row.memberId === team.memberId)))
    .map(team => team.memberId).join() ?? '';

  useEffect(() => {
    if (!account) { refused.current.clear(); return; }
    if (running.current) return;
    const { id } = account.account;
    const wanted = new Set(absent.split(','));
    const missing = account.teams.filter(team => wanted.has(team.memberId) && !refused.current.has(team.memberId));
    if (!missing.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    running.current = true;
    void (async () => {
      let opened = false, again = false;
      // One after the other, so that a click on a team never waits for more than one of them.
      for (const { workspaceId, memberId } of missing) {
        if (latest.current.account?.account.id !== id) break;
        try {
          await window.studio.openMembership({ accountId: id, workspaceId, expectedMemberId: memberId });
          opened = true;
        } catch (reason) {
          if (String(reason).includes('CLOUD_EXPIRED')) { void reload().catch(() => undefined); break; }
          if (!PASSING.test(String(reason))) { refused.current.add(memberId); continue; }
          again = true;
          if (/CLOUD_(?:UNAVAILABLE|LIMIT)/.test(String(reason))) break;
        }
      }
      running.current = false;
      if (opened) latest.current.teams.reread();
      // Another account can have signed in meanwhile.
      if (latest.current.account !== account) setAttempt(value => value + 1);
      else if (again) timer = setTimeout(() => setAttempt(value => value + 1), PAUSE);
    })();
    return () => clearTimeout(timer);
  }, [account, absent, attempt, reload]);

  // With an own project open nothing else notices that the sign-in ended. The team projects would just be gone.
  const asked = useRef('');
  const denied = personal ? teams.connections.filter(row => row.personal && teams.checked.get(row.workspaceId) === null)
    .map(row => row.memberId).sort().join() : '';
  useEffect(() => {
    if (!denied || asked.current === denied) { if (!denied) asked.current = ''; return; }
    asked.current = denied;
    void reload().catch(() => { asked.current = ''; });
  }, [denied, teams.checked, reload]);
}

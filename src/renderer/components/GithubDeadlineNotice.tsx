import { useContext, useEffect, useRef, useState } from 'react';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import type { TeamProjects } from '../use-team-projects';
import { AccountActions } from './AccountEntry';
import { githubText } from './account-github-language';
import { githubDeadlineText } from './github-deadline-language';
import './github-deadline.css';

const storageKey = 'branchloom:github-deadline-later';
const today = () => new Date().toDateString();
function putOff(): string | null {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}

/** Shows this person until when a team waits for their GitHub account, wherever they work in the app. */
export function GithubDeadlineNotice({ teams }: { teams: TeamProjects['checked'] }) {
  const language = useUiLanguage();
  const t = githubDeadlineText(language);
  const identity = useContext(AccountActions);
  const [later, setLater] = useState(putOff);
  const reported = useRef(new Set<string>());
  const rows = [...teams].flatMap(([workspaceId, team]) => team && (team.githubDue || team.codePaused)
    ? [{ workspaceId, memberId: team.memberId, name: team.workspaceName || t('unnamed'), due: team.codePaused ? undefined : team.githubDue }] : [])
    .sort((a, b) => (a.due ?? '').localeCompare(b.due ?? '') || a.name.localeCompare(b.name));
  // Another team, another date or a pause is news. Then an earlier "tomorrow" no longer counts.
  const current = JSON.stringify([today(), rows.map(row => [row.workspaceId, row.due])]);
  const visible = rows.length > 0 && later !== current;

  // Every poll brings a new map, so a report that got lost is repeated with the next one.
  useEffect(() => {
    if (!visible || document.hidden) return;
    for (const { workspaceId, memberId, due } of rows) {
      const key = workspaceId + ' ' + due;
      if (!due || reported.current.has(key)) continue;
      reported.current.add(key);
      void window.studio.noteTeamGithubDeadline({ workspaceId, expectedMemberId: memberId, dueAt: due })
        .catch(() => reported.current.delete(key));
    }
  }, [teams, visible]);

  const first = rows[0];
  if (!visible || !first) return null;
  const date = first.due && new Date(first.due).toLocaleString(languageLocale(language), { dateStyle: 'long', timeStyle: 'short' });
  return <div className="github-deadline-notice" role="status" data-paused={!first.due || undefined}>
    <p><strong>{date ? t('confirmBy', { date }) : t('pausedIn', { team: first.name })}</strong>{' '}
      {date ? t('afterwards', { team: first.name }) : t('resume')}
      {rows.length > 1 && ' ' + t('alsoIn', { teams: rows.slice(1).map(row => row.name).join(', ') })}</p>
    <div>
      {identity && <button type="button" className="secondary-button" onClick={() => identity.open({ page: 'github' })}>{githubText(language)('connect')}</button>}
      <button type="button" className="text-button" onClick={() => {
        setLater(current);
        try { localStorage.setItem(storageKey, current); } catch { /* It then returns with the next start. */ }
      }}>{t('tomorrow')}</button>
    </div>
  </div>;
}

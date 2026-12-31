import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { DeviceManagerScope } from '../../shared/device-manager';
import { deputyTerms, type DeputyAssignment, type DeputyCommand, type DeputyPeriod, type DeviceDeputy } from '../../shared/team-manager-deputy';
import './team-manager-deputy.css';
import { failureText, isTransportOutage } from '../failure-text';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { deputyLabels } from './team-manager-deputy-language';

export function useTeamManagerDeputy({ workspaceId, projectId, memberId }: DeviceManagerScope, enabled: boolean) {
  const t = deputyLabels(useUiLanguage());
  const available = !!(enabled && memberId && typeof window.studio.teamManagerDeputy === 'function');
  const [record, setRecord] = useState<DeviceDeputy>();
  const [silent, setSilent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const saving = useRef(false);
  const reading = useRef(false);
  const load = useCallback(async () => {
    if (!available || saving.current || reading.current) return;
    reading.current = true;
    const call = ++generation.current;
    try {
      const current = await window.studio.teamManagerDeputy({ workspaceId, projectId, memberId });
      if (call === generation.current) { setRecord(current); setSilent(false); }
    } catch (reason) {
      if (call === generation.current) {
        // Silence confirms nothing and refuses nothing.
        if (isTransportOutage(failureText(reason))) setSilent(true);
        else setRecord(undefined);
      }
    }
    finally { if (call === generation.current) reading.current = false; }
  }, [workspaceId, projectId, memberId, available]);
  useLayoutEffect(() => {
    setRecord(undefined); setSilent(false); setNotice(''); setBusy(false);
    if (!available) return;
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = setInterval(refresh, 8_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer); generation.current++; saving.current = false; reading.current = false;
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load, available]);
  const last = available && record?.workspaceId === workspaceId && record.projectId === projectId &&
    record.memberId === memberId ? record : undefined;
  const current = silent ? undefined : last;
  const expiry = last?.assignment?.expiresAt;
  useLayoutEffect(() => {
    if (!expiry) return;
    const timer = setTimeout(() => { setRecord(undefined); void load(); }, Math.max(0, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [load, expiry]);
  const change = async (input: DeputyCommand) => {
    if (!current || saving.current || busy) return;
    const call = ++generation.current;
    reading.current = false;
    saving.current = true;
    setBusy(true); setNotice('');
    try {
      const next = await window.studio.changeTeamManagerDeputy(input);
      if (call === generation.current) setRecord(next);
    } catch {
      if (call === generation.current) {
        setRecord(undefined);
        setNotice(t('failed'));
      }
    } finally {
      if (call === generation.current) {
        saving.current = false;
        setBusy(false);
        void load();
      }
    }
  };
  const duty = last?.assignment;
  const onDuty = last?.acceptedHere && duty?.active && duty.deputyId === memberId && duty.expiresAt > Date.now() ? duty : undefined;
  return { current, acting: silent ? undefined : onDuty, change, busy, notice,
    /** The last substitution the team server confirmed, while it does not answer. It allows nothing, it only keeps open work in place. */
    unconfirmed: silent && onDuty ? last : undefined };
}

export function DeputyIdentity({ assignment }: { assignment: DeputyAssignment }) {
  const language = useUiLanguage();
  const t = deputyLabels(language);
  return <span className="manager-deputy-identity">
    <bdi>{assignment.deputyName}</bdi> {t(assignment.active ? 'active' : 'pending')} <bdi>{assignment.ownerName}</bdi>
    {' · '}{t('until')} <time dateTime={new Date(assignment.expiresAt).toISOString()}>
      {new Date(assignment.expiresAt).toLocaleString(languageLocale(language), { dateStyle: 'medium', timeStyle: 'short' })}
    </time>
  </span>;
}

export function TeamManagerDeputyPanel({ state, members, owner }: {
  state: ReturnType<typeof useTeamManagerDeputy>; members: TeamProjectMember[]; owner: boolean;
}) {
  const [choice, setChoice] = useState('');
  const t = deputyLabels(useUiLanguage());
  const [hours, setHours] = useState<DeputyPeriod>(24);
  const { current, busy, notice, change } = state;
  if (!current || (!owner && !current.assignment)) return notice ? <p role="alert">{notice}</p> : null;
  const { workspaceId, projectId, memberId, revision: expectedRevision, assignment } = current;
  const input = { workspaceId, projectId, memberId, expectedRevision };
  const candidates = members.filter(member => member.role === 'admin' && member.projectAccess === 'edit' &&
    member.canManageTask && member.canStartAgent && member.id !== memberId);
  const selected = candidates.find(item => item.id + '/' + item.roleRevision === choice);
  return <section className="manager-deputy" aria-label={t('title')}>
    {assignment ? <>
      {!current.acceptedHere && <strong><DeputyIdentity assignment={assignment} /></strong>}
      {owner ? <p>{t(assignment.active ? 'ownProfile' : 'waiting')}</p>
        : !current.acceptedHere && <p>{assignment.active && t('transfer') + ' '}{t('local')}</p>}
      <div>
        {!owner && !current.acceptedHere && <button type="button" className="secondary-button small" disabled={busy}
          onClick={() => void change({ ...input, action: 'accept', assignmentId: assignment.id })}>
          {t(assignment.active ? 'move' : 'accept')}</button>}
        <button type="button" className="text-button" disabled={busy}
          onClick={() => void change({ ...input, action: 'end', assignmentId: assignment.id })}>
          {t(owner ? 'revoke' : assignment.active ? 'end' : 'decline')}</button>
      </div>
    </> : <details>
      <summary>{t('heading')}</summary>
      <p>{t('rights')}</p>
      {!candidates.length ? <p>{t('none')}</p> : <div>
        <label>{t('person')}
          <select disabled={busy} value={selected ? choice : ''} onChange={event => setChoice(event.currentTarget.value)}>
            <option value="">{t('select')}</option>
            {candidates.map(person => <option key={person.id} value={person.id + '/' + person.roleRevision}>{person.displayName}</option>)}
          </select>
        </label>
        <label>{t('period')}
          <select disabled={busy} value={hours} onChange={event => setHours(Number(event.currentTarget.value) as DeputyPeriod)}>
            {deputyTerms.map(term => <option key={term} value={term}>{t(term === 24 ? 'day' : term === 72 ? 'three' : 'week')}</option>)}
          </select>
        </label>
        <button type="button" className="secondary-button small" disabled={!selected || busy}
          onClick={() => { if (selected) void change({ ...input, action: 'offer', deputyId: selected.id,
            expectedRoleRevision: selected.roleRevision, hours }); }}>{t('offer')}</button>
      </div>}
    </details>}
    {busy && <p role="status">{t('checking')}</p>}
    {notice && <p role="alert">{notice}</p>}
  </section>;
}

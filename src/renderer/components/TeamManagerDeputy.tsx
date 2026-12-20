import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { TeamProjectMember } from '../../main/team-remote-client';
import type { DeviceManagerScope } from '../../shared/device-manager';
import { deputyTerms, type DeputyAssignment, type DeputyCommand, type DeputyPeriod, type DeviceDeputy } from '../../shared/team-manager-deputy';
import './team-manager-deputy.css';

export function useTeamManagerDeputy({ workspaceId, projectId, memberId }: DeviceManagerScope, enabled: boolean) {
  const available = !!(enabled && memberId && typeof window.studio.teamManagerDeputy === 'function');
  const [record, setRecord] = useState<DeviceDeputy>();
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
      if (call === generation.current) setRecord(current);
    } catch { if (call === generation.current) setRecord(undefined); }
    finally { if (call === generation.current) reading.current = false; }
  }, [workspaceId, projectId, memberId, available]);
  useLayoutEffect(() => {
    setRecord(undefined); setNotice(''); setBusy(false);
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
  const current = available && record?.workspaceId === workspaceId && record.projectId === projectId &&
    record.memberId === memberId ? record : undefined;
  const expiry = current?.assignment?.expiresAt;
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
        setNotice('Die Vertretung ließ sich nicht bestätigen. Prüfe den aktuellen Stand und die Projektberechtigungen.');
      }
    } finally {
      if (call === generation.current) {
        saving.current = false;
        setBusy(false);
        void load();
      }
    }
  };
  const assignment = current?.assignment;
  const acting = current?.acceptedHere && assignment?.active && assignment.deputyId === memberId &&
    assignment.expiresAt > Date.now() ? assignment : undefined;
  return { current, acting, change, busy, notice };
}

export function DeputyIdentity({ assignment }: { assignment: DeputyAssignment }) {
  return <span className="manager-deputy-identity">
    <bdi>{assignment.deputyName}</bdi> {assignment.active ? 'vertritt' : 'als Vertretung für'} <bdi>{assignment.ownerName}</bdi>
    {' · bis '}<time dateTime={new Date(assignment.expiresAt).toISOString()}>
      {new Date(assignment.expiresAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}
    </time>
  </span>;
}

export function TeamManagerDeputyPanel({ state, members, owner }: {
  state: ReturnType<typeof useTeamManagerDeputy>; members: TeamProjectMember[]; owner: boolean;
}) {
  const [choice, setChoice] = useState('');
  const [hours, setHours] = useState<DeputyPeriod>(24);
  const { current, busy, notice, change } = state;
  if (!current || (!owner && !current.assignment)) return notice ? <p role="alert">{notice}</p> : null;
  const { workspaceId, projectId, memberId, revision: expectedRevision, assignment } = current;
  const input = { workspaceId, projectId, memberId, expectedRevision };
  const candidates = members.filter(member => member.role === 'admin' && member.projectAccess === 'edit' &&
    member.canManageTask && member.canStartAgent && member.id !== memberId);
  const selected = candidates.find(item => item.id + '/' + item.roleRevision === choice);
  return <section className="manager-deputy" aria-label="Projektvertretung">
    {assignment ? <>
      {!current.acceptedHere && <strong><DeputyIdentity assignment={assignment} /></strong>}
      {owner ? <p>{assignment.active ? 'Die Vertretung nutzt ihr eigenes Profil.' : 'Die Annahme durch die Vertretung steht aus.'}</p>
        : !current.acceptedHere && <p>{assignment.active && 'Die Vertretung wechselt auf dieses Gerät. '}
          Wähle nach der Annahme dein eigenes Codex-Profil. Du bestätigst jede Anfrage einzeln.</p>}
      <div>
        {!owner && !current.acceptedHere && <button type="button" className="secondary-button small" disabled={busy}
          onClick={() => void change({ ...input, action: 'accept', assignmentId: assignment.id })}>
          {assignment.active ? 'Auf dieses Gerät wechseln' : 'Auf diesem Gerät annehmen'}</button>}
        <button type="button" className="text-button" disabled={busy}
          onClick={() => void change({ ...input, action: 'end', assignmentId: assignment.id })}>
          {owner ? 'Vertretung widerrufen' : assignment.active ? 'Vertretung beenden' : 'Ablehnen'}</button>
      </div>
    </> : <details>
      <summary>Vertretung für dieses Projekt</summary>
      <p>Ein Admin kann auf dem eigenen Gerät beraten. Die Person muss annehmen und erhält keine neuen Projektrechte.</p>
      {!candidates.length ? <p>Es gibt keinen Admin mit Bearbeitungs- und Agentenrechten in diesem Projekt.</p> : <div>
        <label>Vertretung
          <select disabled={busy} value={selected ? choice : ''} onChange={event => setChoice(event.currentTarget.value)}>
            <option value="">Person wählen</option>
            {candidates.map(person => <option key={person.id} value={person.id + '/' + person.roleRevision}>{person.displayName}</option>)}
          </select>
        </label>
        <label>Dauer ab jetzt
          <select disabled={busy} value={hours} onChange={event => setHours(Number(event.currentTarget.value) as DeputyPeriod)}>
            {deputyTerms.map(term => <option key={term} value={term}>{term === 24 ? '24 Stunden' : term / 24 + ' Tage'}</option>)}
          </select>
        </label>
        <button type="button" className="secondary-button small" disabled={!selected || busy}
          onClick={() => { if (selected) void change({ ...input, action: 'offer', deputyId: selected.id,
            expectedRoleRevision: selected.roleRevision, hours }); }}>Vertretung anbieten</button>
      </div>}
    </details>}
    {busy && <p role="status">Projektzugriff wird geprüft …</p>}
    {notice && <p role="alert">{notice}</p>}
  </section>;
}

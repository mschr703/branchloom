import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronRight, Square } from 'lucide-react';
import type { AgentPreset } from '../../shared/types';
import { REPAIR_MINUTES, type RepairScope, type RepairView } from '../../shared/team-repair';
import { AgentIdentity } from './AgentIdentity';
import { useJointText, type JointPhrase } from './joint-phrases-language';
import './team-repair.css';

type Props = RepairScope & {
  groupId: string; profile?: AgentPreset; offline: boolean; disabled: boolean;
  onOpenCard: (id: string) => void; hasCheckout: boolean;
};
const localPhase = {
  waiting: 'Wartet auf beide Ergebnisse', running: 'Korrektur läuft auf diesem Gerät', stopped: 'Lokal gestoppt',
  reporting: 'Bestätigung läuft', stopping: 'Stopp angefordert', review: 'Manuell prüfen', unconfirmed: 'Rückmeldung ausstehend', corrected: 'Korrigiert', verified: 'Keine Korrektur nötig',
} as const satisfies Record<string, JointPhrase>;
const phase = {
  off: 'Aus', ready: 'Freigegeben', revoked: 'Freigabe entzogen', expired: 'Abgelaufen', stale: 'Stand geändert',
  stopping: 'Stopp angefordert', stopped: 'Ohne Übernahme beendet', corrected: 'Korrektur gemeldet', running: 'In Arbeit', spent: 'Freigabe verbraucht',
} as const satisfies Record<string, JointPhrase>;
const time = { hour: '2-digit', minute: '2-digit' } as const;

export function TeamRepairControl(props: Props) {
  if (typeof window.studio?.teamRepairView !== 'function') return null;
  return <Control key={[props.workspaceId, props.memberId, props.projectId, props.cardId, props.groupId].join('/')} {...props} />;
}

function Control({ workspaceId, memberId, projectId, cardId, groupId, profile, offline, disabled, hasCheckout, onOpenCard }: Props) {
  const t = useJointText();
  const scope = useMemo(() => ({ workspaceId, memberId, projectId, cardId }), [workspaceId, memberId, projectId, cardId]);
  const [view, setView] = useState<RepairView | null>(null);
  const [minutes, setMinutes] = useState(5);
  const [review, setReview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<JointPhrase | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    if (offline) return;
    const token = ++generation.current;
    try {
      const data = await window.studio.teamRepairView(scope);
      if (token === generation.current) { setView(data); setUnavailable(false); }
    } catch { if (token === generation.current) setUnavailable(true); }
  }, [scope, offline]);
  useEffect(() => {
    if (saving || offline) return;
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 7_000);
    return () => { ++generation.current; clearInterval(timer); };
  }, [refresh, saving, offline]);

  const status = view?.status;
  const activity = view?.activity;
  if (!status || status.groupId !== groupId) return null;
  const { check, revision, seal, permitId, localSourceId, phase: state } = status;
  const local = activity?.phase === 'waiting' || activity?.phase === 'running';
  const finishing = state === 'stopping' || activity?.phase === 'reporting' || activity?.phase === 'stopping';
  const stopped = offline || unavailable;
  const ready = state === 'ready';
  const ownerCanStop = status.canManage && (ready || state === 'running');
  const records = check.recordsCardId === cardId;
  const canArm = ready && localSourceId && !local && records && ['pending','mismatch'].includes(status.finding);
  const codex = profile?.enabled && profile.kind === 'codex' &&
    profile.args.every(arg => ['--ignore-user-config','--skip-git-repo-check'].includes(arg));
  const offer = status.canManage && !ownerCanStop && !local && !finishing && state !== 'corrected';
  const reviewKey = JSON.stringify([permitId, localSourceId, profile]);
  const withCodex = Boolean(codex && reviewKey === review);
  const label = stopped ? t('Stand unbestätigt') : activity && (local || !['revoked','expired','stale'].includes(state))
    ? t(localPhase[activity.phase]) : t(phase[state]);
  const until = local ? activity.expiresAt : ready || state === 'running' ? status.expiresAt : null;
  async function act(action: 'permit' | 'revoke' | 'start' | 'stop') {
    if (saving || (action !== 'stop' && stopped)) return;
    setSaving(true); setError(null); generation.current++;
    try {
      if (action === 'stop' && permitId) {
        if (!await window.studio.cancelTeamRepair({ ...scope, permitId })) {
          setError('Der Stopp ist nicht bestätigt. Prüfe den neuesten Laufstatus.');
          return;
        }
        setView(old => old?.activity ? { ...old, activity: { ...old.activity, phase: 'stopping' } } : old);
      } else if (action === 'permit' || action === 'revoke') {
        setView(await window.studio.setTeamRepairWindow({ ...scope, groupId, revision, seal, previousId: permitId,
          action, ...(action === 'permit' ? { minutes } : {}) }));
      } else if (action === 'start' && localSourceId && permitId) {
        setView(await window.studio.authorizeTeamRepair({ ...scope, groupId, revision, sourceId: localSourceId,
          permitId, minutes, agentId: withCodex && profile ? profile.id : null,
          ...(withCodex && profile ? { profile: { id: profile.id, name: profile.name, model: profile.model,
            command: profile.command, args: profile.args } } : {}) }));
      }
    } catch { setError('Aktion nicht bestätigt. Prüfe den aktuellen Lauf, die Freigabe und dein Codex-Profil.'); }
    finally { setSaving(false); }
  }
  return <details className="team-repair">
    <summary><ChevronRight size={14} aria-hidden="true" />{t('Automatische Nacharbeit')}
      <span role="status">{until && !stopped ? t('{0} bis {1}', label, t.date(until, time)) : label}</span></summary>
    <div>
      {stopped ? <p>{t('Der Server ist nicht erreichbar. Eine lokale Freigabe kannst du weiterhin stoppen.')}</p> : <>
        <p>{t.rich('Bei gemischten Datentypen in {0} kann Branchloom einmalig „0“ in 0 oder „true“ in true umwandeln. Das Ergebnis landet in einer neuen Arbeitskopie.', <bdi>{check.recordsFile}</bdi>)}</p>
        {state === 'corrected' && status.correctionId && status.peerId && <p>
          {activity?.changedValues ? `${t('{0} {0|Wert|Werte} korrigiert.', activity.changedValues)} ` : ''}{t('Neuer Lauf #{0}', status.correctionId.slice(0, 8))} · {t('unveränderter Beitrag #{0}. Prüfe das gemeinsame Ergebnis vor der Übernahme.', status.peerId.slice(0, 8))}</p>}
        {(activity?.phase === 'review' || status.finding === 'manual') && <p>
          {t('Prüfe fehlende Felder, leere Werte und weitere Änderungen. Es gibt keinen automatischen zweiten Versuch.')}</p>}
        {offer && <p>{t('Als Owner erlaubst du einen Versuch für dieses Kartenpaar. Die Person mit den Datensätzen entscheidet auf ihrem Gerät über den Start.')}</p>}
        {ready && !records && <button className="text-button" type="button" onClick={() => onOpenCard(check.recordsCardId)}>
          {t('Zur Datenkarte')} <ArrowUpRight size={14} aria-hidden="true" /></button>}
        {ready && records && !localSourceId && <p>{t('Der Start ist nur auf dem Gerät des letzten Datensatzlaufs möglich.')}</p>}
        {canArm && (hasCheckout ? <>
          {codex && profile && <label className="repair-model">
            <input type="checkbox" checked={withCodex} onChange={event => setReview(event.target.checked ? reviewKey : null)}
              disabled={disabled || saving} />{t('Zusätzlich prüfen lassen')} <AgentIdentity agent={profile} /></label>}
          <p>{withCodex ? t('Eine Anfrage an das Modell im Profil übermittelt nur Datentypen und Anzahlen. Dafür kann Kontingent anfallen.')
            : t('Die Korrektur läuft lokal ohne Modellaufruf.')} {t('Die Datei wird nicht geteilt. Die Freigabe endet spätestens beim Beenden der App.')}</p>
        </> : <p>{t('Richte unten die Git-Basis ein.')}</p>)}
      </>}
      <div className="team-repair-actions">
        {!stopped && (offer || (canArm && hasCheckout)) && <label>{t('Zeitlimit')}
          <select value={minutes} onChange={event => setMinutes(Number(event.target.value))} disabled={disabled || saving}>
            {REPAIR_MINUTES.map(m => <option value={m} key={m}>{t('{0} Min.', m)}</option>)}
          </select></label>}
        {offer && !stopped && <button type="button" className="secondary-button small" disabled={saving || disabled}
          onClick={() => void act('permit')}>{t('Einmal freigeben')}</button>}
        {!stopped && canArm && hasCheckout && <button type="button" className="secondary-button small"
          disabled={saving || disabled} onClick={() => void act('start')}>{t('Auf diesem Gerät erlauben')}</button>}
        {local && <button type="button" className="text-button" disabled={saving} onClick={() => void act('stop')}>
          <Square size={13} aria-hidden="true" /> {t('Nacharbeit stoppen')}</button>}
        {!stopped && ownerCanStop && !finishing && <button type="button" className="text-button" disabled={saving}
          onClick={() => void act('revoke')}>{t('Freigabe entziehen')}</button>}
      </div>
      {error && <p role="alert">{t(error)}</p>}
    </div>
  </details>;
}

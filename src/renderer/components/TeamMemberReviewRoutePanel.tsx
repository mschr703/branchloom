import { useEffect, useId, useState } from 'react';
import type { TeamMemberReviewRoute, TeamMemberReviewScope } from '../../shared/team-member-review-route';
import { useTeamWorkText, type TeamWorkPhrase } from './team-work-phrases-language';
import './team-member-review-route.css';

type Props = TeamMemberReviewScope & { offline?: boolean };

function ReviewRoute({ workspaceId, projectId, memberId, offline }: Props) {
  const t = useTeamWorkText();
  const [route, setRoute] = useState<TeamMemberReviewRoute | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<TeamWorkPhrase | ''>('');
  const [reload, setReload] = useState(0);
  const explanation = useId();
  useEffect(() => {
    if (offline) return;
    let active = true;
    void window.studio.teamMemberReviewRoute({ workspaceId, projectId, memberId }).then(result => {
      if (active) setRoute(result);
    }).catch(reason => {
      if (active) setError(/HTTP (404|405|501)/.test(String(reason))
        ? 'Für diese Regel braucht der Teamserver ein Update.'
        : 'Die Review-Regel konnte nicht geladen werden. Prüfe Verbindung und Owner-Rechte.');
    });
    return () => { active = false; };
  }, [workspaceId, projectId, memberId, offline, reload]);

  async function toggle() {
    if (!route || saving || offline || (!route.enabled && !route.columns)) return;
    setSaving(true);
    try {
      setRoute(await window.studio.saveTeamMemberReviewRoute({ workspaceId, projectId, memberId,
        expectedRevision: route.revision, enabled: !route.enabled, columns: route.enabled ? null : route.columns }));
    } catch {
      setRoute(null);
      setError('Der Teamserver hat die Änderung nicht bestätigt. Lade die Regel neu, um den aktuellen Stand zu prüfen.');
    } finally { setSaving(false); }
  }

  const label = offline ? t('Offline') : error ? t('Unbekannt') : saving ? t('Wird gespeichert …') : !route ? t('Wird geladen …')
    : !route.enabled ? t('Aus') : route.columns ? t('Aktiv') : t('Blockiert');
  return <details className="team-member-review-route">
    <summary>{t('Automatisch von „Executing“ nach „Review“')} <span role="status">{label}</span></summary>
    <div id={explanation}>
      <p>{t('Die Regel gilt für neue Mitgliederläufe in diesem Projekt. Das Gerät muss den Start, einen erfolgreichen Abschluss und Dateiänderungen melden.')}</p>
      <p>{t('Für Einzelkarten braucht das Mitglied die Aufgabensteuerung. Bei einer von dir bestätigten Feldprüfung erlaubst du dem Teamserver, beide Karten nach bestandener Prüfung gemeinsam zu verschieben. Dafür reicht das Startrecht der Mitglieder.')}</p>
      <p>{t('Es startet kein weiterer Agent. Abnahme und Zusammenführen bleiben manuell.')}</p>
    </div>
    {offline && <p>{t('Verbinde dich mit dem Teamserver, um die Regel zu prüfen.')}</p>}
    {route && !route.columns && <p role="alert">{t('Prüfe die Spalten. „Executing“ und „Review“ müssen in dieser Reihenfolge jeweils einmal und ohne Autostart vorhanden sein. Nach „Review“ muss eine weitere Spalte folgen.')}{route.enabled && ` ${t('Bei geänderten Spalten die Regel neu einrichten.')}`}</p>}
    {error && <p role="alert">{t(error)}</p>}
    {route && (route.enabled || route.columns) && <button className="text-button" type="button" disabled={saving}
      aria-describedby={explanation} onClick={() => void toggle()}>
      {route.enabled ? t('Review-Regel ausschalten') : t('Review-Regel einschalten')}
    </button>}
    {(error || (route && !route.columns)) && <button className="text-button" type="button" disabled={saving}
      onClick={() => { setError(''); setRoute(null); setReload(n => n + 1); }}>{t('Regel neu laden')}</button>}
  </details>;
}

/** Reset on project, account and connection changes, including while a request is in flight. */
export function TeamMemberReviewRoutePanel(props: Props) {
  if (typeof window.studio.teamMemberReviewRoute !== 'function' || typeof window.studio.saveTeamMemberReviewRoute !== 'function') return null;
  return <ReviewRoute key={[props.workspaceId, props.projectId, props.memberId, props.offline].join('/')} {...props} />;
}

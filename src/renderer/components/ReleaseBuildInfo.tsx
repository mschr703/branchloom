import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import type { ReleaseUpdateState } from '../../shared/release-update';
import type { LanguagePreference } from '../language';
import type { SharedProjectTarget } from '../use-team-projects';
import { TeamReleaseInfo } from './TeamReleaseInfo';
import './release-update.css';

declare const __BRANCHLOOM_CORE_REVISION__: string | null;

export function ReleaseBuildInfo({ language, team }: { language: LanguagePreference; team?: SharedProjectTarget }) {
  const en = language === 'en';
  const [release, setRelease] = useState<ReleaseUpdateState>();
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const revision = typeof __BRANCHLOOM_CORE_REVISION__ === 'string' && /^[a-f0-9]{40}$/.test(__BRANCHLOOM_CORE_REVISION__)
    ? __BRANCHLOOM_CORE_REVISION__ : null;

  useEffect(() => {
    let active = true;
    // The local updater snapshot supplies the app version independently of the Git revision.
    void window.studio?.releaseUpdateState?.().then(state => { if (active) setRelease(state); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  async function copyRevision() {
    if (!revision) return;
    try { await navigator.clipboard.writeText(revision); setCopy('copied'); }
    catch { setCopy('failed'); }
  }

  return <>
    <dl className="release-build-info">
      {release?.currentVersion && <div>
        <dt>{en ? 'App version' : 'App-Version'}</dt>
        <dd>{release.currentVersion}</dd>
      </div>}
      <div>
        <dt>{en ? 'Core revision' : 'Kernstand'}</dt>
        <dd>{revision ? <>
          <code title={revision}>{copy === 'failed' ? revision : revision.slice(0, 12) + '…'}</code>
          <button type="button" className="text-button" onClick={() => void copyRevision()}>
            <Copy size={14} aria-hidden="true" />{en ? 'Copy full SHA' : 'Vollständige SHA kopieren'}
          </button>
          <span role="status">{copy === 'copied' ? en ? 'Copied' : 'Kopiert'
            : copy === 'failed' ? en ? 'Select the SHA and copy it manually.' : 'Markiere die SHA und kopiere sie manuell.' : ''}</span>
        </> : en ? 'Public commit could not be verified.' : 'Öffentlicher Commit nicht bestätigt.'}</dd>
      </div>
      {team?.expectedMemberId && typeof window.studio?.cloudCoreInfo === 'function' && <TeamReleaseInfo
        key={JSON.stringify([team.workspaceId, team.projectId, team.expectedMemberId])}
        workspaceId={team.workspaceId} expectedMemberId={team.expectedMemberId} revision={revision} en={en} />}
    </dl>
    {release && release.phase !== 'unsupported' && <p className="app-settings-update-note">{en
      ? 'The installed Windows app checks published GitHub releases. You choose when to install an available update.'
      : 'Die installierte Windows-App prüft veröffentlichte GitHub-Releases. Du entscheidest, wann du ein verfügbares Update installierst.'}</p>}
    <p className="app-settings-update-note">{en
      ? 'To update a portable package, close Branchloom, extract the new package into a separate folder and start it there. If you run from source, rebuild the app after updating the code.'
      : 'Portable Pakete aktualisierst du manuell. Schließe Branchloom, entpacke das neue Paket in einen eigenen Ordner und starte es dort. Wenn du aus dem Quellcode startest, baue die App nach dem Aktualisieren neu.'}</p>
  </>;
}

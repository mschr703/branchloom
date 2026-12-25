import { useEffect, useState } from 'react';
import { Copy, Info } from 'lucide-react';
import type { ReleaseUpdateState } from '../../shared/release-update';
import type { LanguagePreference } from '../language';
import type { SharedProjectTarget } from '../use-team-projects';
import { SettingGroup } from './SettingRows';
import { TeamReleaseInfo } from './TeamReleaseInfo';
import { WhatsNewButton } from './WhatsNew';
import { releaseCopy } from './release-language';
import './release-update.css';

declare const __BRANCHLOOM_CORE_REVISION__: string | null;

export function ReleaseBuildInfo({ language, team }: { language: LanguagePreference; team?: SharedProjectTarget }) {
  const t = releaseCopy[language];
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

  // Whoever put the update off still finds it here.
  const newer = release && release.phase !== 'unsupported' && release.availableVersion;
  return <SettingGroup icon={Info} title="Branchloom" hint={newer ? t.available.replace('{version}', newer) : undefined} className="app-info-version">
    <dl className="release-build-info">
      {release?.currentVersion && <div>
        <dt>{t.appVersion}</dt>
        <dd>{release.currentVersion}<WhatsNewButton version={release.currentVersion} language={language} /></dd>
      </div>}
      <div>
        <dt>{t.revision}</dt>
        <dd>{revision ? <>
          <code title={revision}>{copy === 'failed' ? revision : revision.slice(0, 12) + '…'}</code>
          <button type="button" className="text-button" onClick={() => void copyRevision()}>
            <Copy size={14} aria-hidden="true" />{t.copySha}
          </button>
          <span role="status">{copy === 'copied' ? t.copied
            : copy === 'failed' ? t.copyError : ''}</span>
        </> : t.unverified}</dd>
      </div>
      {team?.expectedMemberId && typeof window.studio?.cloudCoreInfo === 'function' && <TeamReleaseInfo
        key={JSON.stringify([team.workspaceId, team.projectId, team.expectedMemberId])}
        workspaceId={team.workspaceId} expectedMemberId={team.expectedMemberId} revision={revision} language={language} />}
    </dl>
    {release && release.phase !== 'unsupported' && <p className="app-settings-update-note">{t.installedHint}</p>}
    <p className="app-settings-update-note">{t.portableHint}</p>
  </SettingGroup>;
}

import { useState } from 'react';
import { ArrowUpRight, HardDrive, LifeBuoy, Scale } from 'lucide-react';
import type { CommunityPage } from '../../shared/community-page';
import type { LanguagePreference } from '../language';
import type { SharedProjectTarget } from '../use-team-projects';
import { appInfoText } from './app-info-language';
import { ReleaseBuildInfo } from './ReleaseBuildInfo';
import { SettingGroup, SettingRow } from './SettingRows';

/** What the app is, where work is stored and where to ask. The links leave the app, so each one says where it leads. */
export function AppInfo({ language, team }: { language: LanguagePreference; team?: SharedProjectTarget }) {
  const t = appInfoText(language);
  const [failed, setFailed] = useState<CommunityPage | null>(null);
  async function visit(page: CommunityPage) {
    setFailed(null);
    try { await window.studio.openCommunityPage(page); }
    catch { setFailed(page); }
  }
  const link = (page: CommunityPage, label: string, hint: string) => <SettingRow label={label} hint={hint} key={page}>
    <button type="button" className="secondary-button" data-page={page} aria-label={`${label}: ${t('open')}`} onClick={() => void visit(page)}>
      {t('open')} <ArrowUpRight size={15} aria-hidden="true" /></button></SettingRow>;
  const place = (label: string, hint: string, where: string) => <SettingRow label={label} hint={hint}><span className="app-info-place">{where}</span></SettingRow>;
  const refused = (...pages: CommunityPage[]) => failed && pages.includes(failed) && <p role="alert">{t('failed')}</p>;

  return <>
    <ReleaseBuildInfo language={language} team={team} />
    <SettingGroup icon={LifeBuoy} title={t('help')} className="app-info-help">
      {link('guide', t('guide'), t('guideHint'))}
      {link('issues', t('issues'), t('issuesHint'))}
      {link('discord', t('discord'), t('discordHint'))}
      {refused('guide', 'issues', 'discord')}
    </SettingGroup>
    <SettingGroup icon={HardDrive} title={t('storage')} className="app-info-storage">
      {place(t('own'), t('ownHint'), t('ownPlace'))}
      {place(t('shared'), t('sharedHint'), t('sharedPlace'))}
      {place(t('agents'), t('agentsHint'), t('agentsPlace'))}
    </SettingGroup>
    <SettingGroup icon={Scale} title={t('license')} className="app-info-license">
      {link('license', 'PolyForm Noncommercial 1.0.0', t('licenseHint'))}
      {link('software', t('software'), t('softwareHint'))}
      {refused('license', 'software')}
    </SettingGroup>
  </>;
}

import type { ReactNode } from 'react';
import { FlaskConical } from 'lucide-react';
import type { DesignCheckSettings, DesignCheckSettingsView } from '../../shared/design-check';
import { TestSteps, useTestSteps } from './CardTestResult';
import { reviewerName } from './DesignReviewResult';
import { useCardTestText } from './card-test-language';
import { useDesignReviewText } from './design-review-language';
import { SettingGroup, SettingSelect, SettingSwitch } from './SettingRows';

const when = { any: 'Bei Fehlschlag oder viel neuem Code ohne Test', failed: 'Nur bei Fehlschlag', off: 'Aus' } as const satisfies Record<DesignCheckSettings['testReview'], string>;

/** The test runs code the agents wrote. What is shown here is exactly what gets approved. */
export function CardTestSettings({ view, busy, status, error, choose, save, look, assign }: {
  view: DesignCheckSettingsView; busy: boolean; status: ReactNode; error: ReactNode;
  choose: (script: string) => void;
  save: (tests: string) => void;
  look: (when: DesignCheckSettings['testReview']) => void;
  /** Null follows the design reviewer. */
  assign: (agentId: string | null) => void;
}) {
  const t = useCardTestText();
  const r = useDesignReviewText();
  const steps = useTestSteps();
  const { tests: { state, script, command, scripts }, settings: { testReview }, reviewers, reviewer, testReviewer, ownTestReviewer } = view;
  const names = script && !scripts.includes(script) ? [...scripts, script] : scripts;
  return <SettingGroup icon={FlaskConical} title={t('Test nach der Arbeit')} hint={t('Läuft ohne KI-Modell in einer Kopie der Karte.')} className="card-test-settings" action={status}>
    {error}
    {names.length ? <SettingSelect name="script" label={t('Testbefehl')} hint={t('Gilt auch für die Warteschlange und das Übernehmen.')} value={script ?? ''} disabled={busy} onChange={choose}
      options={[['', t('Kein Test')], ...names.map(name => [name, name] as const)]} />
      : <p>{t('Dafür braucht das Projekt einen Befehl in seiner package.json, zum Beispiel „test“.')}</p>}
    {script && !command && <p>{t('Diesen Befehl gibt es in der package.json nicht mehr.')}</p>}
    {command && (state === 'changed' ? <div className="setting-more">
      <p>{t('Der Testbefehl hat sich geändert. Von selbst läuft er erst, wenn du ihn neu freigibst.')}</p><TestSteps command={command} />
      <div className="setting-actions"><button type="button" className="secondary-button small" disabled={busy} onClick={() => save(command.fingerprint)}>{t('Neu freigeben')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => save('off')}>{t('Nicht mehr von selbst')}</button></div>
    </div> : <SettingSwitch name="tests" label={t('Nach Änderungen am Code von selbst ausführen')} hint={steps(command)} checked={state === 'on'} disabled={busy} onChange={on => save(on ? command.fingerprint : 'off')} />)}
    {reviewers.length > 0 && <SettingSelect name="testReview" label={t('Testprüfung')} hint={t('Ein Agent sucht die Ursache oder nennt fehlende Tests.')} value={testReview} disabled={busy} onChange={look}
      options={(Object.keys(when) as (keyof typeof when)[]).map(item => [item, t(when[item])] as const)} />}
    {reviewers.length > 0 && testReview !== 'off' && <SettingSelect name="testReviewer" label={t('Wer die Tests prüft')} value={(ownTestReviewer && testReviewer?.id) || ''} disabled={busy} onChange={agentId => assign(agentId || null)}
      hint={testReviewer && t('Karten mit dem Prüfer „Funktion“ werden immer geprüft.')}
      options={[['', t('Wie bei der Designprüfung: {0}', reviewer?.name ?? r('Noch niemand'))], ...reviewers.map(item => [item.id, reviewerName(item)] as const)]} />}
  </SettingGroup>;
}

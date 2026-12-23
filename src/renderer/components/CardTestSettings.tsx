import { useId, type ReactNode } from 'react';
import type { DesignCheckSettings, DesignCheckSettingsView } from '../../shared/design-check';
import { TestSteps } from './CardTestResult';
import { reviewerName } from './DesignReviewResult';
import { useCardTestText } from './card-test-language';
import { useDesignCheckText } from './design-check-language';
import { useDesignReviewText } from './design-review-language';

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
  const d = useDesignCheckText();
  const r = useDesignReviewText();
  const id = useId();
  const { tests: { state, script, command, scripts }, settings: { testReview }, reviewers, reviewer, testReviewer, ownTestReviewer } = view;
  const names = script && !scripts.includes(script) ? [...scripts, script] : scripts;
  return <section className="design-check-settings card-test-settings" aria-labelledby={id} aria-busy={busy || undefined}>
    <header><h3 id={id}>{t('Test nach der Arbeit')}</h3>{status}</header>
    <p>{t('Der Test läuft ohne KI-Modell in einer Kopie der Karte auf diesem Gerät. Was er dort schreibt, kommt nicht in die Karte.')}</p>
    {error}
    {names.length ? <label className="design-check-mode">{t('Testbefehl')}
      <select name="script" value={script ?? ''} disabled={busy} onChange={event => choose(event.currentTarget.value)}>
        <option value="">{t('Kein Test')}</option>{names.map(name => <option key={name} value={name}>{name}</option>)}</select>
      <small>{t('Dieselbe Wahl gilt für die Warteschlange und die Übernahme in Git.')}</small></label>
      : <p>{t('Dafür braucht das Projekt einen Befehl in seiner package.json, zum Beispiel „test“.')}</p>}
    {script && !command && <p>{t('Diesen Befehl gibt es in der package.json nicht mehr.')}</p>}
    {command && <div className="design-check-pages">
      {state === 'changed' ? <p>{t('Der Testbefehl ist ein anderer als der freigegebene. Bis zu einer neuen Freigabe läuft kein Test von selbst.')}</p>
        : <label><input type="checkbox" name="tests" checked={state === 'on'} disabled={busy} onChange={event => save(event.currentTarget.checked ? command.fingerprint : 'off')} />
          {t('Nach Änderungen am Code von selbst ausführen')}</label>}
      <TestSteps command={command} />
      {state === 'changed' && <div className="design-check-actions"><button type="button" className="secondary-button small" disabled={busy} onClick={() => save(command.fingerprint)}>{t('Neu freigeben')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => save('off')}>{t('Nicht mehr von selbst')}</button></div>}
    </div>}
    {reviewers.length > 0 && <>
      <label className="design-check-mode">{t('Testprüfung')}
        <select name="testReview" value={testReview} disabled={busy} onChange={event => look(event.currentTarget.value as DesignCheckSettings['testReview'])}>
          {(Object.keys(when) as (keyof typeof when)[]).map(item => <option key={item} value={item}>{t(when[item])}</option>)}</select></label>
      {testReview !== 'off' && <>
        <p>{t('Der Prüfer liest die Änderung und die Ausgabe des Tests und nennt die Ursache oder fehlende Tests. Er kann nichts ändern.')}</p>
        <label className="design-check-mode">{t('Wer die Tests prüft')}
          <select name="testReviewer" value={ownTestReviewer ? testReviewer?.id : ''} disabled={busy} onChange={event => assign(event.currentTarget.value || null)}>
            <option value="">{t('Wie bei der Designprüfung: {0}', reviewer?.name ?? r('Noch niemand'))}</option>
            {reviewers.map(item => <option key={item.id} value={item.id}>{reviewerName(item)}</option>)}</select></label>
        <p>{testReviewer ? t('Karten mit dem Prüfer „Funktion“ werden immer geprüft. Jede Prüfung zählt als laufender Agent.') : d('Von selbst startet erst etwas, wenn du gewählt hast, wer prüft.')}</p>
      </>}
    </>}
  </section>;
}

import { useId, type ReactNode } from 'react';
import type { TestApproval } from '../../shared/card-test';
import { TestSteps } from './CardTestResult';
import { useCardTestText } from './card-test-language';

/** The test runs code the agents wrote. What is shown here is exactly what gets approved. */
export function CardTestSettings({ tests: { state, script, command, scripts }, busy, status, error, choose, save }: {
  tests: TestApproval; busy: boolean; status: ReactNode; error: ReactNode;
  choose: (script: string) => void;
  save: (tests: string) => void;
}) {
  const t = useCardTestText();
  const id = useId();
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
  </section>;
}

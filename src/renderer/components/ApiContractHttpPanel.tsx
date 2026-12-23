import { useEffect, useState } from 'react';
import type { ApiContractLiveCheck, ApiContractMockState, ApiContractVersion } from '../../shared/api-contract';
import { failureText } from '../failure-text';
import { ApiContractMismatchRow } from './ApiContractMismatchRow';
import { useTaskToolText } from './task-tool-phrases-language';

interface Props { projectId: string; contract: ApiContractVersion }

export function ApiContractHttpPanel({ projectId, contract }: Props) {
  const t = useTaskToolText();
  const [mock, setMock] = useState<ApiContractMockState | null>(null);
  const [checks, setChecks] = useState<ApiContractLiveCheck[]>([]);
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:3000');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setMock(null); setChecks([]); setError('');
    void Promise.all([window.studio.apiContractMockState(projectId), window.studio.apiContractLiveChecks(projectId)])
      .then(([state, history]) => { if (live) { setMock(state); setChecks(history); } })
      .catch((reason: unknown) => { if (live) setError(failureText(reason)); });
    return () => { live = false; };
  }, [projectId, contract.revision]);

  async function start() {
    setPending(true); setError('');
    try { setMock(await window.studio.startApiContractMock({ projectId, revision: contract.revision })); }
    catch (reason) { setError(failureText(reason)); }
    finally { setPending(false); }
  }
  async function stop() {
    setPending(true); setError('');
    try { setMock(await window.studio.stopApiContractMock(projectId)); }
    catch (reason) { setError(failureText(reason)); }
    finally { setPending(false); }
  }
  async function check() {
    setPending(true); setError('');
    try {
      await window.studio.checkApiContractEndpoint({ projectId, revision: contract.revision, baseUrl: baseUrl.trim() });
      setChecks(await window.studio.apiContractLiveChecks(projectId));
    } catch (reason) { setError(failureText(reason)); }
    finally { setPending(false); }
  }
  const newest = checks[0];
  return <div className="api-contract__section api-contract__http" aria-label={t('Lokaler API-Mock und Endpoint-Prüfung')}>
    <h4>{t('Lokaler Mock und Endpoint-Prüfung')}</h4>
    <p>{t('Der Mock liefert synthetische Beispiele dieser Revision auf 127.0.0.1. Die Live-Prüfung ruft nach deinem Klick nur eine lokale Adresse ab. Antwortinhalte werden nicht gespeichert.')}</p>
    <div className="api-contract__http-row"><div><strong>{t('Beispielserver')}</strong><small>{mock?.running ? mock.current ? `${t('Läuft')} · ${t('Revision {0}', mock.revision ?? '')}` : t('Veraltete Mock-Revision') : t('Aus')}</small></div>
      {mock?.running ? <button type="button" disabled={pending} onClick={() => void stop()}>{t('Mock stoppen')}</button>
        : <button type="button" disabled={pending} onClick={() => void start()}>{t('Mock starten')}</button>}
    </div>
    {mock?.running && mock.url ? <p className="api-contract__http-address">GET <code>{mock.url}</code> · {t('Fehlerbeispiel')} <code>{mock.errorUrl}</code> <button type="button" disabled={pending} onClick={() => setBaseUrl(new URL(mock.url!).origin)}>{t('Adresse für Check übernehmen')}</button></p> : null}
    <div className="api-contract__http-check"><label>{t('Lokaler Server (Port)')}
      <input aria-label={t('Lokaler API-Server')} value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://127.0.0.1:3000" />
    </label><button type="button" disabled={pending || !baseUrl.trim()} onClick={() => void check()}>{t('Endpoint jetzt prüfen')}</button></div>
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
    {newest ? <div className="api-contract__http-result" role="status"><strong>{newest.current ? newest.valid ? t('Lokale Antwort erfüllt Revision {0}', newest.revision) : t('Abweichung bei Revision {0}', newest.revision) : `${t('Alter Prüfstand')} · ${t('Revision {0}', newest.revision)}`}</strong>
      <small>{t.date(newest.checkedAt)} · {newest.status === null ? t('Keine HTTP-Antwort') : `HTTP ${newest.status}`} · {newest.url}</small>
      {newest.mismatches.map((item, index) => <ApiContractMismatchRow key={`${item.path}-${index}`} item={item} />)}
    </div> : null}
    {checks.length > 1 ? <details className="api-contract__history"><summary>{t('Frühere Endpoint-Prüfungen')} · {checks.length - 1}</summary>{checks.slice(1).map((item) => <p key={item.id}>{t('Revision {0}', item.revision)}{item.current ? '' : ` · ${t('veraltet')}`} · {t.date(item.checkedAt)} · {item.status === null ? t('keine Antwort') : `HTTP ${item.status}`} · {item.valid ? t('Antwort passend') : t('{0} Abweichung(en)', item.mismatches.length)}</p>)}</details> : null}
  </div>;
}

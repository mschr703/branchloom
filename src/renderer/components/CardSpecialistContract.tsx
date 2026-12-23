import { useEffect, useRef, useState } from 'react';
import type { ApiContractVersion } from '../../shared/api-contract';
import type { SpecialistFinding } from '../../shared/card-specialists';
import { useCardText } from './card-phrases-language';

type Contract = NonNullable<SpecialistFinding['contract']>;
type Source = { bound: Contract; version: ApiContractVersion; url?: URL };
type Props = {
  cardId: string;
  projectId: string;
  bound: Contract;
  disabled: boolean;
  onRefresh: () => void;
};

const fieldNames = { number: 'Zahl', string: 'Text', boolean: 'Wahrheitswert' } as const;

async function readSource(cardId: string, projectId: string, bound: Contract): Promise<Source> {
  const [overview, history] = await Promise.all([
    window.studio.apiContractOverview(projectId), window.studio.apiContractLiveChecks(projectId),
  ]);
  const binding = overview.bindings.find(item => item.cardId === cardId && item.revision === bound.revision);
  const version = overview.versions.find(item => item.projectId === projectId && item.revision === bound.revision);
  if (!binding || !version || version.fingerprint !== binding.fingerprint) throw new Error();
  if (!bound.checkId) return { bound, version };
  const last = history.find(item => item.projectId === projectId && item.current && item.revision === binding.revision);
  if (!binding.current || last?.id !== bound.checkId || last.fingerprint !== version.fingerprint) throw new Error();
  const url = new URL(last.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password ||
    url.pathname !== version.draft.path || url.search || url.hash) throw new Error();
  return { bound, version, url };
}

/** The local address and field names never become model context or part of the task draft. */
export function CardSpecialistContract({ cardId, projectId, bound, disabled, onRefresh }: Props) {
  const t = useCardText();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<Source>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const serial = useRef(0);
  const summary = useRef<HTMLElement>(null);
  const { revision, checkId } = bound;

  useEffect(() => {
    if (!open) return;
    const call = ++serial.current;
    setSource(undefined); setFailed(false); setPending(false);
    void readSource(cardId, projectId, { revision, checkId })
      .then(value => { if (call === serial.current) setSource(value); })
      .catch(() => { if (call === serial.current) setFailed(true); });
    return () => { serial.current++; };
  }, [open, cardId, projectId, revision, checkId]);

  async function repeat() {
    if (pending || disabled || !source?.url || !checkId) return;
    const call = serial.current;
    setPending(true); setFailed(false);
    try {
      const current = await readSource(cardId, projectId, bound);
      if (call !== serial.current) return;
      if (current.url?.href !== source.url.href) throw new Error();
      await window.studio.checkApiContractEndpoint({ projectId, revision, baseUrl: current.url.origin });
      if (call === serial.current) onRefresh();
    } catch { if (call === serial.current) setFailed(true); }
    finally {
      if (call === serial.current) {
        setPending(false);
        if (document.activeElement === document.body || document.activeElement?.tagName === 'DIALOG' ||
            summary.current?.parentElement?.contains(document.activeElement))
          summary.current?.focus({ preventScroll: true });
      }
    }
  }

  const current = source?.bound.revision === revision && source.bound.checkId === checkId ? source : undefined;
  return <details className="specialist-contract" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary ref={summary}>{t('API-Vertrag ansehen')}</summary>
    {open && (failed ? <p role="alert">{t('Der Vertrag oder der letzte Prüfstand ist nicht mehr verfügbar. Aktualisiere die Fachprüfung.')}</p>
      : !current ? <small role="status">{t('Vertrag wird geladen…')}</small> : <>
        <p>{t('Revision {0}', revision)} · GET <code>{current.version.draft.path}</code></p>
        <small>{current.version.draft.response === 'array' ? t('Liste mit Objekten') : t('Objekt')} · {t('Fehlerfall HTTP {0}', current.version.draft.error.status)}</small>
        <dl>{current.version.draft.fields.map(field => <div key={field.name}>
          <dt><code>{field.name}</code></dt>
          <dd>{t(fieldNames[field.type])} · {field.required ? t('Pflichtfeld') : 'optional'}</dd>
        </div>)}</dl>
        {current.url ? <>
          <small>{t('Letzte lokale Adresse, möglicherweise ein Mock. Der Vergleich gilt für dieses Projekt.')}</small>
          <code>{current.url.href}</code>
          <button type="button" className="secondary-button" disabled={pending || disabled} onClick={() => void repeat()}>
            {pending ? t('Antwort wird geprüft…') : t('Dieselbe Adresse erneut prüfen')}
          </button>
        </> : <small>{t('Den Vertrag und die lokale Adresse kannst du unter „Agenten“ → „Gemeinsamer API-Vertrag“ einrichten.')}</small>}
      </>)}
  </details>;
}

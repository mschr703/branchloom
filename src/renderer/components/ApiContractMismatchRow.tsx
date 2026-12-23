import type { ApiContractMismatch } from '../../shared/api-contract';
import { useTaskToolText, type TaskToolPhrase } from './task-tool-phrases-language';

/** The check describes a difference with fixed English terms. Codes and messages of the contract stay as they were written. */
const terms: Partial<Record<string, TaskToolPhrase>> = {
  string: 'Text', number: 'Zahl', boolean: 'Ja/Nein', object: 'Objekt', array: 'Liste',
  missing: 'nicht vorhanden', present: 'vorhanden', 'not defined': 'nicht festgelegt', 'different string': 'anderer Text',
  'HTTP response': 'HTTP-Antwort', 'JSON response up to 32 KB': 'JSON-Antwort bis 32 KB', 'valid JSON response up to 32 KB': 'gültige JSON-Antwort bis 32 KB',
  'invalid or oversized JSON': 'ungültiges oder zu großes JSON', 'response exceeds 32 KB': 'Antwort über 32 KB',
  'connection refused': 'Verbindung abgelehnt', 'connection failed': 'Verbindung fehlgeschlagen', 'timeout after 5 seconds': 'keine Antwort nach 5 Sekunden',
};

export function ApiContractMismatchRow({ item }: { item: ApiContractMismatch }) {
  const t = useTaskToolText();
  const term = (value: string) => {
    const phrase = Object.hasOwn(terms, value) ? terms[value] : undefined;
    const status = /^200 or (\d{3})$/.exec(value)?.[1];
    return phrase ? t(phrase) : status ? t('200 oder {0}', status) : value;
  };
  const written = item.path === '$.error.code' || item.path === '$.error.message';
  return <p>{t.rich('{0}: erwartet {1}, gefunden {2}', <code>{item.path}</code>, written ? item.expected : term(item.expected), term(item.actual))}</p>;
}

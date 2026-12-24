import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AgentContextReceipt } from '../../shared/team-agent-context';
import type { HeldContext, TransferContext } from '../../shared/team-plan-transfer';
import { failureText } from '../failure-text';
import { accountText } from './account-language';
import { useAgentContextText } from './agent-context-language';
import { HandoffFacts } from './RunHandoffPanel';
import './agent-context-part.css';

/** Rules and paths that stay here, by name. A long list opens on request. */
function KeptHere({ reason, entries }: { reason: string; entries: HeldContext[] }) {
  // One left over is shown as well instead of being announced.
  const t = useAgentContextText(), few = entries.length > 6 ? 5 : 6;
  const list = (items: HeldContext[]) => <ul>{items.map(({ kind, name }, index) =>
    <li dir="auto" key={index}>{kind === 'rule' ? t('Regel „{0}“', name) : <code>{name}</code>}</li>)}</ul>;
  return entries.length > 0 && <div className="agent-context-kept">
    <p>{reason}</p>
    {list(entries.slice(0, few))}
    {entries.length > few && <details><summary>{t('{0} weitere', entries.length - few)}</summary>{list(entries.slice(few))}</details>}
  </div>;
}

/** What agents here already get for the project. Every word is there to read before it leaves the device. */
export function AgentContextPart({ data, children }: { data: TransferContext; children?: ReactNode }) {
  const t = useAgentContextText(), backups = accountText(t.language)('backup');
  const { rules, paths, runs } = data.context;
  const parts = [[t('Projektregeln'), rules.length], [t('Dateipfade an Karten'), paths.reduce((sum, { entries }) => sum + entries.length, 0)], [t('Laufberichte'), runs.length]] as const;
  const some = parts.some(([, count]) => count > 0);
  return <section className="agent-context">
    <h3>{t('Für Agenten des Teams')}</h3>
    {parts.map(([label, count]) => count > 0 && <div className="transfer-stat" key={label}>{label}<b>{count}</b></div>)}
    {some && <details>
      <summary>{t('Inhalt ansehen')}</summary>
      <div className="transfer-text">
        {rules.map((rule, index) => <p dir="auto" key={index}>{rule}</p>)}
        {paths.map(({ cardId, entries }) => <div key={cardId}><strong><bdi>{data.titles[cardId]}</bdi></strong><ul>{entries.map((entry) => <li key={entry}><code>{entry}</code></li>)}</ul></div>)}
        {runs.map(({ cardId, runId, endedAt, notes, git }) => <div key={runId}><strong><bdi>{data.titles[cardId]}</bdi></strong> <small>{t.date(endedAt, { dateStyle: 'medium', timeStyle: 'short' })}</small>
          <HandoffFacts notes={notes} git={git} /></div>)}
      </div>
    </details>}
    {some && (data.supported ? <><small>{t('Lesen können das nur Mitglieder, die im Projekt Agenten starten dürfen. Von Dateien geht nur der Pfad mit. Deine Antworten an Agenten bleiben auf diesem Gerät.')}</small>{children}</>
      : <p role="status">{t('Dieser Team-Server nimmt das noch nicht auf. Es bleibt auf diesem Gerät, du kannst es später unter „{0}“ nachreichen.', backups)}</p>)}
    <KeptHere reason={t('Bleibt hier, weil es im letzten Commit fehlt:')} entries={data.held.filter(({ reason }) => reason === 'uncommitted')} />
    <KeptHere reason={t('Bleibt hier, weil es nach Zugangsdaten oder einem privaten Pfad aussieht:')} entries={data.held.filter(({ reason }) => reason === 'private')} />
    {data.cut > 0 && <small>{t('{0} {0|älterer Eintrag bleibt|ältere Einträge bleiben} hier, weil sie nicht mehr in die Übertragung passen.', data.cut)}</small>}
  </section>;
}

/** For the backup of a project that moved without it. */
export function BackupAgentContext({ projectId, given, onGiven }: { projectId: string; given: AgentContextReceipt | null; onGiven: () => void }) {
  const t = useAgentContextText();
  const [data, setData] = useState<TransferContext | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asked = useRef(0);
  async function load(): Promise<void> {
    const request = ++asked.current;
    try { const found = await window.studio.transferContext(projectId); if (request === asked.current) setData(found ?? null); }
    catch (reason) { if (request === asked.current) setError(t.message(reason)); }
  }
  useEffect(() => {
    if (!given) void load();
    return () => { asked.current += 1; };
  }, [projectId, given]);
  async function give(digest: string): Promise<void> {
    setBusy(true); setError('');
    try { await window.studio.giveTransferContext({ projectId, digest }); onGiven(); }
    catch (reason) {
      if (failureText(reason) !== 'PLAN_CHANGED') setError(t.message(reason));
      else { await load(); setError(t('Der Inhalt hat sich geändert. Bitte noch einmal ansehen.')); }
    } finally { setBusy(false); }
  }
  if (given) return <div className="agent-context">
    <p>{t('Am {0} ans Team gegeben: {1} {1|Projektregel|Projektregeln}, {2} {2|Dateipfad|Dateipfade} und {3} {3|Laufbericht|Laufberichte}.', t.date(given.at, { dateStyle: 'medium', timeStyle: 'short' }), given.rules, given.paths, given.runs)}</p>
    {given.skipped > 0 && <small>{t('{0} {0|Eintrag|Einträge} hat der Team-Server nicht übernommen, zum Beispiel weil es die Karte dort nicht mehr gibt.', given.skipped)}</small>}
  </div>;
  const nothing = data && !data.context.rules.length && !data.context.paths.length && !data.context.runs.length;
  return <>
    {data === null && <p>{t('Für diese Karten gibt es hier keine Projektregeln, Dateipfade oder Laufberichte.')}</p>}
    {data && <AgentContextPart data={data}>{!nothing && <button type="button" className="secondary-button" disabled={busy} onClick={() => void give(data.digest)}>{busy ? t('Wird übergeben …') : t('Ans Team geben')}</button>}</AgentContextPart>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </>;
}

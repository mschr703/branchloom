import { useEffect, useRef, useState } from 'react';
import type { Card, QueueState } from '../../shared/types';
import type { IntegrationItem, IntegrationPolicy } from '../../shared/integration-queue';
import { useUiLanguage } from '../ui-language';
import { adoptionText } from './adoption-language';
import { IntegrationResultFolder } from './IntegrationResultFolder';
import { useCheckText } from './check-phrases-language';
import '../integration-queue.css';

interface Props {
  card: Card; cards: Card[]; queueState: QueueState;
  /** Changes when the card moved on somewhere else on the page. */
  revision: number;
  onChanged: () => void; onOpenCard: (cardId: string) => void;
}
const names = {
  queued: 'Wartet', ready: 'Geprüft · Freigabe nötig', blocked: 'Blockiert', integrating: 'Git-Ausgang wird geprüft', integrated: 'Übernommen',
} as const satisfies Record<IntegrationItem['state'], string>;

/** What all cards of a project share on their way into it: their order, the test and the automatic step. The card itself goes on in its bar. */
export function IntegrationQueuePanel({ card, cards, queueState, revision, onChanged, onOpenCard }: Props) {
  const t = useCheckText(), a = adoptionText(useUiLanguage());
  const [items, setItems] = useState<IntegrationItem[]>([]);
  const [policy, setPolicy] = useState<IntegrationPolicy | null>(null);
  const [script, setScript] = useState('');
  const [scriptDraft, setScriptDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLElement>(null), acted = useRef(false);
  const current = items.find(entry => entry.cardId === card.id);
  const automatic = policy?.mode === 'automatic';
  // The rules of a running queue were agreed on before it started.
  const locked = busy || (queueState === 'running' && automatic);

  async function load() {
    const list = await window.studio.integrationQueue(card.projectId);
    // The result of a member has its own review, so nothing local is read for it.
    const member = list.find(entry => entry.cardId === card.id)?.sourceKind === 'member-transfer';
    const [rules, evidence] = member ? [null, null]
      : await Promise.all([window.studio.integrationPolicy(card.projectId), window.studio.integrationEvidence(card.id)]);
    return { list, rules, script: evidence?.configuredScript ?? '' };
  }
  function show(next: Awaited<ReturnType<typeof load>>) {
    setItems(next.list); setPolicy(next.rules);
    if (next.script !== script) setScriptDraft(next.script);
    setScript(next.script);
  }
  useEffect(() => {
    let active = true;
    void load().then(next => { if (active) { show(next); setError(''); } }).catch(reason => { if (active) setError(t.message(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [card.id, card.projectId, revision]);

  // A button is locked while it works and may be gone afterwards. Without a focus Escape would no longer close the card.
  useEffect(() => {
    if (busy || !acted.current) return;
    acted.current = false;
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [busy]);

  async function act(work: () => Promise<unknown>) {
    if (busy) return;
    acted.current = true;
    setBusy(true); setError('');
    try { await work(); onChanged(); }
    catch (reason) { setError(t.message(reason)); }
    try { show(await load()); } catch { /* The last known state stays visible. */ }
    setBusy(false);
  }
  /** What the agent left without a commit is saved on the branch of the card first. */
  async function putInLine() {
    await window.studio.saveCardWork({ cardId: card.id });
    await window.studio.enqueueIntegration(card.id);
  }
  function changePolicy(mode: IntegrationPolicy['mode']) {
    if (mode === 'automatic' && !window.confirm(t('Für dieses Projekt automatisch fast-forward integrieren, sobald die aktuelle Diff-Prüfung und der konfigurierte npm-Test bestanden sind? Branchloom prüft Karte, Git-Ziel und Belege unmittelbar vor jedem Merge erneut.'))) return;
    void act(() => window.studio.setIntegrationPolicy({ projectId: card.projectId, mode, confirm: mode === 'automatic' }));
  }
  function saveScript() {
    if (script && !scriptDraft.trim() && !window.confirm(t('Den konfigurierten Integrationstest für dieses Projekt entfernen? Künftige manuelle Übernahmen verlangen dann nur die ausdrückliche Diff-Prüfung.'))) return;
    void act(() => window.studio.setIntegrationTestScript({ projectId: card.projectId, scriptName: scriptDraft }));
  }

  const waiting = items.filter(entry => entry.state !== 'integrated').length;
  return <details className="card-detail-group"><summary ref={heading}>{a('line')}{waiting > 0 && <> · {a('waiting', String(waiting))}</>}</summary>
    <section className="card-detail-group-content" aria-label={t('Integrationswarteschlange')}>
      <p className="section-copy">{t('Jede fertige Karte kommt für sich in deinen Projektstand. Hängt eine, geht es mit den anderen trotzdem weiter.')}</p>
      {loading ? <p className="inline-note" role="status">{t('Integrationsliste wird geladen…')}</p> : null}
      {items.length ? <ol className="integration-queue-list">{items.map((entry, index) => <li key={entry.id} aria-current={entry.cardId === card.id ? 'true' : undefined}>
        <strong>{cards.find(candidate => candidate.id === entry.cardId)?.title ?? t('Entfernte Karte')}</strong>
        <span>{t('Platz {0}', index + 1)} · {entry.sourceKind === 'member-transfer' ? `${t('Team-Ergebnis')} · ` : ''}{entry.state === 'ready' && entry.sourceKind !== 'member-transfer' && automatic ? t('Automatik prüft') : t(names[entry.state])} · {entry.targetBranch} · <code title={entry.sourceHead}>{entry.sourceHead.slice(0, 8)}</code>{entry.state === 'integrated' && entry.approvalMode ? ` · ${t(entry.approvalMode === 'automatic' ? 'automatisch' : 'manuell')}` : ''}{entry.reviewMode === 'queue-unattended' ? ` · ${t('ohne Einzelreview')}` : ''}</span>
        {entry.reason ? <small>{t.message(entry.reason)}</small> : null}
        {entry.integratedHead ? <small>{t('Git-Ziel:')} <code title={entry.integratedHead}>{entry.integratedHead.slice(0, 12)}</code></small> : null}
        {entry.state === 'integrated' || entry.state === 'integrating' ? null : <span className="integration-queue-actions">
          {entry.cardId !== card.id && cards.some(candidate => candidate.id === entry.cardId) ? <button type="button" className="text-button" onClick={() => onOpenCard(entry.cardId)}>{t('Karte öffnen')}</button> : null}
          {entry.sourceKind === 'member-transfer' ? null : <button type="button" className="text-button" disabled={busy} onClick={() => void act(() => window.studio.withdrawIntegration(entry.cardId))}>{a('release')}</button>}
        </span>}
      </li>)}</ol> : null}
      {!loading && (!current || current.state === 'integrated') ? <div className="agent-actions">
        <button className="secondary-button" type="button" disabled={busy} onClick={() => void act(putInLine)}>{t('Diese Karte vormerken')}</button></div> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {policy ? <>
        <div className="integration-checks">
          <label>{t('Integrationstest des Projekts')} <span>{'npm run'}</span><input value={scriptDraft} maxLength={64} disabled={locked} onChange={event => setScriptDraft(event.target.value)} placeholder="test" /></label>
          <button type="button" className="text-button" disabled={locked || scriptDraft.trim() === script} onClick={saveScript}>{t('Testskript speichern')}</button>
          <small>{a('scriptHint')}</small>
        </div>
        <div className="integration-policy">
          <label><input type="checkbox" checked={automatic} disabled={busy || (!automatic && (!script || queueState === 'running'))} onChange={event => changePolicy(event.target.checked ? 'automatic' : 'manual')} /> {t('Nach aktuellen Belegen automatisch übernehmen')}</label>
          <small>{a('automaticHint')}</small>
          {queueState === 'running' ? <small>{a('automaticRunning')}</small> : null}
          {!script && !automatic ? <small>{a('automaticScript')}</small> : null}
        </div>
      </> : null}
      {items.length ? <IntegrationResultFolder projectId={card.projectId} queueRevision={items.map(entry => `${entry.id}:${entry.state}:${entry.updatedAt}`).join('|')} /> : null}
    </section>
  </details>;
}

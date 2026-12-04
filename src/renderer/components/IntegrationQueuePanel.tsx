import { useEffect, useRef, useState } from 'react';
import type { Card, QueueState } from '../../shared/types';
import type { IntegrationItem, IntegrationPolicy } from '../../shared/integration-queue';
import type { IntegrationEvidence } from '../../shared/integration-evidence';
import type { ConflictFreeMergePreview, DivergentIntegration } from '../../shared/divergent-integration';
import { IntegrationResultFolder } from './IntegrationResultFolder';
import '../integration-queue.css';

interface Props { card: Card; cards: Card[]; queueState: QueueState; onIntegrated: () => void; onOpenDiff: () => void }
const names: Record<IntegrationItem['state'], string> = {
  queued: 'Wartet', ready: 'Geprüft · Freigabe nötig', blocked: 'Blockiert', integrating: 'Git-Ausgang wird geprüft', integrated: 'Übernommen',
};
const testNames = { running: 'Läuft', passed: 'Bestanden', failed: 'Fehlgeschlagen', interrupted: 'Unterbrochen', stale: 'Ungültig' } as const;

export function IntegrationQueuePanel({ card, cards, queueState, onIntegrated, onOpenDiff }: Props) {
  const [items, setItems] = useState<IntegrationItem[]>([]);
  const [evidence, setEvidence] = useState<IntegrationEvidence | null>(null);
  const [policy, setPolicy] = useState<IntegrationPolicy | null>(null);
  const [attempt, setAttempt] = useState<DivergentIntegration | null>(null);
  const [mergeDiff, setMergeDiff] = useState('');
  const [mergePreview, setMergePreview] = useState<ConflictFreeMergePreview | null>(null);
  const [scriptDraft, setScriptDraft] = useState('');
  const [diffOpened, setDiffOpened] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const previousState = useRef<{ cardId: string; state: IntegrationItem['state'] | null } | null>(null);
  const current = items.find((item) => item.cardId === card.id);
  const memberResult = current?.sourceKind === 'member-transfer';
  useEffect(() => {
    const prior = previousState.current;
    const state = current?.state ?? null;
    previousState.current = { cardId: card.id, state };
    if (!memberResult && prior?.cardId === card.id && prior.state && prior.state !== 'integrated' && state === 'integrated') onIntegrated();
  }, [card.id, current?.state, memberResult]);
  useEffect(() => {
    let active = true;
    setItems([]); setEvidence(null); setPolicy(null); setAttempt(null); setMergeDiff(''); setMergePreview(null); setDiffOpened(false); setError(''); setLoading(true);
    void loadState()
      .then(({ result, proof, projectPolicy, mergeAttempt }) => { if (active) { setItems(result); setEvidence(proof); setPolicy(projectPolicy); setAttempt(mergeAttempt); setScriptDraft(proof?.configuredScript ?? ''); } })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [card.id, card.projectId]);

  async function loadState() {
    const result = await window.studio.integrationQueue(card.projectId);
    const row = result.find((entry) => entry.cardId === card.id);
    const isMember = row?.sourceKind === 'member-transfer';
    const [projectPolicy, proof, mergeAttempt] = await Promise.all([
      isMember ? Promise.resolve(null) : window.studio.integrationPolicy(card.projectId),
      isMember ? Promise.resolve(null) : window.studio.integrationEvidence(card.id),
      isMember ? Promise.resolve(null) : window.studio.divergentIntegration(card.id),
    ]);
    return { result, proof, projectPolicy, mergeAttempt };
  }

  async function reload() {
    const { result, proof, projectPolicy, mergeAttempt } = await loadState();
    setItems(result); setEvidence(proof); setPolicy(projectPolicy); setAttempt(mergeAttempt);
  }

  useEffect(() => {
    if (policy?.mode !== 'automatic' && !memberResult) return;
    let active = true;
    const timer = window.setInterval(() => {
      void (memberResult ? window.studio.integrationQueue(card.projectId).then((list) => ({ list, proof: null }))
        : Promise.all([window.studio.integrationQueue(card.projectId), window.studio.integrationEvidence(card.id)])
          .then(([list, proof]) => ({ list, proof })))
        .then(({ list, proof }) => { if (active) { setItems(list); if (proof) setEvidence(proof); } })
        .catch(() => { /* The next manual refresh reports a persistent error. */ });
    }, 5_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [card.id, card.projectId, policy?.mode, memberResult]);

  async function changePolicy(mode: IntegrationPolicy['mode']) {
    if (busy || (queueState === 'running' && mode === 'automatic' && policy?.mode !== 'automatic')) return;
    if (mode === 'automatic' && !window.confirm('Für dieses Projekt automatisch fast-forward integrieren, sobald die aktuelle Diff-Prüfung und der konfigurierte npm-Test bestanden sind? Branchloom prüft Karte, Git-Ziel und Belege unmittelbar vor jedem Merge erneut.')) return;
    setBusy(true); setError('');
    try { setPolicy(await window.studio.setIntegrationPolicy({ projectId: card.projectId, mode, confirm: mode === 'automatic' })); await reload(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  async function act(action: 'enqueue' | 'prepare' | 'review' | 'test' | 'approve' | 'script' | 'divergent' | 'retry') {
    if (busy) return;
    if (action === 'approve' && !window.confirm(`Die geprüften Commits von „${card.title}“ jetzt in ${current?.targetBranch ?? 'den Zielbranch'} übernehmen? Vor dem Fast-Forward werden Karte und Git-Basis erneut geprüft.`)) return;
    if (action === 'review' && !window.confirm(`Hast du den Diff für ${current?.sourceHead.slice(0, 12)} gegen ${current?.targetHead.slice(0, 12)} geprüft? Die Bestätigung gilt nur für diese beiden Commits und die aktuelle Karte.`)) return;
    if (action === 'test' && !window.confirm(`„npm run ${evidence?.configuredScript}“ in einem temporären Checkout ausführen? Das Skript stammt aus dem Projekt und kann lokalen Code ausführen. Zeitlimit: 3 Minuten.`)) return;
    if (action === 'script' && evidence?.configuredScript && !scriptDraft.trim() && !window.confirm('Den konfigurierten Integrationstest für dieses Projekt entfernen? Künftige manuelle Übernahmen verlangen dann nur die ausdrückliche Diff-Prüfung.')) return;
    if (action === 'divergent' && !window.confirm('Einen eigenen Integrations-Worktree vom aktuellen Zielstand anlegen und dort die Karten-Commits ohne Commit zusammenführen? Bei Konflikten bleiben beide ursprünglichen Branches und Arbeitsordner unverändert.')) return;
    if (action === 'retry' && !window.confirm('Den gespeicherten Versuch nach einem abgebrochenen Checkout erneut starten? Branchloom prüft vorher, dass weder der zugewiesene Pfad noch der Branch existieren und der ursprüngliche Stand unverändert ist.')) return;
    setBusy(true); setError('');
    try {
      if (action === 'enqueue') await window.studio.enqueueIntegration(card.id);
      else if (action === 'prepare') await window.studio.prepareIntegration(card.id);
      else if (action === 'review') await window.studio.attestIntegrationReview({ cardId: card.id, confirm: true });
      else if (action === 'test') await window.studio.runIntegrationTest(card.id);
      else if (action === 'script') await window.studio.setIntegrationTestScript({ projectId: card.projectId, scriptName: scriptDraft });
      else if (action === 'divergent') await window.studio.startDivergentIntegration(card.id);
      else if (action === 'retry') await window.studio.retryMissingDivergentIntegration(card.id);
      else await window.studio.approveIntegration({ cardId: card.id, confirm: true });
      await reload();
      if (action === 'prepare' || action === 'divergent' || action === 'retry') { setDiffOpened(false); setMergeDiff(''); setMergePreview(null); }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      try { await reload(); } catch { /* Keep the visible last known state. */ }
    }
    finally { setBusy(false); }
  }

  async function reviewStagedMerge() {
    if (busy) return;
    setBusy(true); setError(''); setMergePreview(null);
    try { setMergePreview(await window.studio.previewConflictFreeMerge(card.id)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  }

  async function commitStagedMerge() {
    const preview = mergePreview?.cardId === card.id ? mergePreview : null;
    if (!preview || busy) return;
    setBusy(true); setError('');
    try {
      await window.studio.commitConflictFreeMerge({ cardId: card.id, previewToken: preview.previewToken, confirm: true });
      setMergePreview(null); setDiffOpened(false); setMergeDiff('');
      await reload();
    } catch (reason) {
      setMergePreview(null);
      setError(reason instanceof Error ? reason.message : String(reason));
      try { await reload(); } catch { /* Keep the last known state until manual refresh. */ }
    } finally { setBusy(false); }
  }

  if (memberResult && current) return <section className="stacked-form" aria-label="Integrationswarteschlange">
    <h4>Team-Ergebnis</h4>
    <p className="section-copy">Diese Karte hat ein Ergebnis von einem Mitglied. Prüfung, Test und bewusste Übernahme laufen über <strong>Team → Eingegangene Ergebnisse</strong>.</p>
    <p className="section-copy" role="status"><strong>{names[current.state]}</strong> · Ziel {current.targetBranch} · Commit <code title={current.sourceHead}>{current.sourceHead.slice(0, 12)}</code>
      {current.transferId ? <> · Paket <code title={current.transferId}>{current.transferId.slice(0, 8)}</code></> : null}</p>
    {current.reason ? <p className="inline-note">{current.reason}</p> : null}
    <button type="button" className="text-button" disabled={busy} onClick={() => void reload().catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)))}>Status aktualisieren</button>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;

  return <section className="stacked-form" aria-label="Integrationswarteschlange">
    <h4>Integrationswarteschlange</h4>
    <p className="section-copy">Fertige Karten werden pro Repository und Zielbranch nacheinander übernommen. Bei Divergenz entsteht auf Wunsch ein eigener Integrations-Worktree; Quell- und Zielcheckout bleiben erhalten.</p>
    <div className="integration-policy">
      <label><input type="checkbox" checked={policy?.mode === 'automatic'} disabled={busy || !policy || (!evidence?.configuredScript && policy.mode !== 'automatic') || (queueState === 'running' && policy.mode !== 'automatic')} onChange={(event) => void changePolicy(event.target.checked ? 'automatic' : 'manual')} /> Nach aktuellen Belegen automatisch übernehmen</label>
      <small>Projektweit, standardmäßig aus. Automatik verlangt einen ausdrücklich geprüften Diff und einen aktuellen bestandenen npm-Test. Sie startet weder Tests noch löst sie Konflikte. Eine frühere Karte oder sichere Projektpause hält sie an.</small>
      {queueState === 'running' ? <small>Während die Queue läuft, kannst du diese Automatik ausschalten. Ein bereits begonnener Git-Schritt läuft zu Ende. Zum Aktivieren zuerst die Queue pausieren und danach ihren Start erneut prüfen.</small> : null}
      {!evidence?.configuredScript && policy?.mode !== 'automatic' ? <small>Richte zuerst unten ein Integrationstest-Skript ein.</small> : null}
    </div>
    {loading ? <p className="inline-note" role="status">Integrationsliste wird geladen…</p> : items.length ? <ol className="integration-queue-list">{items.map((entry, index) => <li key={entry.id} aria-current={entry.cardId === card.id ? 'true' : undefined}>
      <strong>{cards.find((candidate) => candidate.id === entry.cardId)?.title ?? 'Entfernte Karte'}</strong>
      <span>Platz {index + 1} · {entry.sourceKind === 'member-transfer' ? 'Team-Ergebnis · ' : ''}{entry.state === 'ready' && entry.sourceKind !== 'member-transfer' && policy?.mode === 'automatic' ? 'Automatik prüft' : names[entry.state]} · {entry.targetBranch} · <code title={entry.sourceHead}>{entry.sourceHead.slice(0, 8)}</code>{entry.state === 'integrated' && entry.approvalMode ? ` · ${entry.approvalMode === 'automatic' ? 'automatisch' : 'manuell'}` : ''}{entry.reviewMode === 'queue-unattended' ? ' · ohne Einzelreview' : ''}</span>
      {entry.reason ? <small>{entry.reason}</small> : null}
      {entry.integratedHead ? <small>Git-Ziel: <code title={entry.integratedHead}>{entry.integratedHead.slice(0, 12)}</code></small> : null}
    </li>)}</ol> : <p className="inline-note">Noch keine Karten zur Integration vorgemerkt.</p>}
    {!loading && items.length ? <IntegrationResultFolder projectId={card.projectId} queueRevision={items.map((entry) => `${entry.id}:${entry.state}:${entry.updatedAt}`).join('|')} /> : null}
    <div className="agent-actions">
      {!loading && (!current || current.state === 'integrated') ? <button className="secondary-button" type="button" disabled={busy} onClick={() => void act('enqueue')}>Diese Karte vormerken</button> : null}
      {current && ['queued', 'ready', 'blocked'].includes(current.state) ? <button className="secondary-button" type="button" disabled={busy} onClick={() => void act('prepare')}>Git-Stand neu prüfen</button> : null}
      {current?.state === 'blocked' && current.reason?.includes('Branches sind auseinander') && !attempt ? <button className="secondary-button" type="button" disabled={busy} onClick={() => void act('divergent')}>Integrations-Worktree anlegen</button> : null}
      {current?.state === 'ready' ? <button className="secondary-button" type="button" disabled={busy} onClick={() => {
        if (attempt) void window.studio.divergentIntegrationDiff(card.id).then((diff) => { setMergeDiff(diff || 'Keine inhaltliche Änderung gegenüber dem Zielcommit.'); setDiffOpened(true); }).catch((reason) => setError(String(reason)));
        else { onOpenDiff(); setDiffOpened(true); }
      }}>{attempt ? 'Integrations-Diff öffnen' : 'Diff öffnen'}</button> : null}
      {current?.state === 'ready' && !evidence?.review?.current ? <button className="secondary-button" type="button" disabled={busy || !diffOpened} onClick={() => void act('review')}>Diff geprüft bestätigen</button> : null}
      {current?.state === 'ready' ? <button className="primary-button" type="button" disabled={busy || !evidence?.review?.current || evidence?.test?.state === 'running' || Boolean(attempt && !evidence?.configuredScript) || Boolean(evidence?.configuredScript && (evidence.test?.state !== 'passed' || !evidence.test.current))} onClick={() => void act('approve')}>Geprüft übernehmen</button> : null}
    </div>
    {attempt ? <section className="integration-attempt" aria-label="Integrations-Worktree">
      <h5>Integrations-Worktree</h5>
      <p className="section-copy">{attempt.state === 'merging' ? 'Zusammenführung wartet auf einen Commit.'
        : attempt.state === 'ready' ? 'Ergebnis-Commit bereit. Jetzt den finalen Diff prüfen und Tests ausführen.'
          : attempt.state === 'integrated' ? 'Ergebnis-Commit im aktuellen Zielbranch nachweisbar.'
          : attempt.state === 'stale' ? 'Gespeicherter Versuch ist veraltet.' : 'Gespeicherter Worktree ist nicht verfügbar.'}</p>
      <code className="integration-attempt-path">{attempt.path}</code>
      {attempt.reason ? <small>{attempt.reason}</small> : null}
      {attempt.conflicts.length ? <ul>{attempt.conflicts.map((path) => <li key={path}><code>{path}</code></li>)}</ul> : null}
      {attempt.state === 'merging' ? <small>Konflikte in diesem Ordner lösen und die geprüften Dateien mit Git stagen. Bei einem konfliktfreien Merge kannst du unten den exakten Staging-Diff prüfen und ausdrücklich den Ergebniscommit erstellen; andernfalls committest du im Ordner selbst. Danach „Git-Stand neu prüfen“. Der Zielbranch bleibt bis zu späterer Diff-Freigabe und aktuellem Test unverändert.</small> : null}
      {attempt.state === 'merging' && attempt.conflicts.length === 0 ? <button type="button" className="secondary-button" disabled={busy}
        onClick={() => void reviewStagedMerge()}>Gestagten Merge prüfen</button> : null}
      {attempt.state !== 'missing' ? <button type="button" className="text-button" disabled={busy} onClick={() => void window.studio.openDivergentIntegration(card.id).catch((reason) => setError(String(reason)))}>Ordner öffnen</button> : null}
      {attempt.state === 'missing' && attempt.reason?.includes('worktree is missing') ? <button type="button" className="secondary-button" disabled={busy} onClick={() => void act('retry')}>Fehlenden Checkout erneut versuchen</button> : null}
    </section> : null}
    {mergePreview?.cardId === card.id && attempt?.state === 'merging' ? <section className="integration-attempt-diff" aria-label="Gestagten Merge prüfen">
      <strong>Ergebniscommit vorbereiten</strong>
      <p className="section-copy">Quelle <code>{mergePreview.sourceHead.slice(0, 12)}</code> · Ziel <code>{mergePreview.targetHead.slice(0, 12)}</code> · Staging-Stand <code>{mergePreview.indexTree.slice(0, 12)}</code>. Der Klick schreibt nur im Integrations-Worktree und übernimmt nichts in den Zielbranch.</p>
      <details open><summary>Exakten Staging-Diff ansehen</summary><pre>{mergePreview.diff || 'Der Staging-Baum enthält keine Textänderung gegenüber dem Zielstand.'}</pre></details>
      <button type="button" className="primary-button" disabled={busy} onClick={() => void commitStagedMerge()}>Diesen Merge als Ergebnis committen</button>
    </section> : null}
    {mergeDiff ? <details open className="integration-attempt-diff"><summary>Integrations-Diff zum Zielstand</summary><pre>{mergeDiff}</pre></details> : null}
    {current && current.state !== 'integrated' ? <div className="integration-checks">
      <label>Integrationstest des Projekts <span>npm run</span><input value={scriptDraft} maxLength={64} disabled={busy || (queueState === 'running' && policy?.mode === 'automatic')} onChange={(event) => setScriptDraft(event.target.value)} placeholder="test" /></label>
      <button type="button" className="text-button" disabled={busy || (queueState === 'running' && policy?.mode === 'automatic') || scriptDraft.trim() === (evidence?.configuredScript ?? '')} onClick={() => void act('script')}>Testskript speichern</button>
      <small>Nur ein Skriptname aus dem package.json des vorbereiteten Commits. Der Test läuft nach Bestätigung im temporären Checkout mit deinen lokalen Benutzerrechten.</small>
      {attempt && !evidence?.configuredScript ? <small>Für divergierte Ergebnisse ist ein aktueller Integrationstest Pflicht.</small> : null}
      {policy?.mode === 'automatic' && current.state === 'ready' ? <p className="section-copy" role="status">Automatik: {current.reason ?? (evidence?.review?.current && evidence.test?.state === 'passed' && evidence.test.current ? 'beide Belege aktuell; Fast-Forward wird geprüft' : 'wartet auf aktuellen Diff- und Testbeleg')}.</p> : null}
      {current.state === 'ready' && evidence?.configuredScript ? <button type="button" className="secondary-button" disabled={busy} onClick={() => void act('test')}>{busy ? 'Prüfung läuft…' : `npm run ${evidence.configuredScript} prüfen`}</button> : null}
      {evidence?.test ? <p className="section-copy" role="status">Test: {testNames[evidence.test.state]}{evidence.test.current ? '' : ' · veraltet'} · Quelle <code title={evidence.test.sourceHead}>{evidence.test.sourceHead.slice(0, 8)}</code> · Ziel <code title={evidence.test.targetHead}>{evidence.test.targetHead.slice(0, 8)}</code></p> : null}
      {evidence?.test?.outputTail ? <details><summary>Testausgabe ansehen</summary><pre className="terminal-output">{evidence.test.outputTail}</pre></details> : null}
      {evidence?.review ? <p className="section-copy">Diff-Prüfung: {evidence.review.current ? 'aktuell' : 'veraltet'} · {new Date(evidence.review.reviewedAt).toLocaleString('de-DE')}</p> : null}
    </div> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;
}

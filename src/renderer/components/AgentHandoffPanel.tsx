import { useEffect, useRef, useState } from 'react';
import type { AgentHandoffPreview, AgentHandoffReceipt, AgentHandoffSelection } from '../../shared/agent-handoff';
import type { Card, Session } from '../../shared/types';
import type { Mutate } from './shared';
import { useCardText } from './card-phrases-language';
import { useTypedText } from '../typed-text';
import './agent-handoff.css';

export function AgentHandoffPanel({ card, sourceSession, targetAgentId, useWorktree, queueRunning, mutate }: {
  card: Card; sourceSession: Session | null; targetAgentId: string; useWorktree: boolean; queueRunning: boolean; mutate: Mutate;
}) {
  const t = useCardText();
  const [preview, setPreview] = useState<AgentHandoffPreview | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [receipt, setReceipt] = useState<AgentHandoffReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const contextKey = `${card.id}:${sourceSession?.id ?? ''}:${sourceSession?.state ?? ''}:${targetAgentId}:${useWorktree}:${queueRunning}:${Boolean(card.archivedAt)}`;
  const currentContext = useRef(contextKey);
  const requestGeneration = useRef(0);
  if (currentContext.current !== contextKey) { currentContext.current = contextKey; requestGeneration.current += 1; }
  useEffect(() => { setPreview(null); setSelected({}); setEdits({}); setError(''); setBusy(false); }, [contextKey]);
  useEffect(() => {
    let active = true;
    setReceipt(null);
    if (sourceSession) void window.studio.agentHandoffReceipt({ projectId: card.projectId, sessionId: sourceSession.id })
      .then((value) => { if (active) setReceipt(value); })
      .catch(() => { if (active) setReceipt(null); });
    return () => { active = false; };
  }, [card.projectId, sourceSession?.id]);

  async function prepare() {
    if (!sourceSession || busy) return;
    const request = ++requestGeneration.current;
    setBusy(true); setError(''); setPreview(null);
    try {
      const value = await window.studio.previewAgentHandoff({ projectId: card.projectId, cardId: card.id,
        sourceSessionId: sourceSession.id, targetAgentId, useWorktree });
      if (request !== requestGeneration.current) return;
      setPreview(value);
      setSelected(Object.fromEntries(value.passages.map((item) => [item.id, item.selected])));
      setEdits(Object.fromEntries(value.passages.map((item) => [item.id, item.text])));
    } catch (reason) { if (request === requestGeneration.current) setError(t.message(reason)); }
    finally { if (request === requestGeneration.current) setBusy(false); }
  }

  async function start() {
    if (!activePreview || busy) return;
    const request = ++requestGeneration.current;
    const entries: AgentHandoffSelection[] = activePreview.passages.filter((item) => selected[item.id])
      .map((item) => ({ id: item.id, fingerprint: item.fingerprint, text: edits[item.id] ?? item.text }));
    if (!entries.length) { setError(t('Wähle mindestens eine Passage.')); return; }
    setBusy(true); setError('');
    const result = await mutate(() => window.studio.startAgentHandoff({ preview: activePreview, selected: entries }));
    if (request !== requestGeneration.current) return;
    if (result) {
      setPreview(null);
      try { const saved = await window.studio.agentHandoffReceipt({ projectId: card.projectId, sessionId: result.id }); if (request === requestGeneration.current) setReceipt(saved); }
      catch { /* Start bleibt im Kartenlauf sichtbar. */ }
    } else setError(t('Die Übergabe wurde nicht gestartet. Prüfe die Fehlermeldung oben und bereite das Paket erneut vor.'));
    setBusy(false);
  }

  const canPrepare = Boolean(sourceSession && sourceSession.state !== 'running' && targetAgentId && targetAgentId !== sourceSession.agentId && !card.archivedAt && !queueRunning);
  const activePreview = preview && preview.cardId === card.id && preview.sourceSessionId === sourceSession?.id
    && preview.targetAgentId === targetAgentId && preview.useWorktree === useWorktree && !card.archivedAt ? preview : null;
  useTypedText(!!activePreview?.passages.some(item => (edits[item.id] ?? item.text) !== item.text));
  const selectedLength = activePreview?.passages.filter((item) => selected[item.id]).reduce((total, item) => total + (edits[item.id] ?? item.text).length, 0) ?? 0;
  return <details className="agent-handoff">
    <summary>{t('Kontext an anderen Agenten übergeben')}</summary>
    <div className="agent-handoff-body">
      <p>{t('Ein Paket aus gespeicherten Quellen vorbereiten, Passagen wählen und bearbeiten. Erst der bestätigte Start übergibt den Text. Terminalausgabe wird nicht als Zusammenfassung übernommen.')}</p>
      {receipt ? <p className="agent-handoff-receipt">{t('Übergabe am {0}:', t.date(receipt.startedAt))} {receipt.selectedSources.map((item) => item.id).join(', ')} · {t('Beleg {0}. Die CLI-Verarbeitung bleibt ungeprüft.', receipt.contentSha256.slice(0, 12))}</p> : null}
      <button type="button" className="secondary-button small" disabled={!canPrepare || busy} onClick={() => void prepare()}>{busy && !preview ? t('Lese Quellen…') : t('Kontextpaket vorbereiten')}</button>
      {!sourceSession ? <p>{t('Für diese Karte liegt noch kein Quelllauf vor.')}</p> : sourceSession.state === 'running' ? <p>{t('Beende den laufenden Agenten vor einem Wechsel.')}</p> : queueRunning ? <p>{t('Pausiere die Projektwarteschlange vor dem Wechsel.')}</p> : !targetAgentId || targetAgentId === sourceSession.agentId ? <p>{t('Wähle oben einen anderen Agenten.')}</p> : null}
      {activePreview ? <div className="agent-handoff-preview">
        <p><strong>{t('Vorschau')}</strong> · {t('{0} lokale Quellen', activePreview.passages.length)} · {t('maximal 15 Minuten gültig. Auftrag, Kriterien, Dateien und alles andere von der Karte geht von selbst mit.')}</p>
        {activePreview.passages.map((item) => <div className="agent-handoff-passage" key={item.id}>
          <label className="agent-handoff-choice"><input type="checkbox" checked={Boolean(selected[item.id])} disabled={busy} onChange={(event) => setSelected((old) => ({ ...old, [item.id]: event.target.checked }))} /><strong>{t.message(item.title)}</strong></label>
          <small>{t.message(item.source)} · {t.date(item.sourceAt)}{item.truncated ? ` · ${t('gekürzt')}` : ''}{item.redacted ? ` · ${t('sensible Muster ausgeblendet')}` : ''}</small>
          <textarea aria-label={t('{0} bearbeiten', t.message(item.title))} rows={Math.min(7, Math.max(3, (edits[item.id] ?? '').split('\n').length + 1))} maxLength={2000} value={edits[item.id] ?? ''} disabled={busy || !selected[item.id]} onChange={(event) => setEdits((old) => ({ ...old, [item.id]: event.target.value }))} />
        </div>)}
        <p>{t('Änderungen an gespeicherten Quellen oder Git seit dieser Vorschau sperren den Start. Erfasste Geheimnisse werden in der Vorschau ausgeblendet; der endgültige Text wird vor dem CLI-Start erneut geprüft.')}</p>
        <p className={selectedLength > 10_000 ? 'inline-error' : undefined}>{t('Auswahl: {0} von 10.000 Zeichen.', selectedLength)}</p>
        <button type="button" className="primary-button" disabled={busy || !selectedLength || selectedLength > 10_000} onClick={() => void start()}>{busy ? t('Prüfe und starte…') : t('Auswahl bestätigen und Agent starten')}</button>
      </div> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </div>
  </details>;
}

import { useEffect, useRef, useState } from 'react';
import type { DesignSelection } from '../../shared/design-inspection';
import type { CardDesignContextCandidate, Column, QueueState } from '../../shared/types';
import { dictationLanguage } from '../dictation-language';
import { voiceSettings } from '../voice-settings';
import { LANGUAGE_OPTIONS } from '../language';
import { useUiLanguage } from '../ui-language';
import { useVoiceClip } from '../use-voice-clip';

const errorText = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

export function DesignVoiceTask({ projectId, selection, prefillDescription = '', columns, queueState, onOpenCard, onCreated, onCancel }: {
  projectId: string; selection: DesignSelection; columns: Column[]; queueState: QueueState;
  prefillDescription?: string;
  onOpenCard: (cardId: string) => void | Promise<void>; onCreated: () => void | Promise<void>; onCancel: () => void;
}) {
  const [candidate, setCandidate] = useState<CardDesignContextCandidate | null>(null);
  const [title, setTitle] = useState(`Design: ${selection.selector}`.slice(0, 160));
  const [description, setDescription] = useState(prefillDescription);
  const [columnId, setColumnId] = useState(() => columns.find((column) => column.name.toLowerCase() === 'to do')?.id ?? columns[0]?.id ?? '');
  const voice = useVoiceClip(text => setDescription(old => [old.trim(), text].filter(Boolean).join('\n')), useUiLanguage());
  const busy = voice.state !== 'idle';
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    void window.studio.designTaskCandidate({ projectId, selectionId: selection.id })
      .then((value) => { if (!cancelled) setCandidate(value); })
      .catch((reason: unknown) => { if (!cancelled) setError(errorText(reason)); });
    return () => { cancelled = true; active.current = false; };
  }, [projectId, selection.id]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!candidate || saving || busy || createdId || queueState === 'running') return;
    setSaving(true); setError('');
    try {
      const card = await window.studio.createCardFromDesignRequest({ projectId, selectionId: selection.id, expectedFingerprint: candidate.fingerprint, columnId, title: title.trim(), description: description.trim() });
      if (active.current) setCreatedId(card.id);
      try { await onCreated(); }
      catch (reason) { if (active.current) setError(`Karte gespeichert, Board konnte nicht aktualisiert werden: ${errorText(reason)}`); }
    } catch (reason) { if (active.current) setError(errorText(reason)); }
    finally { if (active.current) setSaving(false); }
  }

  async function openCreated(cardId: string) {
    try { await onOpenCard(cardId); }
    catch (reason) { if (active.current) setError(errorText(reason)); }
  }

  return <form className="design-voice-task" onSubmit={(event) => void save(event)} aria-label="Design-Wunsch als Karte vorbereiten">
    <h4>Änderungswunsch für dieses Element</h4>
    <p className="design-voice-source">Gespeicherter Beleg: <code>{selection.tag} · {selection.selector}</code><br />Quelle: {selection.sourceUrl}</p>
    {createdId ? <div role="status"><p>Karte mit diesem Design-Beleg gespeichert. Kein Agent wurde gestartet.</p><button type="button" className="secondary-button" onClick={() => void openCreated(createdId)}>Karte öffnen</button></div> : <>
      <label>Titel<input required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>Ziel und gewünschte Änderung<textarea required minLength={3} maxLength={5000} rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Was soll sich an diesem Element ändern?" /></label>
      {description.length > 5000 ? <p className="inline-error" role="alert">Der Entwurf ist länger als 5000 Zeichen. Kürze den Text vor dem Speichern.</p> : null}
      <div className="design-voice-actions"><button type="button" className="secondary-button" disabled={voice.state === 'opening' || voice.state === 'working' || saving} onClick={voice.toggle}>{voice.state === 'working' ? 'Transkribiere…' : voice.state === 'recording' ? 'Aufnahme beenden' : 'Wunsch aufnehmen'}</button>
        {busy && <button type="button" className="secondary-button" onClick={voice.cancel}>Aufnahme verwerfen</button>}
        <span role="status">{voice.state === 'recording' ? 'Aufnahme läuft · maximal 60 Sekunden' : voice.state === 'working' ? 'Lokale Transkription läuft' : `Diktatsprache: ${LANGUAGE_OPTIONS.find(({ value }) => value === dictationLanguage())!.label}${voiceSettings().detect ? ' oder automatisch erkannt' : ''}. Text vor dem Speichern prüfen und bearbeiten.`}</span></div>
      <label>Board-Spalte<select value={columnId} onChange={(event) => setColumnId(event.target.value)}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
      {queueState === 'running' ? <p className="inline-error" role="alert">Warteschlange läuft. Pausiere sie vor dem Anlegen dieser Karte.</p> : null}
      <div className="design-voice-actions"><button type="submit" className="primary-button" disabled={!candidate || !columnId || !title.trim() || description.trim().length < 3 || description.length > 5000 || busy || saving || queueState === 'running'}>{saving ? 'Speichere…' : 'Karte mit Beleg speichern'}</button><button type="button" className="secondary-button" disabled={saving} onClick={onCancel}>Verwerfen</button></div>
    </>}
    {voice.error && <p className="inline-error" role="alert">{voice.error}</p>}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </form>;
}

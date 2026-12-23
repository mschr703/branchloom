import { useEffect, useRef, useState } from 'react';
import type { DesignSelection } from '../../shared/design-inspection';
import type { CardDesignContextCandidate, Column, QueueState } from '../../shared/types';
import { dictationLanguage } from '../dictation-language';
import { failureText } from '../failure-text';
import { voiceSettings } from '../voice-settings';
import { LANGUAGE_OPTIONS } from '../language';
import { useVoiceClip } from '../use-voice-clip';
import { useDesignRequestText } from './design-request-phrases-language';

export function DesignVoiceTask({ projectId, selection, prefillDescription = '', columns, queueState, onOpenCard, onCreated, onCancel }: {
  projectId: string; selection: DesignSelection; columns: Column[]; queueState: QueueState;
  prefillDescription?: string;
  onOpenCard: (cardId: string) => void | Promise<void>; onCreated: () => void | Promise<void>; onCancel: () => void;
}) {
  const t = useDesignRequestText();
  const [candidate, setCandidate] = useState<CardDesignContextCandidate | null>(null);
  const [title, setTitle] = useState(`Design: ${selection.selector}`.slice(0, 160));
  const [description, setDescription] = useState(prefillDescription);
  const [columnId, setColumnId] = useState(() => columns.find((column) => column.name.toLowerCase() === 'to do')?.id ?? columns[0]?.id ?? '');
  const voice = useVoiceClip(text => setDescription(old => [old.trim(), text].filter(Boolean).join('\n')), t.language);
  const busy = voice.state !== 'idle';
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [boardProblem, setBoardProblem] = useState('');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    void window.studio.designTaskCandidate({ projectId, selectionId: selection.id })
      .then((value) => { if (!cancelled) setCandidate(value); })
      .catch((reason: unknown) => { if (!cancelled) setError(failureText(reason)); });
    return () => { cancelled = true; active.current = false; };
  }, [projectId, selection.id]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!candidate || saving || busy || createdId || queueState === 'running') return;
    setSaving(true); setError(''); setBoardProblem('');
    try {
      const card = await window.studio.createCardFromDesignRequest({ projectId, selectionId: selection.id, expectedFingerprint: candidate.fingerprint, columnId, title: title.trim(), description: description.trim() });
      if (active.current) setCreatedId(card.id);
      try { await onCreated(); }
      catch (reason) { if (active.current) setBoardProblem(failureText(reason)); }
    } catch (reason) { if (active.current) setError(failureText(reason)); }
    finally { if (active.current) setSaving(false); }
  }

  async function openCreated(cardId: string) {
    try { await onOpenCard(cardId); }
    catch (reason) { if (active.current) setError(failureText(reason)); }
  }

  return <form className="design-voice-task" onSubmit={(event) => void save(event)} aria-label={t('Design-Wunsch als Karte vorbereiten')}>
    <h4>{t('Änderungswunsch für dieses Element')}</h4>
    <p className="design-voice-source">{t.rich('Gespeicherter Beleg: {0}', <code>{selection.tag} · {selection.selector}</code>)}<br />{t('Quelle: {0}', selection.sourceUrl)}</p>
    {createdId ? <div role="status"><p>{t('Karte mit diesem Design-Beleg gespeichert. Kein Agent wurde gestartet.')}</p><button type="button" className="secondary-button" onClick={() => void openCreated(createdId)}>{t('Karte öffnen')}</button></div> : <>
      <label>{t('Titel')}<input required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>{t('Ziel und gewünschte Änderung')}<textarea required minLength={3} maxLength={5000} rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t('Was soll sich an diesem Element ändern?')} /></label>
      {description.length > 5000 ? <p className="inline-error" role="alert">{t('Der Entwurf ist länger als 5000 Zeichen. Kürze den Text vor dem Speichern.')}</p> : null}
      <div className="design-voice-actions"><button type="button" className="secondary-button" disabled={voice.state === 'opening' || voice.state === 'working' || saving} onClick={voice.toggle}>{t(voice.state === 'working' ? 'Transkribiere…' : voice.state === 'recording' ? 'Aufnahme beenden' : 'Wunsch aufnehmen')}</button>
        {busy && <button type="button" className="secondary-button" onClick={voice.cancel}>{t('Aufnahme verwerfen')}</button>}
        <span role="status">{voice.state === 'recording' ? t('Aufnahme läuft · maximal 60 Sekunden') : voice.state === 'working' ? t('Lokale Transkription läuft')
          : t(voiceSettings().detect ? 'Diktatsprache: {0} oder automatisch erkannt. Text vor dem Speichern prüfen und bearbeiten.' : 'Diktatsprache: {0}. Text vor dem Speichern prüfen und bearbeiten.',
            LANGUAGE_OPTIONS.find(({ value }) => value === dictationLanguage())!.label)}</span></div>
      <label>{t('Board-Spalte')}<select value={columnId} onChange={(event) => setColumnId(event.target.value)}>{columns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
      {queueState === 'running' ? <p className="inline-error" role="alert">{t('Warteschlange läuft. Pausiere sie vor dem Anlegen dieser Karte.')}</p> : null}
      <div className="design-voice-actions"><button type="submit" className="primary-button" disabled={!candidate || !columnId || !title.trim() || description.trim().length < 3 || description.length > 5000 || busy || saving || queueState === 'running'}>{t(saving ? 'Speichere…' : 'Karte mit Beleg speichern')}</button><button type="button" className="secondary-button" disabled={saving} onClick={onCancel}>{t('Verwerfen')}</button></div>
    </>}
    {voice.error && <p className="inline-error" role="alert">{voice.error}</p>}
    {boardProblem ? <p className="inline-error" role="alert">{t('Karte gespeichert, Board konnte nicht aktualisiert werden: {0}', t.message(boardProblem))}</p> : null}
    {error ? <p className="inline-error" role="alert">{t.message(error)}</p> : null}
  </form>;
}

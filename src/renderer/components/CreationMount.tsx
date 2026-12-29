import { useEffect, useRef, useState } from 'react';
import type { CreationStudioCall, MountRequest, MountResult } from '../../shared/creations';
import { creationPhrases } from '../creations-language';

const messages = {
  'owner': 'Bitte den Owner bitten, das Teamspiel einmal zu verbinden.',
  'conflict': 'Anderes Ziel oder andere Fassung. Erst im Team klären.',
  'blocked': 'Keine Freigabe für diesen Schritt. Prüfe Rechte und Teamserver.',
  'occupied': 'Platz belegt oder Bodenplatte nicht verankert. Wähle eine freie, feste Platte.',
  'live-present': 'Modell in diesem Studio-Fenster geprüft. Team-Synchronisierung noch offen. Prüfe vor dem Rückgängigmachen den letzten Schritt in Studio.',
  'live-unknown': 'Übergabe unklar. In Studio prüfen. Es wird nichts erneut eingefügt.',
  'bind-unknown': 'Das Teamspiel ist möglicherweise schon verbunden. Prüfe das Ziel erneut. Dieser Schritt fügt kein Modell ein.',
  'live-target': 'Ziel nicht bestätigt. Öffne in Studio genau ein Teamspiel direkt über Roblox im Bearbeitungsmodus. Prüfe die Teamverbindung.',
  outside: 'Das Modell ragt aus dem Bereich. Wähle eine größere Fläche oder passe die Höhe an.',
  protected: 'Das Modell berührt einen geschützten Bereich. Bitte die Position ändern.',
  'unavailable': 'Erst die lokale Entwicklungskopie in Roblox Studio öffnen und mit dem Projekt verbinden.',
  'changed': 'Die Vorschau ist nicht mehr aktuell. Bitte erneut prüfen.',
  'selection': 'Genau einen Anschlusspunkt oder ein Bauteil auswählen.',
  'busy': 'Studio ist belegt. Später erneut prüfen.',
  'read-error': 'Die Maße passen nicht. Es wurde nichts eingefügt.',
  'moved': 'Die Auswahl hat sich geändert. Position erneut prüfen.',
  'uncertain': 'Keine Bestätigung von Studio. Erst prüfen, ob das Modell schon da ist.',
  'edited': 'Das Modell ist bereits verändert oder mehrfach vorhanden. Nichts ersetzt.',
  'present': 'Modell im Studio-Fenster geprüft. Speichere die Entwicklungskopie lokal, um die Änderungen zu behalten. Prüfe vor dem Rückgängigmachen den letzten Schritt in Studio.',
  'absent': 'In der Kopie wurde kein passendes Modell gefunden.',
} as const;

export function CreationMount({ call, busy }: { call: CreationStudioCall; busy: boolean }) {
  const t = creationPhrases.useText();
  const [open, setOpen] = useState(false), [pending, setPending] = useState(false);
  const [online, setOnline] = useState(false), [approve, setApprove] = useState(false);
  const [limited, setLimited] = useState(false), [height, setHeight] = useState('24');
  const [result, setResult] = useState<MountResult>(), [token, setToken] = useState('');
  const last = useRef<MountRequest | null>(null), epoch = useRef(0);
  useEffect(() => () => {
    epoch.current++;
    const stop = last.current;
    if (stop) void window.studio.mountCreation(stop).catch(() => undefined);
    last.current = null;
  }, []);
  if (typeof window.studio.mountCreation !== 'function') return null;
  const ask = async (input: MountRequest) => {
    const ticket = ++epoch.current;
    setPending(true); setApprove(false);
    try {
      const next = await window.studio.mountCreation(input);
      if (ticket !== epoch.current) {
        if (next.status === 'preview') void window.studio.mountCreation({ ...call, action: 'cancel', token: next.token }).catch(() => undefined);
        return;
      }
      last.current = next.status === 'preview' ? { ...call, action: 'cancel', token: next.token } : null;
      if (next.status === 'preview') setToken(next.token);
      setResult(next);
    } catch {
      if (ticket === epoch.current) {
        if (input.action === 'bind') setResult({ status: 'bind-unknown' });
        else setResult({ status: online ? input.action === 'confirm' ? 'live-unknown' : 'live-target' : input.action === 'inspect' ? 'unavailable' : 'uncertain' });
      }
    }
    finally { if (ticket === epoch.current) setPending(false); }
  };
  if (!open) return <button type="button" className="text-button" disabled={busy} onClick={() => setOpen(true)}>{t(call.team ? 'In Studio platzieren' : 'In Kopie platzieren')}</button>;
  const cancel = async () => {
    const stop = last.current;
    if (pending && !stop) return;
    const ticket = ++epoch.current;
    if (stop) {
      last.current = null;
      let info: MountResult;
      try { info = await window.studio.mountCreation(stop); }
      catch { info = { status: 'uncertain' }; }
      if (ticket !== epoch.current) return;
      setPending(false);
      // A completed binding and a cancellation can cross on the way back from the main process.
      if (info.status === 'bind-unknown' || pending && result?.status === 'preview' && result.live?.bind) {
        setResult({ status: 'bind-unknown' });
        return;
      }
      if (info.status === 'uncertain' || info.status === 'live-unknown') { setResult(info); return; }
    }
    setResult(undefined); setToken(''); setOpen(false); setOnline(false); setApprove(false); setLimited(false);
  };
  const ready = result?.status === 'preview', check = result?.status === 'uncertain';
  const liveReady = ready && !!result.live && !result.live.bind;
  const finished = result?.status === 'live-present' || result?.status === 'live-unknown' || result?.status === 'present' || result?.status === 'edited';
  return <section className="creation-mount" aria-label={t(call.team ? 'In Studio platzieren' : 'In Kopie platzieren')} aria-busy={pending}>
    {!ready && !finished && !check && <fieldset disabled={busy || pending}>
      {call.team && <label><select aria-label={t('In Studio platzieren')} value={online ? 'team' : 'copy'}
        onChange={event => { const live = event.target.value === 'team'; setOnline(live); setLimited(live); setResult(undefined); }}>
        <option value="copy">{t('Entwicklungskopie')}</option>
        <option value="team">{t('Teamspiel')}</option>
      </select></label>}
      <label><input type="checkbox" checked={limited} disabled={online} onChange={event => { setLimited(event.target.checked); setResult(undefined); }} /> {t('Auf die gewählte Fläche begrenzen')}</label>
      {limited && <label>{t('Maximale Höhe in Studs')} <input type="number" min={1} max={2048} step={1} value={height} onChange={event => setHeight(event.target.value)} /></label>}
    </fieldset>}
    <div role="status" className="creation-note">
      {ready ? <>
        <strong>{result.place}</strong>
        {result.live && <span>Game ID {result.live.gameId} · Place ID {result.live.placeId}</span>}
        {result.live?.bind && <span>{t('Damit legst du das Ziel für das Projekt fest. Es wird noch nichts eingefügt.')}</span>}
        {result.nameOnly && <span>{t('Studio meldet nur den Dateinamen. Prüfe den Ordner im Studio-Fenster.')}</span>}
        <span>{result.name} · {t('{0} Studs', result.at.map(n => n.toLocaleString(t.language, { maximumFractionDigits: 3 })).join(' / '))}</span>
        {result.area && <span>{t('Bereich · {0} Studs', result.area.size.map(n => n.toLocaleString(t.language)).join(' × '))}</span>}
        {!!result.area?.exclusions.length && <span>{t('Ausgenommen · {0}', result.area.exclusions.join(', '))}</span>}
        {!result.live?.bind && <span>{t('Einmal einfügen bis {0}', new Date(result.expires).toLocaleTimeString(t.language))}</span>}
        <span>{t('{0} {0|Teil|Teile}', result.parts)} · {t('Neues Modell ohne Skripte. Bestehende Teile bleiben erhalten.')}</span>
      </> : result && result.status !== 'cancelled' && (!limited || result.status !== 'selection') ? t(messages[result.status]) :
        limited ? t('Erst die Bodenplatte auswählen. Der rechteckige Bereich über ihr gilt. Bis zu zwölf weitere Teile, Modelle oder Ordner lassen sich aussparen.') : t('In der verbundenen Entwicklungskopie einen Anschlusspunkt oder ein Bauteil auswählen. Für Bauteile gilt die Mitte der Oberseite.')}
    </div>
    {liveReady && <label><input type="checkbox" checked={approve} disabled={pending}
      onChange={event => setApprove(event.target.checked)} /> {t('Dieses Modell einmal im offenen Teamspiel ergänzen')}</label>}
    {!finished && <button type="button" className="secondary-button" disabled={busy || pending || liveReady && !approve || limited && (!Number.isInteger(Number(height)) || Number(height) < 1 || Number(height) > 2048)} onClick={() => void ask(
      ready ? { ...call, action: result.live?.bind ? 'bind' : 'confirm', token, confirmed: true } :
      check ? { ...call, action: 'verify', token } : { ...call, action: 'inspect', ...(online && { live: true as const }), ...(limited && { limitHeight: Number(height) }) })}>
      {ready ? t(result.live?.bind ? 'Als Teamspiel verbinden' : liveReady ? 'Ins Teamspiel einfügen' : 'Einfügen') : check ? t('Nur prüfen') : t('Position prüfen')}
    </button>}
    <button type="button" className="text-button" disabled={pending && !ready} onClick={() => void cancel()}>{t(finished || check ? 'Schließen' : 'Abbrechen')}</button>
  </section>;
}

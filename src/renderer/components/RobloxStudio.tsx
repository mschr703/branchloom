import { useEffect, useId, useRef, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import type { CardStudio, ProjectStudio } from '../../shared/roblox-studio';
import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { shownFailure } from '../phrase-book';
import { canSelectStudioGame, studioCopy } from '../studio-copy';
import { robloxStudioPhrases } from './roblox-studio-language';
import { SettingGroup, SettingRow, SettingSaved } from './SettingRows';

type Speak = ReturnType<typeof robloxStudioPhrases.speak>;

function changedWindow({ state, place, open }: ProjectStudio) {
  return state === 'elsewhere' && place?.key.startsWith('file:') &&
    open.some(game => game.saved && game.key.startsWith('file:') && game.key !== place.key && game.name === place.name);
}

export function situation(t: Speak, project: ProjectStudio): string {
  const { place, state, open, shared } = project;
  if (shared && place && !canSelectStudioGame(shared, place.key)) return studioCopy(t.language)('replace');
  if (state === 'missing') return t('Roblox Studio ist auf diesem Computer nicht installiert.');
  if (state === 'unsupported') return t('Roblox Studio gibt es nur für Windows und macOS.');
  if (state === 'checking') return t('Die Verbindung wird geprüft …');
  if (changedWindow(project)) return studioCopy(t.language)('reselect');
  if (shared && (!place || state === 'elsewhere') && !open.some(game => game.saved && canSelectStudioGame(shared, game.key))) return studioCopy(t.language)('openCopy');
  if (!open.length) return t('Öffne dein Spiel in Roblox Studio. Schalte dort unter Assistent, „…“, Einstellungen, MCP-Server „Studio als MCP-Server aktivieren“ ein.');
  if (!place) return open.some(({ saved }) => saved) ? t('Wähle das Spiel, in dem die Karten arbeiten.')
    : t('Speichere dein Spiel in Studio zuerst, bei Roblox oder als Datei. Nur dann gibt es eine Fassung zum Zurückholen.');
  if (state === 'busy') return t('Gerade arbeitet eine Karte in Studio.');
  if (state === 'twice') return t('Dieses Spiel ist in Studio zweimal offen. Schließe eines der Fenster.');
  if (state === 'playing') return t('In Studio läuft gerade das Testspiel. Karten warten, bis es beendet ist.');
  if (state === 'ready') return t('Verbunden. Du siehst in Studio live, was der Agent baut.');
  return t('Dieses Spiel ist in Studio nicht offen. Karten warten, bis du es öffnest.');
}

interface StudioSettingsProps {
  projectId: string; language: LanguagePreference;
  /** Claude Code needs command access. Codex has a separate per-game grant. */
  allowed: boolean;
}

/** A native file picker may still be open when the project changes. Keep its result with that project. */
export function RobloxStudioSettings(props: StudioSettingsProps) {
  return <StudioSettings key={props.projectId} {...props} />;
}

function StudioSettings({ projectId, language, allowed }: StudioSettingsProps) {
  const t = robloxStudioPhrases.speak(language), copyText = studioCopy(language), row = useId();
  const [current, setCurrent] = useState<ProjectStudio | null>(null);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copy, setCopy] = useState<'pending' | 'failed' | 'changed' | { file: string; shared: boolean }>();
  const copying = useRef(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);

  useEffect(() => {
    if (typeof window.studio?.projectStudio !== 'function') return;
    let active = true;
    const read = async () => {
      const known = await window.studio.projectStudio({ projectId, look: false });
      if (!active) return;
      setCurrent(known);
      if (known.state === 'missing' || known.state === 'unsupported') return;
      setLooking(true);
      const seen = await window.studio.projectStudio({ projectId, look: true });
      if (active) setCurrent(seen);
    };
    void read().catch((reason: unknown) => { if (active) setError(failureText(reason)); }).finally(() => { if (active) setLooking(false); });
    return () => { active = false; };
  }, [projectId, again]);
  // Somebody comes back from Studio, where a game was opened or the connection turned on.
  useEffect(() => {
    const back = () => setAgain(count => count + 1);
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, []);

  const { place = null, open = [], shared = false } = current ?? {};
  const switched = current && changedWindow(current);
  const copies = open.filter(({ key, saved }) => canSelectStudioGame(shared, key) && (!shared || saved));
  // Only the main process can verify a team's local copies. Keep obsolete links for removal only.
  const selectable = (key: string) => !(switched && place?.key === key) && (!shared || copies.some(game => game.key === key));
  const games = place && !copies.some(({ key }) => key === place.key) ? [{ ...place, saved: true }, ...copies] : copies;
  const disabled = busy || looking || copy === 'pending';
  const created = typeof copy === 'object' && copy.shared === shared && copy.file;

  async function createCopy() {
    if (!current || current.projectId !== projectId || disabled || copying.current) return;
    copying.current = true;
    setCopy('pending'); setSaved(false); setError('');
    try {
      const { failure, studioCopy: file } = await window.studio.deviceTools({ action: 'copyStudio', projectId, shared });
      if (failure === 'cancelled') setCopy(undefined);
      else if (failure) setCopy(failure === 'changed' ? 'changed' : 'failed');
      else setCopy(file ? { file, shared } : undefined);
    } catch { setCopy('failed'); }
    finally { copying.current = false; }
  }

  async function choose(key: string, codex = false) {
    const game = games.find(item => item.key === key);
    if (!current || current.projectId !== projectId || disabled || copying.current || (key && (!game?.saved || !selectable(key)))) return;
    setBusy(true); setSaved(false); setError('');
    try {
      setCurrent(await window.studio.setProjectStudio({ projectId, shared, place: game ? { key: game.key, name: game.name } : null, ...(codex && { codex }) }));
      if (key && key !== place?.key) setCopy(undefined);
      setSaved(true);
    }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); }
  }

  if (!current && !error || current && !current.place && (current.state === 'missing' || current.state === 'unsupported')) return null;
  return <SettingGroup icon={Gamepad2} title="Roblox Studio" className="roblox-studio-settings" hint={copyText(shared ? 'grants' : 'personal')}
    action={<SettingSaved>{saved ? t('Gespeichert') : ''}</SettingSaved>}>
    {current && <SettingRow label={shared ? copyText('localCopy') : t('Spiel')} id={row} hint={created && !place ? null : situation(t, current)}>
      <select aria-labelledby={row} value={place?.key ?? ''} disabled={disabled} onChange={event => void choose(event.target.value)}>
        <option value="">{t('Nicht verwenden')}</option>
        {games.map(({ key, name, saved: kept }) => <option key={key} value={key} disabled={!kept || !selectable(key)}>
          {switched && place?.key === key ? copyText('oldWindow', name) : kept ? name : t('{0} (erst speichern)', name)}
        </option>)}
      </select>
    </SettingRow>}
    {current && place && selectable(place.key) && <SettingRow label={t('Codex darf dieses Spiel bearbeiten')} id={row + '-codex'}
      hint={t('Gilt für Karten dieses Projekts auf diesem Gerät, auch bei automatischen Starts.')}>
      <input type="checkbox" disabled={disabled} aria-labelledby={row + '-codex'} checked={!!current.codex}
        onChange={event => void choose(place.key, event.target.checked)} />
    </SettingRow>}
    {current && place && selectable(place.key) && !allowed && <small>{t('Dafür braucht Claude Code oben „Dateien und Befehle“.')}</small>}
    {current && <div className="setting-actions">
      {typeof window.studio.deviceTools === 'function' && current.state !== 'unsupported' && current.state !== 'missing' &&
        <button type="button" className="secondary-button" disabled={disabled} aria-busy={copy === 'pending'} onClick={() => void createCopy()}>
          {copyText(copy === 'pending' ? 'creating' : 'create')}
        </button>}
      <button type="button" className="text-button" disabled={disabled} onClick={() => setAgain(count => count + 1)}>{t('Erneut suchen')}</button>
    </div>}
    <p role="status" style={{ overflowWrap: 'anywhere' }}>{created && <>
      {copyText('created', created)}{!shared && ' ' + copyText('unchanged')}
    </>}</p>
    {(copy === 'failed' || copy === 'changed') && <p role="alert">{copyText(copy)}</p>}
    {error && <p role="alert">{shownFailure(language, error)}</p>}
  </SettingGroup>;
}

/** Whether this card works in Studio, right where its agent starts. It only shows where the project uses Studio. `onChange` comes after another choice was kept. */
export function CardStudioChoice({ projectId, cardId, language, disabled, onChange, known, onSaving }: {
  projectId: string; cardId: string; language: LanguagePreference; disabled: boolean; onChange: (uses: boolean) => void;
  known?: CardStudio; onSaving?: (saving: boolean) => void;
}) {
  const t = robloxStudioPhrases.speak(language);
  const [current, setCurrent] = useState<CardStudio | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setCurrent(null); setError('');
    if (known) { setCurrent(known); return; }
    if (typeof window.studio?.cardStudio !== 'function') return;
    void window.studio.cardStudio({ projectId, cardId }).then(value => { if (active) setCurrent(value); })
      .catch((reason: unknown) => { if (active) setError(failureText(reason)); });
    return () => { active = false; };
  }, [projectId, cardId, known]);

  async function choose(uses: boolean) {
    if (busy) return;
    setBusy(true); setError(''); onSaving?.(true);
    try { setCurrent(await window.studio.setCardStudio({ projectId, cardId, uses })); onChange(uses); }
    catch (reason) { setError(failureText(reason)); }
    finally { setBusy(false); onSaving?.(false); }
  }

  return <>
    {current && current.uses !== null && <label className="run-supplement-choice card-studio-choice">
      <input type="checkbox" checked={current.uses} disabled={disabled || busy} onChange={event => void choose(event.currentTarget.checked)} />
      <span>{t('In Roblox Studio arbeiten')}<small>{t('Ohne Haken läuft die Karte neben anderen und ändert nichts im Spiel.')}</small></span>
    </label>}
    {error && <p className="inline-error" role="alert">{shownFailure(language, error)}</p>}
  </>;
}

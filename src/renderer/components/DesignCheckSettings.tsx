import { useEffect, useId, useRef, useState } from 'react';
import { MAX_SURFACE_FILES, MAX_SURFACE_LINES, type DesignCheckSettings as Settings, type DesignCheckSettingsView } from '../../shared/design-check';
import { useDesignCheckText } from './design-check-language';
import './design-check.css';

type Draft = { also: string; except: string; files: string; lines: string };
const draftOf = ({ rules, limits }: Settings): Draft => ({ also: rules.also.join('\n'), except: rules.except.join('\n'), files: String(limits.files), lines: String(limits.lines) });
const list = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** What counts as design is a fact about the project, so it is set once and not on every card. */
export function DesignCheckSettings({ projectId }: { projectId: string }) {
  const t = useDesignCheckText();
  const id = useId();
  const [view, setView] = useState<DesignCheckSettingsView>();
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const open = useRef(true);

  useEffect(() => {
    open.current = true;
    void window.studio.designCheck({ action: 'settings', projectId }).then(next => { if (open.current) setView(next); }, reason => { if (open.current) setError(messageOf(reason)); });
    return () => { open.current = false; };
  }, [projectId]);

  async function save(change: Partial<Settings>, done?: () => void) {
    if (!view || busy) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      const next = await window.studio.designCheck({ action: 'save', projectId, revision: view.revision, settings: { ...view.settings, ...change } });
      if (!open.current) return;
      setView(next); setSaved(true); done?.();
    } catch (reason) {
      if (!open.current) return;
      setError(messageOf(reason));
      // What was typed stays. The next click then saves over the newest version.
      const current = await window.studio.designCheck({ action: 'settings', projectId }).catch(() => undefined);
      if (open.current && current) setView(current);
    } finally { if (open.current) setBusy(false); }
  }

  const shown = view && (draft ?? draftOf(view.settings));
  const dirty = view && draft && JSON.stringify(draft) !== JSON.stringify(draftOf(view.settings));
  const edit = (part: Partial<Draft>) => { setSaved(false); setDraft({ ...shown!, ...part }); };
  const number = (name: 'files' | 'lines', label: string, most: number) => <label>{label}
    <input type="number" name={name} min={1} max={most} step={1} required value={shown![name]} disabled={busy} onChange={event => edit({ [name]: event.currentTarget.value })} /></label>;
  const rules = (name: 'also' | 'except', label: string, example: string) => <label>{label}
    <textarea name={name} rows={3} spellCheck={false} value={shown![name]} disabled={busy} aria-describedby={`${id}-${name}`} onChange={event => edit({ [name]: event.currentTarget.value })} />
    <small id={`${id}-${name}`}>{t.rich('Eine Zeile je Ordner, Endung oder Muster, zum Beispiel {0}', <code>{example}</code>)}</small></label>;

  return <section className="design-check-settings" aria-labelledby={`${id}-title`} aria-busy={busy || undefined}>
    <header><h3 id={`${id}-title`}>{t('Designprüfung')}</h3><span role="status">{saved ? t('Gespeichert') : ''}</span></header>
    <p>{t('Nach der Arbeit liest Branchloom in Git, welche Designdateien eine Karte wirklich geändert hat. Titel und Beschreibung zählen dafür nicht. Von selbst startet nichts.')}</p>
    {error && <p className="inline-error" role="alert">{t.message(error)}</p>}
    {!view && !error && <p>{t('Einstellung wird geladen …')}</p>}
    {view && shown && <>
      <label className="design-check-mode">{t('Nach größerer Designarbeit')}
        <select value={view.mode === 'off' ? 'off' : ''} disabled={busy} onChange={event => void save({ mode: event.currentTarget.value === 'off' ? 'off' : null })}>
          <option value="">{t('Designprüfung vorschlagen')}</option>
          <option value="off">{t('Nichts vorschlagen')}</option>
        </select></label>
      {view.mode !== 'off' && <form onSubmit={event => {
        event.preventDefault();
        void save({ rules: { also: list(shown.also), except: list(shown.except) }, limits: { files: Number(shown.files), lines: Number(shown.lines) } }, () => setDraft(undefined));
      }}>
        <fieldset><legend>{t('Als größer zählt Arbeit ab')}</legend>
          {number('files', t('Designdateien'), MAX_SURFACE_FILES)}{number('lines', t('Geänderte Zeilen'), MAX_SURFACE_LINES)}
          <p>{t('Beides muss erreicht sein. Ein neues 3D-Modell zählt immer als größer.')}</p></fieldset>
        <details open={Boolean(view.settings.rules.also.length || view.settings.rules.except.length) || undefined}><summary>{t('Was als Design zählt')}</summary>
          <p>{t('Von selbst erkannt: Stylesheets, HTML, TSX, JSX, Vue, Svelte, Bilder, Schriften, 3D-Modelle und Oberflächen aus Unity, Godot, Xcode und WPF. Bei Lua, C#, Swift, Kotlin, Dart und GDScript nur Dateien in Ordnern wie „ui“, „gui“, „screens“ oder „components“. Tests zählen nicht.')}</p>
          {rules('also', t('Zählt außerdem'), 'src/client/gui/')}{rules('except', t('Zählt nicht'), '*.stories.tsx')}</details>
        {dirty && <div className="design-check-actions"><button type="submit" className="primary-button small" disabled={busy}>{t('Speichern')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setDraft(undefined)}>{t('Verwerfen')}</button></div>}
      </form>}
    </>}
  </section>;
}

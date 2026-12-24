import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { MAX_REVIEWS_PER_DAY, MAX_SURFACE_FILES, MAX_SURFACE_LINES, type DesignCheckSettings as Settings, type DesignCheckRequest, type DesignCheckSettingsView } from '../../shared/design-check';
import type { PreviewApproval } from '../../shared/design-review';
import type { DesignMode } from '../../shared/design-surface';
import type { DeviceManagerEffort } from '../../shared/device-manager';
import type { AgentPreset, ColumnEffort } from '../../shared/types';
import { AgentModelFields, levelNeedsProof, useCodexModels } from './AgentSetup';
import { CardTestSettings } from './CardTestSettings';
import { useDesignCheckText } from './design-check-language';
import { useDesignReviewText } from './design-review-language';
import './design-check.css';

type Draft = { also: string; except: string; files: string; lines: string };
const draftOf = ({ rules, limits }: Settings): Draft => ({ also: rules.also.join('\n'), except: rules.except.join('\n'), files: String(limits.files), lines: String(limits.lines) });
export const designModes = { larger: 'Von selbst nach größerer Designarbeit', any: 'Von selbst nach jeder Änderung am Design', suggest: 'Nur vorschlagen', off: 'Aus' } as const satisfies Record<DesignMode, string>;
const list = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
type Part = 'test' | 'design' | 'both';
type Save = Extract<DesignCheckRequest, { action: 'save' }>;
type Reviewer = { agentId: string; model: string; effort: ColumnEffort | '' };
const reviewerOf = ({ reviewer }: DesignCheckSettingsView): Reviewer => ({ agentId: reviewer?.id ?? '', model: reviewer?.model ?? '', effort: reviewer?.effort ?? '' });
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** Who reviews is a choice of this device. The model and its level belong to exactly this agent. */
function ReviewerForm({ view, busy, onEdit, save }: { view: DesignCheckSettingsView; busy: boolean; onEdit: () => void; save: (reviewer: Save['reviewer'], done: () => void) => void }) {
  const t = useDesignCheckText();
  const r = useDesignReviewText();
  const [draft, setDraft] = useState<Reviewer>();
  const edit = (next: Reviewer) => { onEdit(); setDraft(next); };
  const saved = reviewerOf(view);
  const shown = draft ?? saved;
  const agent = view.reviewers.find(item => item.id === shown.agentId);
  const profile = agent && { ...agent, kind: agent.kind as AgentPreset['kind'] };
  const codex = useCodexModels(agent?.kind === 'codex');
  const dirty = JSON.stringify(shown) !== JSON.stringify(saved);
  const unproven = levelNeedsProof(profile, shown, view.reviewer && { agentId: view.reviewer.id, model: view.reviewer.model, effort: view.reviewer.effort }, codex.models, 'review');
  if (!view.reviewers.length) return <p>{r('Prüfen können Codex und Claude Code. Aktiviere eines davon unter „Agenten“, ohne eigene Startoptionen.')}</p>;
  return <form className="design-check-reviewer" onSubmit={event => {
    event.preventDefault();
    save(shown.agentId ? { agentId: shown.agentId, model: shown.model.trim() || null, effort: (shown.effort || null) as DeviceManagerEffort | null } : null, () => setDraft(undefined));
  }}>
    <label>{r('Wer prüft')}<select name="reviewer" value={shown.agentId} disabled={busy} onChange={event => edit({ agentId: event.currentTarget.value, model: '', effort: '' })}>
      <option value="">{r('Noch niemand')}</option>
      {view.reviewers.map(item => <option key={item.id} value={item.id}>{[item.name, item.model].filter(Boolean).join(' · ')}</option>)}</select></label>
    {profile && <AgentModelFields profile={profile} model={shown.model} effort={shown.effort} codex={codex} place="review" name={r('Wer prüft')} disabled={busy}
      onModel={model => edit({ ...shown, model })} onEffort={effort => edit({ ...shown, effort })} />}
    <p>{r('Diese Wahl gilt nur auf diesem Gerät. Der Prüfer liest nur und kann nichts ändern.')}</p>
    {dirty && <div className="design-check-actions"><button type="submit" className="primary-button small" disabled={busy || unproven}>{t('Speichern')}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => setDraft(undefined)}>{t('Verwerfen')}</button></div>}
  </form>;
}

/** Calling the page runs a command of the project. What is shown here is exactly what gets approved. */
function PageCall({ pages: { state, preview }, busy, save }: { pages: PreviewApproval; busy: boolean; save: (pages: string | null) => void }) {
  const r = useDesignReviewText();
  const command = preview && <p>{r.rich('Branchloom startet dafür die Vorschau der Karte und beendet sie danach: {0}', <code>{preview.command}</code>)}</p>;
  if (state === 'changed') return <div className="design-check-pages">
    <p>{r('Die Vorschau wurde seit deiner Freigabe geändert. Bis zu einer neuen Freigabe wird keine Seite aufgerufen.')}</p>{command}
    <div className="design-check-actions"><button type="button" className="secondary-button small" disabled={busy} onClick={() => save(preview!.fingerprint)}>{r('Neu freigeben')}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => save(null)}>{r('Nicht mehr aufrufen')}</button></div>
  </div>;
  return <div className="design-check-pages">
    <label><input type="checkbox" name="pages" checked={state === 'on'} disabled={busy || !preview} onChange={event => save(event.currentTarget.checked ? preview!.fingerprint : null)} />
      {r('Vorher die Seite in drei Fenstergrößen aufrufen')}</label>
    {command ?? <p>{r('Dafür braucht das Projekt eine Vorschau. Richte sie im Kartenfenster unter „Karten-Vorschau“ ein.')}</p>}
    {preview && <p>{r('Dabei läuft der Code der Karte auf diesem Gerät. Ein KI-Modell ist nicht beteiligt.')}</p>}
  </div>;
}

/** One round of corrections and one number a day, whoever looked. */
function ReviewLimits({ settings: { rework, perDay }, busy, status, error, onEdit, save }: { settings: Settings; busy: boolean; status: ReactNode; error: ReactNode; onEdit: () => void; save: (settings: Partial<Settings>, done?: () => void) => void }) {
  const t = useDesignCheckText();
  const id = useId();
  const [draft, setDraft] = useState<string>();
  return <section className="design-check-settings review-both-settings" aria-labelledby={id} aria-busy={busy || undefined}>
    <header><h3 id={id}>{t('Für beide Prüfungen')}</h3>{status}</header>
    {error}
    <label className="design-check-mode">{t('Wenn eine Prüfung etwas findet')}
      <select name="rework" value={rework} disabled={busy} onChange={event => save({ rework: event.currentTarget.value as Settings['rework'] })}>
        <option value="once">{t('Der Agent bessert einmal von selbst nach')}</option>
        <option value="ask">{t('Erst fragen')}</option>
      </select></label>
    <form onSubmit={event => { event.preventDefault(); save({ perDay: Number(draft) }, () => setDraft(undefined)); }}>
      <label className="design-check-day">{t('Höchstens am Tag')}
        <input type="number" name="perDay" min={1} max={MAX_REVIEWS_PER_DAY} step={1} required value={draft ?? perDay} disabled={busy} onChange={event => { onEdit(); setDraft(event.currentTarget.value); }} /></label>
      {draft !== undefined && draft !== String(perDay) && <div className="design-check-actions"><button type="submit" className="primary-button small" disabled={busy}>{t('Speichern')}</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => setDraft(undefined)}>{t('Verwerfen')}</button></div>}
    </form>
  </section>;
}

/** What happens after the work of every card: the test and whoever reads it, then the design review. Both are facts about the project, so they are set once. */
export function DesignCheckSettings({ projectId }: { projectId: string }) {
  const t = useDesignCheckText();
  const r = useDesignReviewText();
  const id = useId();
  const [view, setView] = useState<DesignCheckSettingsView>();
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Part | null>(null);
  const [error, setError] = useState<{ part: Part; reason: string } | null>(null);
  const open = useRef(true);

  const read = () => window.studio.designCheck({ action: 'settings', projectId });
  useEffect(() => {
    open.current = true;
    void window.studio.designCheck({ action: 'settings', projectId }).then(next => { if (open.current) setView(next); }, reason => { if (open.current) setError({ part: 'design', reason: messageOf(reason) }); });
    return () => { open.current = false; };
  }, [projectId]);

  async function change(part: Part, act: (view: DesignCheckSettingsView) => Promise<DesignCheckSettingsView>, done?: () => void) {
    if (!view || busy) return;
    setBusy(true); setError(null); setSaved(null);
    try {
      const next = await act(view);
      if (!open.current) return;
      setView(next); setSaved(part); done?.();
    } catch (reason) {
      if (!open.current) return;
      setError({ part, reason: messageOf(reason) });
      // What was typed stays. The next click then saves over the newest version.
      const current = await read().catch(() => undefined);
      if (open.current && current) setView(current);
    } finally { if (open.current) setBusy(false); }
  }
  const save = (part: Part, settings: Partial<Settings>, done?: () => void, who?: Pick<Save, 'reviewer' | 'testReviewer'>) =>
    void change(part, view => window.studio.designCheck({ action: 'save', projectId, revision: view.revision, settings: { ...view.settings, ...settings }, ...who }), done);

  const shown = view && (draft ?? draftOf(view.settings));
  const dirty = view && draft && JSON.stringify(draft) !== JSON.stringify(draftOf(view.settings));
  const edit = (part: Partial<Draft>) => { setSaved(null); setDraft({ ...shown!, ...part }); };
  const number = (name: 'files' | 'lines', label: string, most: number) => <label>{label}
    <input type="number" name={name} min={1} max={most} step={1} required value={shown![name]} disabled={busy} onChange={event => edit({ [name]: event.currentTarget.value })} /></label>;
  const rules = (name: 'also' | 'except', label: string, example: string) => <label>{label}
    <textarea name={name} rows={3} spellCheck={false} value={shown![name]} disabled={busy} aria-describedby={`${id}-${name}`} onChange={event => edit({ [name]: event.currentTarget.value })} />
    <small id={`${id}-${name}`}>{t.rich('Eine Zeile je Ordner, Endung oder Muster, zum Beispiel {0}', <code>{example}</code>)}</small></label>;

  const status = (part: Part) => <span role="status">{saved === part ? t('Gespeichert') : ''}</span>;
  const refused = (part: Part) => error?.part === part && <p className="inline-error" role="alert">{r.message(error.reason)}</p>;
  return <>
  {view && <CardTestSettings view={view} busy={busy} status={status('test')} error={refused('test')} save={tests => save('test', { tests })}
    look={testReview => save('test', { testReview })} assign={testReviewer => save('test', {}, undefined, { testReviewer })}
    choose={scriptName => void change('test', async () => { await window.studio.setIntegrationTestScript({ projectId, scriptName }); return read(); })} />}
  <section className="design-check-settings" aria-labelledby={`${id}-title`} aria-busy={busy || undefined}>
    <header><h3 id={`${id}-title`}>{t('Designprüfung')}</h3>{status('design')}</header>
    <p>{t('Nach der Arbeit liest Branchloom in Git, welche Designdateien eine Karte wirklich geändert hat. Titel und Beschreibung zählen dafür nicht.')}</p>
    {refused('design')}
    {!view && !error && <p>{t('Einstellung wird geladen …')}</p>}
    {view && shown && <>
      <ReviewerForm view={view} busy={busy} onEdit={() => setSaved(null)} save={(reviewer, done) => save('design', {}, done, { reviewer })} />
      <label className="design-check-mode">{t('Wann geprüft wird')}
        <select value={view.mode} disabled={busy} onChange={event => save('design', { mode: event.currentTarget.value as DesignMode })}>
          {(Object.keys(designModes) as DesignMode[]).map(mode => <option key={mode} value={mode} disabled={!view.reviewer && (mode === 'larger' || mode === 'any')}>{t(designModes[mode])}</option>)}
        </select></label>
      {view.mode !== 'off' && <p>{t(view.reviewer ? 'Karten mit dem Prüfer oder Label „Design“ werden immer geprüft. Jede Prüfung zählt als laufender Agent.' : 'Von selbst startet erst etwas, wenn du gewählt hast, wer prüft.')}</p>}
      {view.reviewer && <PageCall pages={view.pages} busy={busy} save={pages => save('design', { pages })} />}
      {view.mode !== 'off' && <form onSubmit={event => {
        event.preventDefault();
        save('design', { rules: { also: list(shown.also), except: list(shown.except) }, limits: { files: Number(shown.files), lines: Number(shown.lines) } }, () => setDraft(undefined));
      }}>
        {view.mode !== 'any' && <fieldset><legend>{t('Als größer zählt Arbeit ab')}</legend>
          {number('files', t('Designdateien'), MAX_SURFACE_FILES)}{number('lines', t('Geänderte Zeilen'), MAX_SURFACE_LINES)}
          <p>{t('Beides muss erreicht sein. Ein neues 3D-Modell zählt immer als größer.')}</p></fieldset>}
        <details open={Boolean(view.settings.rules.also.length || view.settings.rules.except.length) || undefined}><summary>{t('Was als Design zählt')}</summary>
          <p>{t('Von selbst erkannt: Stylesheets, HTML, TSX, JSX, Vue, Svelte, Bilder, Schriften, 3D-Modelle und Oberflächen aus Unity, Godot, Xcode und WPF. Bei Lua, C#, Swift, Kotlin, Dart und GDScript nur Dateien in Ordnern wie „ui“, „gui“, „screens“ oder „components“. Tests zählen nicht.')}</p>
          {rules('also', t('Zählt außerdem'), 'src/client/gui/')}{rules('except', t('Zählt nicht'), '*.stories.tsx')}</details>
        {dirty && <div className="design-check-actions"><button type="submit" className="primary-button small" disabled={busy}>{t('Speichern')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => setDraft(undefined)}>{t('Verwerfen')}</button></div>}
      </form>}
    </>}
  </section>
  {view && ((view.reviewer && view.mode !== 'off') || (view.testReviewer && view.settings.testReview !== 'off')) && <ReviewLimits settings={view.settings} busy={busy} status={status('both')} error={refused('both')}
    onEdit={() => setSaved(null)} save={(settings, done) => save('both', settings, done)} />}
  </>;
}

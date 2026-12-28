import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ListChecks, SwatchBook } from 'lucide-react';
import { MAX_REVIEWS_PER_DAY, MAX_SURFACE_FILES, MAX_SURFACE_LINES, type DesignCheckSettings as Settings, type DesignCheckRequest, type DesignCheckSettingsView } from '../../shared/design-check';
import type { PreviewApproval } from '../../shared/design-review';
import type { DesignMode } from '../../shared/design-surface';
import type { DeviceManagerEffort } from '../../shared/device-manager';
import type { AgentPreset, ColumnEffort } from '../../shared/types';
import { AgentModelFields, AgentSetupLine, levelNeedsProof, useCodexModels } from './AgentSetup';
import { useCardTestText } from './card-test-language';
import { reviewerName } from './DesignReviewResult';
import { CardTestSettings } from './CardTestSettings';
import { useDesignCheckText } from './design-check-language';
import { useDesignReviewText } from './design-review-language';
import { SettingGroup, SettingRow, SettingSaved, SettingSelect, SettingSwitch } from './SettingRows';
import './project-checks.css';

type Draft = { also: string; except: string; files: string; lines: string };
const draftOf = ({ rules, limits }: Settings): Draft => ({ also: rules.also.join('\n'), except: rules.except.join('\n'), files: String(limits.files), lines: String(limits.lines) });
export const designModes = { larger: 'Von selbst nach größerer Designarbeit', any: 'Von selbst nach jeder Änderung am Design', suggest: 'Nur vorschlagen', off: 'Aus' } as const satisfies Record<DesignMode, string>;
const list = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
type Part = 'test' | 'design' | 'both';
type Save = Extract<DesignCheckRequest, { action: 'save' }>;
type Reviewer = { agentId: string; model: string; effort: ColumnEffort | '' };
const reviewerOf = (reviewer: DesignCheckSettingsView['reviewer']): Reviewer => ({ agentId: reviewer?.id ?? '', model: reviewer?.model ?? '', effort: reviewer?.effort ?? '' });
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** Shown only while something was typed that is not kept yet. */
function Unsaved({ busy, blocked = false, onDiscard }: { busy: boolean; blocked?: boolean; onDiscard: () => void }) {
  const t = useDesignCheckText();
  return <div className="setting-more"><div className="setting-actions"><button type="submit" className="primary-button small" disabled={busy || blocked}>{t('Speichern')}</button>
    <button type="button" className="text-button" disabled={busy} onClick={onDiscard}>{t('Verwerfen')}</button></div></div>;
}

/** Who reviews is a choice of this device. The model and its level belong to exactly this agent. */
type RoleView = Pick<DesignCheckSettingsView, 'reviewer' | 'testReviewer' | 'reviewers'> & { ownTestReviewer?: boolean };
export function ReviewerForm({ view, test, busy, onEdit, save, assign }: {
  view: RoleView;
  test?: boolean;
  busy: boolean;
  onEdit: () => void;
  save: (reviewer: NonNullable<Save['reviewer']> | null, done: () => void) => void;
  assign?: (id: string | null) => void;
}) {
  const r = useDesignReviewText(), t = useCardTestText();
  const current = test ? view.testReviewer : view.reviewer;
  const missing = test && view.ownTestReviewer && !current;
  const [draft, setDraft] = useState<Reviewer>();
  const edit = (next: Reviewer) => { onEdit(); setDraft(next); };
  const saved = reviewerOf(test && !view.ownTestReviewer ? null : current);
  if (missing) saved.agentId = 'unavailable';
  const shown = draft ?? saved;
  const agent = view.reviewers.find(item => item.id === shown.agentId);
  const profile = agent && { ...agent, kind: agent.kind as AgentPreset['kind'] };
  const codex = useCodexModels(agent?.kind === 'codex');
  const dirty = JSON.stringify(shown) !== JSON.stringify(saved);
  const unproven = levelNeedsProof(profile, shown, current && { agentId: current.id, model: current.model, effort: current.effort }, codex.models, 'review');
  const label = test ? t('Wer die Tests prüft') : r('Wer prüft');
  const empty = test ? t('Wie bei der Designprüfung: {0}', view.reviewer?.name ?? r('Noch niemand')) : r('Noch niemand');
  const linked = test && !shown.agentId && view.reviewer;
  const base = linked ? view.reviewers.find(item => item.id === linked.id) : undefined;
  if (!view.reviewers.length) return test ? null : <p>{r('Prüfen können Codex und Claude Code. Aktiviere eines davon unter „Agenten“, ohne eigene Startoptionen.')}</p>;
  return <form className="reviewer-choice" onSubmit={event => {
    event.preventDefault();
    if (busy || unproven || !dirty || (shown.agentId && !agent)) return;
    save(shown.agentId ? { agentId: shown.agentId, model: shown.model.trim() || null, effort: (shown.effort || null) as DeviceManagerEffort | null } : null, () => setDraft(undefined));
  }}>
    <SettingSelect name={test ? 'testReviewer' : 'reviewer'} label={label}
      hint={test ? (missing ? t('Profil nicht verfügbar. Wähle einen Prüfer.') : current && t('Karten mit dem Prüfer „Funktion“ werden immer geprüft.')) : r('Liest nur und kann nichts ändern.')}
      value={shown.agentId} disabled={busy} onChange={agentId => {
        if (assign) { setDraft(undefined); assign(agentId || null); }
        else edit({ agentId, model: '', effort: '' });
      }}
      options={[['', empty], ...missing ? [['unavailable', t('Profil nicht verfügbar. Wähle einen Prüfer.'), true] as const] : [],
        ...view.reviewers.map(item => [item.id, reviewerName(item)] as const)]} />
    {linked && <div className="reviewer-linked"><AgentSetupLine name={linked.name} kind={linked.kind as AgentPreset['kind']}
      model={linked.model ?? base?.model ?? null} effort={linked.effort} /></div>}
    {profile && <div className="project-checks-model"><AgentModelFields profile={profile} model={shown.model} effort={shown.effort} codex={codex} place="review" name={label} disabled={busy}
      onModel={(model, effort) => edit({ ...shown, model, effort })} onEffort={effort => edit({ ...shown, effort })} /></div>}
    {dirty && <Unsaved busy={busy} blocked={unproven} onDiscard={() => setDraft(undefined)} />}
  </form>;
}

/** Calling the page runs a command of the project. What is shown here is exactly what gets approved. */
function PageCall({ pages: { state, preview }, busy, save }: { pages: PreviewApproval; busy: boolean; save: (pages: string | null) => void }) {
  const r = useDesignReviewText();
  const command = preview && r.rich('Dabei läuft der Code der Karte auf diesem Gerät: {0}', <code>{preview.command}</code>);
  if (state === 'changed') return <div className="setting-more design-check-pages">
    <p>{r('Die Vorschau hat sich geändert. Die Seite wird erst aufgerufen, wenn du sie neu freigibst.')}</p><p>{command}</p>
    <div className="setting-actions"><button type="button" className="secondary-button small" disabled={busy} onClick={() => save(preview!.fingerprint)}>{r('Neu freigeben')}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => save(null)}>{r('Nicht mehr aufrufen')}</button></div>
  </div>;
  return <SettingSwitch name="pages" className="design-check-pages" label={r('Vorher die Seite in drei Fenstergrößen aufrufen')}
    hint={command ?? r('Dafür braucht das Projekt eine Vorschau. Richte sie in einer Karte unter „Testen“ ein.')}
    checked={state === 'on'} disabled={busy || !preview} onChange={on => save(on ? preview!.fingerprint : null)} />;
}

/** One round of corrections and one number a day, whoever looked. */
function ReviewLimits({ settings: { rework, perDay }, busy, status, error, onEdit, save }: { settings: Settings; busy: boolean; status: ReactNode; error: ReactNode; onEdit: () => void; save: (settings: Partial<Settings>, done?: () => void) => void }) {
  const t = useDesignCheckText();
  const id = useId();
  const [draft, setDraft] = useState<string>();
  return <SettingGroup icon={ListChecks} title={t('Für beide Prüfungen')} className="review-both-settings" action={status}>
    {error}
    <SettingSelect name="rework" label={t('Wenn eine Prüfung etwas findet')} value={rework} disabled={busy} onChange={next => save({ rework: next })}
      options={[['once', t('Der Agent bessert einmal von selbst nach')], ['ask', t('Erst fragen')]]} />
    <form onSubmit={event => { event.preventDefault(); save({ perDay: Number(draft) }, () => setDraft(undefined)); }}>
      <SettingRow id={id} label={t('Höchstens am Tag')}>
        <input type="number" name="perDay" aria-labelledby={id} min={1} max={MAX_REVIEWS_PER_DAY} step={1} required value={draft ?? perDay} disabled={busy} onChange={event => { onEdit(); setDraft(event.currentTarget.value); }} /></SettingRow>
      {draft !== undefined && draft !== String(perDay) && <Unsaved busy={busy} onDiscard={() => setDraft(undefined)} />}
    </form>
  </SettingGroup>;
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
  const save = (part: Part, settings: Partial<Settings>, done?: () => void, who?: Pick<Save, 'reviewer' | 'testReviewer' | 'testLevel'>) =>
    void change(part, view => window.studio.designCheck({ action: 'save', projectId, revision: view.revision, settings: { ...view.settings, ...settings }, ...who }), done);

  const shown = view && (draft ?? draftOf(view.settings));
  const dirty = view && draft && JSON.stringify(draft) !== JSON.stringify(draftOf(view.settings));
  const edit = (part: Partial<Draft>) => { setSaved(null); setDraft({ ...shown!, ...part }); };
  const number = (name: 'files' | 'lines', label: string, most: number) => <label><input type="number" name={name} min={1} max={most} step={1} required value={shown![name]} disabled={busy}
    onChange={event => edit({ [name]: event.currentTarget.value })} />{label}</label>;
  const rules = (name: 'also' | 'except', label: string, example: string) => <label>{label}
    <textarea name={name} rows={3} spellCheck={false} value={shown![name]} disabled={busy} aria-describedby={`${id}-${name}`} onChange={event => edit({ [name]: event.currentTarget.value })} />
    <small id={`${id}-${name}`}>{t.rich('Eine Zeile je Ordner, Endung oder Muster, zum Beispiel {0}', <code>{example}</code>)}</small></label>;

  const status = (part: Part) => <SettingSaved>{saved === part ? t('Gespeichert') : ''}</SettingSaved>;
  const refused = (part: Part) => error?.part === part && <p role="alert">{r.message(error.reason)}</p>;
  return <>
  {view && <CardTestSettings view={view} busy={busy} status={status('test')} error={refused('test')} save={tests => save('test', { tests })}
    look={testReview => save('test', { testReview })}
    choose={scriptName => void change('test', async () => { await window.studio.setIntegrationTestScript({ projectId, scriptName }); return read(); })}>
    <ReviewerForm view={view} test busy={busy} onEdit={() => setSaved(null)}
      assign={testReviewer => save('test', {}, undefined, { testReviewer,
        ...(testReviewer && { testLevel: { model: null, effort: null } }) })}
      save={(choice, done) => save('test', {}, done, { testReviewer: choice?.agentId ?? null,
        testLevel: choice ? { model: choice.model, effort: choice.effort } : undefined })} />
  </CardTestSettings>}
  <SettingGroup icon={SwatchBook} title={t('Designprüfung')} hint={t('Ein anderer Agent sieht sich an, was eine Karte am Design geändert hat.')} className="project-design-check" action={status('design')}>
    {refused('design')}
    {!view && !error && <p>{t('Einstellung wird geladen …')}</p>}
    {view && shown && <>
      <ReviewerForm view={view} busy={busy} onEdit={() => setSaved(null)} save={(reviewer, done) => save('design', {}, done, { reviewer })} />
      <SettingSelect name="mode" label={t('Wann geprüft wird')} value={view.mode} disabled={busy} onChange={mode => save('design', { mode })}
        hint={view.mode !== 'off' && t(view.reviewer ? 'Karten mit dem Prüfer oder Label „Design“ werden immer geprüft.' : 'Von selbst startet erst etwas, wenn du gewählt hast, wer prüft.')}
        options={(Object.keys(designModes) as DesignMode[]).map(mode => [mode, t(designModes[mode]), !view.reviewer && (mode === 'larger' || mode === 'any')] as const)} />
      {view.reviewer && <PageCall pages={view.pages} busy={busy} save={pages => save('design', { pages })} />}
      {view.mode !== 'off' && <form onSubmit={event => {
        event.preventDefault();
        save('design', { rules: { also: list(shown.also), except: list(shown.except) }, limits: { files: Number(shown.files), lines: Number(shown.lines) } }, () => setDraft(undefined));
      }}>
        {view.mode !== 'any' && <SettingRow id={`${id}-size`} label={t('Als größer zählt Arbeit ab')} hint={t('Beides muss erreicht sein.')}>
          <span className="project-checks-size" role="group" aria-labelledby={`${id}-size`}>{number('files', t('Dateien'), MAX_SURFACE_FILES)}{number('lines', t('Zeilen'), MAX_SURFACE_LINES)}</span></SettingRow>}
        <details className="project-checks-rules" open={Boolean(view.settings.rules.also.length || view.settings.rules.except.length) || undefined}><summary>{t('Was als Design zählt')}</summary>
          <p>{t('Stylesheets, Oberflächen, Bilder, Schriften und 3D-Modelle erkennt Branchloom von selbst.')}</p>
          {rules('also', t('Zählt außerdem'), 'src/client/gui/')}{rules('except', t('Zählt nicht'), '*.stories.tsx')}</details>
        {dirty && <Unsaved busy={busy} onDiscard={() => setDraft(undefined)} />}
      </form>}
    </>}
  </SettingGroup>
  {view && ((view.reviewer && view.mode !== 'off') || (view.testReviewer && view.settings.testReview !== 'off')) && <ReviewLimits settings={view.settings} busy={busy} status={status('both')} error={refused('both')}
    onEdit={() => setSaved(null)} save={(settings, done) => save('both', settings, done)} />}
  </>;
}

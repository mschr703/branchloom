import { useEffect, useState } from 'react';
import { AudioLines } from 'lucide-react';
import { installedBytes, speechModels, type SpeechModelId, type SpeechModelState, type SpeechSetup } from '../../shared/speech-models';
import { failureText } from '../failure-text';
import { languageLocale, type LanguagePreference } from '../language';
import { fill } from '../shortcut-language';
import { saveVoiceSettings, voiceSettings } from '../voice-settings';
import { SettingIcon } from './SettingRows';
import { speechModelProblem, speechModelText, type SpeechModelText } from './speech-model-language';
import './speech-model-settings.css';

type Action = { label: string; run: () => void; disabled?: boolean; danger?: boolean };

/** What is on this device and what is being downloaded. Null until the app has answered. */
function useSpeechSetup(): SpeechSetup | null {
  const [setup, setSetup] = useState<SpeechSetup | null>(null);
  useEffect(() => {
    let live = true;
    const stop = window.studio.onSpeechSetup(setSetup);
    // Something newer may have been told in the meantime.
    void window.studio.speechSetup().then(first => { if (live) setSetup(current => current ?? first); }, () => undefined);
    return () => { live = false; stop(); };
  }, []);
  return setup;
}

function sizeText(bytes: number, language: LanguagePreference): string {
  const large = bytes >= 1e9;
  return new Intl.NumberFormat(languageLocale(language), { style: 'unit', unit: large ? 'gigabyte' : 'megabyte', maximumFractionDigits: large ? 1 : 0 }).format(bytes / (large ? 1e9 : 1e6));
}

export function SpeechModelSettings({ language }: { language: LanguagePreference }) {
  const t = speechModelText(language), setup = useSpeechSetup();
  const [chosen, setChosen] = useState(() => voiceSettings().model);
  const [refused, setRefused] = useState('');
  if (!setup) return null;
  const ready = setup.models.filter(model => model.status === 'ready').map(model => model.id);
  const used = ready.includes(chosen) ? chosen : ready[0];
  const loading = setup.models.some(model => ['loading', 'checking', 'unpacking'].includes(model.status));
  const choose = (model: SpeechModelId) => { saveVoiceSettings({ model }); setChosen(model); };
  const call = (run: () => Promise<void>) => { setRefused(''); void run().catch((reason: unknown) => setRefused(failureText(reason))); };

  return <div className="speech-models" role="group" aria-labelledby="speech-models-heading">
    <SettingIcon icon={AudioLines} />
    <h4 id="speech-models-heading">{t.title}</h4>
    <p>{t.intro}</p>
    {setup.models.map(model => <SpeechModelRow key={model.id} t={t} language={language} model={model} used={model.id === used} blocked={loading}
      onUse={() => choose(model.id)} call={call}
      onLoad={() => {
        // Whoever downloads a model wants to use it. Only the more accurate one stays in use when the small one joins it.
        if (used !== 'parakeet-v3' && !speechModels[model.id].only) choose(model.id);
        call(() => window.studio.loadSpeechModel(model.id));
      }} />)}
    {refused && <p role="alert">{refused}</p>}
    {setup.free !== null && <p>{fill(t.free, { size: sizeText(setup.free, language) })}</p>}
    {setup.python && <p>{t.python}</p>}
  </div>;
}

function SpeechModelRow({ t, language, model: { id, status, done, total, problem }, used, blocked, onUse, onLoad, call }: {
  t: SpeechModelText; language: LanguagePreference; model: SpeechModelState; used: boolean; blocked: boolean;
  onUse: () => void; onLoad: () => void; call: (run: () => Promise<void>) => void;
}) {
  const [removing, setRemoving] = useState(false);
  const { mode, name, author, license, languages, memory, only } = speechModels[id];
  const size = (bytes: number) => sizeText(bytes, language), disk = size(installedBytes(id));
  const names = new Intl.DisplayNames(languageLocale(language), { type: 'language' });
  const progress = fill(t.loading, { done: size(done), total: size(total) });
  const remove = () => call(() => window.studio.removeSpeechModel(id));
  const load = (label: string): Action => ({ label, run: onLoad, disabled: blocked });
  const askRemove: Action = { label: t.remove, run: () => setRemoving(true) };
  const asking = removing && (status === 'ready' || status === 'damaged');
  // The first button keeps its place, so the focus stays in the row. While asking it is the harmless one.
  const actions: Action[] = asking ? [{ label: t.keep, run: () => setRemoving(false) }, { label: t.remove, danger: true, run: () => { setRemoving(false); remove(); } }]
    : status === 'ready' ? [askRemove]
      : status === 'damaged' ? [load(t.reload), askRemove]
        : status === 'paused' ? [load(t.resume), { label: t.discard, run: remove }]
          : status === 'none' ? [load(t.load)]
            : [{ label: t.cancel, run: () => call(() => window.studio.cancelSpeechModel(id)) }];
  const state = asking ? fill(t.confirm, { size: disk }) : status === 'none' ? '' : status === 'damaged' ? t.incomplete
    : status === 'loading' || status === 'paused' ? progress : t[status];
  const link = (label: string, page: 'origin' | 'license') =>
    <button type="button" className="text-button" onClick={() => call(() => window.studio.openSpeechModelPage(id, page))}>{label}</button>;

  const heading = <span><strong>{t[mode]}</strong><small>{t[`${mode}Hint`]}</small></span>;

  return <section className="speech-model" aria-label={t[mode]}>
    {only ? <div className="speech-model-only">{heading}</div>
      : <label><input type="radio" name="speech-model" checked={used} disabled={status !== 'ready'} onChange={onUse} />{heading}</label>}
    <div className="speech-model-actions">
      {actions.map((action, index) => <button key={index} type="button" className={action.danger ? 'danger-button' : 'secondary-button'} disabled={action.disabled}
        aria-label={`${action.label}: ${t[mode]}`} onClick={action.run}>{action.label}</button>)}
    </div>
    {problem && <p role="alert">{speechModelProblem(problem, language)}</p>}
    {state && <p className="speech-model-state">{state}</p>}
    {['loading', 'checking', 'unpacking'].includes(status) && <progress aria-label={`${t[mode]}: ${status === 'loading' ? t.load : state}`} max={total} value={done} />}
    {/* The size decides whether to load it, the rest is for reference. */}
    <details><summary>{t.details} · {fill(t.sizes, { download: size(total), disk })}</summary><dl>
      <div><dt>{t.model}</dt><dd>{fill(t.by, { name, author })}</dd></div>
      <div><dt>{t.languages}</dt><dd>{new Intl.ListFormat(languageLocale(language)).format(languages.map(code => names.of(code.slice(0, 2))!))}</dd></div>
      <div><dt>{t.memory}</dt><dd>{fill(t.about, { size: size(memory) })}</dd></div>
      <div><dt>{t.license}</dt><dd>{link(license.name, 'license')}</dd></div>
      <div><dt>{t.source}</dt><dd>{t.converted} {link(t.original, 'origin')}</dd></div>
    </dl></details>
  </section>;
}

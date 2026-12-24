import { useUiLanguage } from '../ui-language';
import { chatAgentText } from './chat-agent-language';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { advicePrograms, type AdviceProgram } from '../../shared/advice';
import type { AgentPreset } from '../../shared/types';
import { agentKindName } from './AgentIdentity';
import { agentLabels } from './agent-language';
import { AgentProfileFields, agentProfileInput, emptyAgentDraft, memberPrograms, type AgentProfileDraft } from './AgentProfileFields';
import './member-agent-profile.css';

interface Props {
  disabled: boolean;
  forManager?: boolean;
  onSaved: (profile: AgentPreset) => void;
}

function problemFor(input: ReturnType<typeof agentProfileInput>, t: typeof chatAgentText.de) {
  if (!input.name) return t.needName;
  if (input.model && (input.model.length > 200 || /^-|\s/.test(input.model)))
    return t.modelHint;
  if (input.kind !== 'custom') return '';
  if (!/^(?:[\w.-]+|[A-Za-z]:[\\/].+|\/.+)$/.test(input.command) || input.command.length > 1000)
    return t.commandHint;
  if (!input.args.some(arg => arg.includes('{prompt}')))
    return t.promptHint;
  if (input.args.length > 40 || input.args.some(arg => arg.length > 1000))
    return t.length;
  if (input.args.some(arg => /(?:^|[\s-])(?:api[_.-]?key|token|password|secret|authorization)(?:$|[=\s:])/i.test(arg)))
    return t.secret;
  return '';
}

// Only create a new device profile. Editing an existing launcher here could
// change other projects that already depend on it.
export function MemberAgentProfile({ disabled, onSaved, forManager = false }: Props) {
  const t = chatAgentText[useUiLanguage()];
  const [open, setOpen] = useState(false);
  return <>
    <button className="text-button member-profile-add" type="button" disabled={disabled}
      aria-haspopup="dialog" onClick={() => setOpen(true)}><Plus size={16} aria-hidden="true" />
      {forManager ? t.profile : t.agent}</button>
    {open && <NewProfileDialog disabled={disabled} onSaved={onSaved} forManager={forManager} close={() => setOpen(false)} />}
  </>;
}

function NewProfileDialog({ disabled, onSaved, close, forManager }: Props & { close: () => void }) {
  const language = useUiLanguage();
  const t = chatAgentText[language];
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<AgentProfileDraft>({ ...emptyAgentDraft, command: memberPrograms.codex });
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || disabled) return;
    // The device manager only accepts a standard profile, never a custom launcher.
    const input = agentProfileInput(forManager ? { ...emptyAgentDraft, name: draft.name, role: 'management',
      kind: draft.kind, command: memberPrograms[draft.kind], model: draft.model } : draft);
    const invalid = problemFor(input, t);
    if (invalid) { setProblem(invalid); return; }
    if (forManager && input.model && !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(input.model)) {
      setProblem(t.managerModelHint);
      return;
    }
    pending.current = true;
    setSaving(true); setProblem('');
    try {
      const saved = await window.studio.saveAgent(input);
      // The card, membership or permission may have changed while saving.
      if (!dialog.current?.open) return;
      if (!saved?.id || saved.enabled !== true || saved.kind !== input.kind || saved.name !== input.name ||
        saved.command !== input.command || saved.model !== input.model || !Array.isArray(saved.args) ||
        saved.args.length !== input.args.length || saved.args.some((arg, index) => arg !== input.args[index]))
        throw new Error();
      onSaved(saved);
      close();
    } catch {
      setProblem(t.saveError);
    } finally { pending.current = false; setSaving(false); }
  }
  return <dialog className="member-profile-dialog" ref={dialog} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); if (!pending.current) close(); }}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <form onSubmit={event => void save(event)} autoComplete="off">
      <header><h2 id={title}>{forManager ? t.createProfile : t.createAgent}</h2>
        <p>{t.scope} {forManager
          ? t.setLater : t.teamScope}</p>
      </header>
      <fieldset disabled={disabled || saving}>
        {forManager ? <>
          <label>{t.name}<input name="name" autoFocus required maxLength={80} value={draft.name} placeholder={agentKindName(draft.kind, language)}
            onChange={event => { setDraft({ ...draft, name: event.target.value }); setProblem(''); }} /></label>
          <label>{agentLabels(language)('type')}<select name="kind" value={draft.kind} onChange={event => {
            const kind = event.target.value as AdviceProgram;
            setDraft({ ...draft, kind, command: memberPrograms[kind], model: null }); setProblem('');
          }}>{advicePrograms.map(kind => <option key={kind} value={kind}>{agentKindName(kind, language)}</option>)}</select></label>
          <label>{t.model}<input name="model" maxLength={128} value={draft.model ?? ''} placeholder={t.default}
            onChange={event => { setDraft({ ...draft, model: event.target.value }); setProblem(''); }} /></label>
        </> : <AgentProfileFields draft={draft} member onChange={next => { setDraft(next); setProblem(''); }} />}
      </fieldset>
      {draft.kind !== 'custom' && <p>{t.program} <code>{draft.command}</code> {t.install}</p>}
      {disabled && <p role="status">{t.locked}</p>}
      {problem && <div className="inline-error" role="alert">{problem}</div>}
      <footer>
        <button className="secondary-button" type="button" onClick={close} disabled={saving}>{t.cancel}</button>
        <button className="primary-button" type="submit" disabled={disabled || saving}>
          {saving ? t.saving : forManager ? t.save : t.saveAndSelect}
        </button>
      </footer>
    </form>
  </dialog>;
}

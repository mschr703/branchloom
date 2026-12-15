import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import type { AgentPreset } from '../../shared/types';
import { AgentProfileFields, agentProfileInput, emptyAgentDraft, memberPrograms } from './AgentProfileFields';
import './member-agent-profile.css';

interface Props {
  disabled: boolean;
  forManager?: boolean;
  onSaved: (profile: AgentPreset) => void;
}

function problemFor(input: ReturnType<typeof agentProfileInput>) {
  if (!input.name) return 'Gib dem Profil einen Namen.';
  if (input.model && (input.model.length > 200 || /^-|\s/.test(input.model)))
    return 'Gib eine einzelne Modellkennung ohne Leerzeichen und ohne führenden Bindestrich ein.';
  if (input.kind !== 'custom') return '';
  if (!/^(?:[\w.-]+|[A-Za-z]:[\\/].+|\/.+)$/.test(input.command) || input.command.length > 1000)
    return 'Gib einen Programmnamen oder einen absoluten Pfad an. Argumente gehören ins nächste Feld.';
  if (!input.args.some(arg => arg.includes('{prompt}')))
    return 'Ergänze {prompt} in den Argumenten, damit das Programm die Aufgabe erhält.';
  if (input.args.length > 40 || input.args.some(arg => arg.length > 1000))
    return 'Verwende höchstens 40 Argumente mit jeweils bis zu 1.000 Zeichen.';
  if (input.args.some(arg => /(?:^|[\s-])(?:api[_.-]?key|token|password|secret|authorization)(?:$|[=\s:])/i.test(arg)))
    return 'Entferne Zugangsdaten aus den Argumenten und melde dich direkt im Programm an.';
  return '';
}

// Only create a new device profile. Editing an existing launcher here could
// change other projects that already depend on it.
export function MemberAgentProfile({ disabled, onSaved, forManager = false }: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="text-button member-profile-add" type="button" disabled={disabled}
      aria-haspopup="dialog" onClick={() => setOpen(true)}><Plus size={16} aria-hidden="true" />
      {forManager ? 'Codex-Profil anlegen' : 'Agent anlegen'}</button>
    {open && <NewProfileDialog disabled={disabled} onSaved={onSaved} forManager={forManager} close={() => setOpen(false)} />}
  </>;
}

function NewProfileDialog({ disabled, onSaved, close, forManager }: Props & { close: () => void }) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState({ ...emptyAgentDraft, command: memberPrograms.codex });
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
    // The device manager only accepts a standard Codex profile, never a custom launcher.
    const input = agentProfileInput(forManager ? { ...emptyAgentDraft, name: draft.name, role: 'management',
      command: memberPrograms.codex, model: draft.model } : draft);
    const invalid = problemFor(input);
    if (invalid) { setProblem(invalid); return; }
    if (forManager && input.model && !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(input.model)) {
      setProblem('Verwende eine Modellkennung mit bis zu 128 Buchstaben, Ziffern, Punkten, Bindestrichen oder Unterstrichen.');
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
      setProblem('Speichern nicht bestätigt. Prüfe die lokalen Profile, bevor du es erneut versuchst.');
    } finally { pending.current = false; setSaving(false); }
  }
  return <dialog className="member-profile-dialog" ref={dialog} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); if (!pending.current) close(); }}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <form onSubmit={event => void save(event)} autoComplete="off">
      <header><h2 id={title}>{forManager ? 'Lokales Codex-Profil anlegen' : 'Lokalen Agenten anlegen'}</h2>
        <p>Das Profil steht auf diesem Gerät in allen Projekten zur Verfügung. {forManager
          ? 'Du legst es anschließend separat als Manager fest.' : 'Die Auswahl gilt nur für dich in diesem Teamprojekt.'}</p>
      </header>
      <fieldset disabled={disabled || saving}>
        {forManager ? <>
          <label>Name<input name="name" autoFocus required maxLength={80} value={draft.name} placeholder="Codex"
            onChange={event => { setDraft({ ...draft, name: event.target.value }); setProblem(''); }} /></label>
          <label>Modell (optional)<input name="model" maxLength={128} value={draft.model ?? ''} placeholder="CLI-Standard"
            onChange={event => { setDraft({ ...draft, model: event.target.value }); setProblem(''); }} /></label>
        </> : <AgentProfileFields draft={draft} member onChange={next => { setDraft(next); setProblem(''); }} />}
      </fieldset>
      {draft.kind !== 'custom' && <p>Das Programm <code>{draft.command}</code> muss auf diesem Gerät installiert sein.
        Prüfe vor dem Start, ob du dort angemeldet bist.</p>}
      {disabled && <p role="status">Die Einrichtung ist im Moment gesperrt.</p>}
      {problem && <div className="inline-error" role="alert">{problem}</div>}
      <footer>
        <button className="secondary-button" type="button" onClick={close} disabled={saving}>Abbrechen</button>
        <button className="primary-button" type="submit" disabled={disabled || saving}>
          {saving ? 'Speichert…' : forManager ? 'Profil speichern' : 'Speichern und auswählen'}
        </button>
      </footer>
    </form>
  </dialog>;
}

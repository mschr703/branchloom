import { Camera, Pencil, Trash2, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { profileUnavailable } from '../../shared/team-profile';
import { checkedProjectProfile, projectDescriptionLimit, projectProfileConflict, projectProfileTaken,
  validProjectDescription, validProjectLabel, type ProjectProfile, type ProjectProfileScope } from '../../shared/team-project-profile';
import { projectProfileUpdates } from '../project-profile-events';
import { useUiLanguage } from '../ui-language';
import { makePortrait, memberMonogram, Portrait } from './TeamProfile';
import { teamPeopleText } from './team-people-language';
import { projectProfileText } from './team-project-profile-language';
import './team-project-profile.css';

type Props = {
  scope: ProjectProfileScope;
  name: string;
  editable: boolean;
  showContact?: boolean;
  ownerName?: string;
  onSaved?: () => void;
};

/** Mount a separate read and draft for each membership, including a change on the same device. */
export function TeamProjectProfile(props: Props) {
  const { workspaceId, projectId, expectedMemberId } = props.scope;
  return <ProjectDetails key={[workspaceId, projectId, expectedMemberId, props.editable].join('/')} {...props} />;
}

function ProjectDetails({ scope, name, editable, showContact, ownerName, onSaved }: Props) {
  const language = useUiLanguage();
  const text = projectProfileText(language);
  const [beforeOwner, afterOwner] = text('owner').split('{name}');
  const [profile, setProfile] = useState<ProjectProfile | null>(null);
  const [editing, setEditing] = useState(false);
  const [failed, setFailed] = useState<'unsupported' | 'failed' | null>(null);
  const [retry, setRetry] = useState(0);
  const { workspaceId, projectId, expectedMemberId } = scope;
  useEffect(() => {
    if (editing || typeof window === 'undefined' || !window.studio?.teamProjectProfile) return;
    let active = true;
    let pending = false;
    const read = async () => {
      if (pending) return;
      pending = true;
      try {
        const request = { workspaceId, projectId, expectedMemberId };
        const current = checkedProjectProfile(await window.studio.teamProjectProfile(request), request);
        if (active) { setProfile(current); setFailed(null); }
      } catch (reason) {
        if (active) { setProfile(null); setFailed(String(reason).includes(profileUnavailable) ? 'unsupported' : 'failed'); }
      } finally { pending = false; }
    };
    void read();
    const timer = setInterval(() => { if (!document.hidden) void read(); }, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [workspaceId, projectId, expectedMemberId, name, retry, editing]);

  return <div className="team-project-profile">
    {profile?.picture && <span className="team-project-image"><Portrait value={profile.picture} /></span>}
    <bdi data-project-id={profile?.projectId}>{profile ? profile.name || '…' : name}</bdi>
    {editable && profile && <button type="button" className="text-button" aria-haspopup="dialog"
      onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" />{text('edit')}</button>}
    {profile?.description && <p className="team-project-description"><bdi>{profile.description}</bdi></p>}
    {!editable && showContact && <span className="team-project-contact">
      {beforeOwner}{ownerName && <> (<bdi>{ownerName}</bdi>)</>}{afterOwner}
    </span>}
    {editable && failed && <span role="status">{text(failed)}
      {failed === 'failed' && <button type="button" className="text-button"
        onClick={() => setRetry(value => value + 1)}>{teamPeopleText[language].retry}</button>}
    </span>}
    {editable && editing && profile && createPortal(<ProjectEditor scope={scope} original={profile}
      close={() => setEditing(false)} saved={updated => {
        setProfile(updated); setEditing(false);
        projectProfileUpdates.dispatchEvent(new Event('saved'));
        onSaved?.();
      }} />, document.body)}
  </div>;
}

function ProjectEditor({ scope, original, saved, close }: {
  scope: ProjectProfileScope; original: ProjectProfile; saved: (profile: ProjectProfile) => void; close: () => void;
}) {
  const language = useUiLanguage();
  const text = projectProfileText(language);
  const labels = teamPeopleText[language];
  const title = useId();
  const descriptionHint = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const live = useRef(false);
  const [baseline, setBaseline] = useState(original);
  const [name, setName] = useState(original.name);
  const [description, setDescription] = useState(original.description ?? '');
  const [picture, setPicture] = useState(original.picture);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const next = name.trim() === baseline.name ? baseline.name : name.trim().normalize('NFC');
  const nextDescription = description.trim();
  const descriptionChanged = nextDescription !== (baseline.description ?? '');
  const descriptionValid = validProjectDescription(nextDescription);
  const dirty = next !== baseline.name || picture !== baseline.picture || descriptionChanged;

  useLayoutEffect(() => {
    const node = dialog.current!;
    live.current = true;
    node.showModal();
    return () => { live.current = false; node.close(); };
  }, []);

  async function choose(image: File) {
    setBusy(true); setError('');
    try {
      const pixels = await makePortrait(image);
      if (live.current) setPicture(pixels);
    } catch { if (live.current) setError(labels.photoHint); }
    finally { if (live.current) setBusy(false); }
  }

  async function reload() {
    setBusy(true);
    try {
      const fresh = checkedProjectProfile(await window.studio.teamProjectProfile(scope), scope);
      if (!live.current) return;
      setName(fresh.name); setPicture(fresh.picture); setDescription(fresh.description ?? '');
      setBaseline(fresh); setStale(false); setError('');
    } catch { if (live.current) setError(text('failed')); }
    finally { if (live.current) setBusy(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || stale || !dirty || !descriptionValid) return;
    if (!validProjectLabel(next)) { setError(text('invalid')); return; }
    setBusy(true); setError('');
    try {
      // Older servers only accept name and picture. Omission preserves the saved text, '' clears it.
      const request = { ...scope, change: { expectedRevision: baseline.revision, name: next, picture,
        ...(descriptionChanged ? { description: nextDescription } : {}) } };
      const current = checkedProjectProfile(await window.studio.teamProjectProfile(request), request);
      if (!descriptionChanged && current.description !== baseline.description) throw Error('Invalid project profile.');
      if (live.current) saved(current);
    } catch (reason) {
      if (!live.current) return;
      const message = String(reason);
      if (message.includes(projectProfileConflict)) { setError(text('conflict')); setStale(true); }
      else if (message.includes(projectProfileTaken)) setError(text('taken'));
      else if (message.includes(profileUnavailable)) setError(text('unsupported'));
      else if (message.includes('Invalid request body')) setError(text(descriptionChanged ? 'rejected' : 'invalid'));
      else setError(text('failed'));
    } finally { if (live.current) setBusy(false); }
  }

  return <dialog ref={dialog} className="team-profile-dialog team-project-editor" aria-labelledby={title}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header><h2 id={title}>{text('edit')}</h2>
      <button type="button" className="icon-button" disabled={busy} aria-label={text('close')} onClick={close}><X size={18} /></button>
    </header>
    <form onSubmit={submit}>
      <div className="profile-picture">
        <span className="profile-preview" aria-hidden="true">{picture ? <Portrait value={picture} /> : memberMonogram(next)}</span>
        <div>
          <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp" disabled={busy || stale} onChange={event => {
            const image = event.currentTarget.files?.[0]; event.currentTarget.value = '';
            if (image) void choose(image);
          }} />
          <button type="button" className="secondary-button" disabled={busy || stale} onClick={() => file.current?.click()}>
            <Camera size={16} aria-hidden="true" />{picture ? labels.changePhoto : labels.choosePhoto}
          </button>
          {picture && <button type="button" className="text-button" disabled={busy || stale}
            onClick={() => { setPicture(null); setError(''); }}><Trash2 size={15} aria-hidden="true" />{labels.remove}</button>}
        </div>
      </div>
      <label>{text('name')}<input value={name} onChange={event => { setName(event.currentTarget.value); setError(''); }}
        maxLength={80} required readOnly={stale} disabled={busy} /></label>
      <label>{text('description')}
        <textarea value={description} rows={3} maxLength={projectDescriptionLimit} readOnly={stale} disabled={busy}
          aria-describedby={descriptionHint} aria-invalid={!descriptionValid}
          onChange={event => { setDescription(event.currentTarget.value); setError(''); }} />
      </label>
      <p className="team-project-description-hint" id={descriptionHint}>
        {descriptionValid ? text('singleLine') : <span className="inline-error" role="alert">{text('invalidDescription')}</span>}
        <span>{description.length} / {projectDescriptionLimit}</span>
      </p>
      <p>{text('hint')}</p>
      {error && <div role="alert" className="inline-error">{error}</div>}
      {stale && <button type="button" className="secondary-button" disabled={busy} onClick={reload}>{text('reload')}</button>}
      <footer>
        <button type="button" className="text-button" disabled={busy} onClick={close}>{labels.cancel}</button>
        <button type="submit" className="primary-button" disabled={busy || stale || !dirty || !next || !descriptionValid}>{text('save')}</button>
      </footer>
    </form>
  </dialog>;
}

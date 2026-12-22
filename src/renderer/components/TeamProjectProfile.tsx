import { Camera, Pencil, Trash2, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { profileUnavailable } from '../../shared/team-profile';
import { checkedProjectProfile, projectDescriptionLimit, projectProfileColors, projectProfileConflict, projectProfileTaken,
  validProjectDescription, validProjectLabel, type ProjectProfile, type ProjectProfileColor, type ProjectProfileDetails,
  type ProjectProfileScope } from '../../shared/team-project-profile';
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

const emptyDetails: ProjectProfileDetails = { color: 'none', goal: '', standards: '' };

function sameDetails(a?: ProjectProfileDetails, b?: ProjectProfileDetails) {
  return a?.color === b?.color && a?.goal === b?.goal && a?.standards === b?.standards;
}

function ProjectColor({ color }: { color: ProjectProfileColor }) {
  return color === 'none' ? null : <span className="team-project-color" data-color={color} aria-hidden="true" />;
}

function SavedDetails({ details }: { details: ProjectProfileDetails }) {
  const text = projectProfileText(useUiLanguage());
  const { color, goal, standards } = details;
  if (sameDetails(details, emptyDetails)) return null;
  return <details className="team-project-details">
    <summary>{text('details')}</summary>
    <dl>
      {color !== 'none' && <><dt>{text('color')}</dt><dd><ProjectColor color={color} />{text(color)}</dd></>}
      {goal && <><dt>{text('goal')}</dt><dd><bdi>{goal}</bdi></dd></>}
      {standards && <><dt>{text('standards')}</dt><dd><bdi>{standards}</bdi></dd></>}
    </dl>
    {standards && <p>{text('standardsHint')}</p>}
  </details>;
}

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
    {profile?.details && <SavedDetails details={profile.details} />}
    {!editable && showContact && <span className="team-project-contact">
      {beforeOwner}{ownerName && <> (<bdi>{ownerName}</bdi>)</>}{afterOwner}
    </span>}
    {failed && <span role="status">{text(failed)}
      {failed === 'failed' && <button type="button" className="text-button"
        onClick={() => setRetry(value => value + 1)}>{teamPeopleText[language].retry}</button>}
    </span>}
    {editable && editing && profile && createPortal(<ProjectEditor scope={scope} baseline={profile} onReload={setProfile}
      close={() => setEditing(false)} saved={updated => {
        setProfile(updated); setEditing(false);
        projectProfileUpdates.dispatchEvent(new Event('saved'));
        onSaved?.();
      }} />, document.body)}
  </div>;
}

// Trim spaces while leaving pasted line breaks and control characters for validation.
function trimSpaces(value: string) {
  return value.replace(/^\p{Zs}+|\p{Zs}+$/gu, '');
}

function ProjectTextField({ name, value, valid, busy, stale, onChange }: {
  name: 'description' | 'goal' | 'standards'; value: string; valid: boolean;
  busy: boolean; stale: boolean; onChange: (value: string) => void;
}) {
  const text = projectProfileText(useUiLanguage());
  const hint = useId();
  return <>
    <label>{text(name)}
      <textarea name={name} value={value} rows={2} maxLength={projectDescriptionLimit} readOnly={stale} disabled={busy}
        aria-describedby={hint} aria-invalid={!valid} onChange={event => onChange(event.currentTarget.value)} />
    </label>
    <p className="team-project-description-hint" id={hint}>
      {valid ? text('singleLine') : <span className="inline-error" role="alert">{text('invalidDescription')}</span>}
      <span>{value.length} / {projectDescriptionLimit}</span>
    </p>
  </>;
}

function ProjectEditor({ scope, baseline, onReload, saved, close }: {
  scope: ProjectProfileScope; baseline: ProjectProfile; onReload: (profile: ProjectProfile) => void;
  saved: (profile: ProjectProfile) => void; close: () => void;
}) {
  const language = useUiLanguage();
  const text = projectProfileText(language);
  const labels = teamPeopleText[language];
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const live = useRef(false);
  const [name, setName] = useState(baseline.name);
  const [description, setDescription] = useState(baseline.description ?? '');
  const [details, setDetails] = useState(baseline.details ?? emptyDetails);
  const [picture, setPicture] = useState(baseline.picture);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const next = name.trim() === baseline.name ? baseline.name : name.trim().normalize('NFC');
  const nextDescription = trimSpaces(description);
  const nextDetails = { color: details.color, goal: trimSpaces(details.goal), standards: trimSpaces(details.standards) };
  const descriptionChanged = nextDescription !== (baseline.description ?? '');
  const detailsChanged = !sameDetails(nextDetails, baseline.details ?? emptyDetails);
  const descriptionValid = validProjectDescription(nextDescription);
  const goalValid = validProjectDescription(nextDetails.goal);
  const standardsValid = validProjectDescription(nextDetails.standards);
  const dirty = next !== baseline.name || picture !== baseline.picture || descriptionChanged || detailsChanged;
  const canSave = !busy && !stale && dirty && !!next && descriptionValid && goalValid && standardsValid;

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
      setDetails(fresh.details ?? emptyDetails);
      onReload(fresh); setStale(false); setError('');
    } catch { if (live.current) setError(text('failed')); }
    finally { if (live.current) setBusy(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    if (!validProjectLabel(next)) { setError(text('invalid')); return; }
    setBusy(true); setError('');
    try {
      // Older servers reject newer fields. Omit unchanged values and verify that the server kept them.
      const request = { ...scope, change: { expectedRevision: baseline.revision, name: next, picture,
        ...(descriptionChanged ? { description: nextDescription } : {}), ...(detailsChanged ? { details: nextDetails } : {}) } };
      const current = checkedProjectProfile(await window.studio.teamProjectProfile(request), request);
      if ((!descriptionChanged && current.description !== baseline.description) ||
          (!detailsChanged && !sameDetails(current.details, baseline.details))) throw Error('Invalid project profile.');
      if (live.current) saved(current);
    } catch (reason) {
      if (!live.current) return;
      const message = String(reason);
      if (message.includes(projectProfileConflict)) { setError(text('conflict')); setStale(true); }
      else if (message.includes(projectProfileTaken)) setError(text('taken'));
      else if (message.includes(profileUnavailable)) setError(text('unsupported'));
      else if (message.includes('Invalid request body')) setError(text(descriptionChanged || detailsChanged ? 'rejected' : 'invalid'));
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
      <ProjectTextField name="description" value={description} valid={descriptionValid} busy={busy} stale={stale}
        onChange={value => { setDescription(value); setError(''); }} />
      <div className="team-project-sections">
        <details>
          <summary>{text('general')}
            {!goalValid && <span className="inline-error">{text('invalidDescription')}</span>}
          </summary>
          <div>
            <label>
              <span>{text('color')} <ProjectColor color={details.color} /></span>
              <select name="color" value={details.color} disabled={busy || stale} onChange={event => {
                const color = projectProfileColors.find(value => value === event.currentTarget.value);
                if (color) { setDetails({ ...details, color }); setError(''); }
              }}>
                {projectProfileColors.map(color => <option key={color} value={color}>{text(color)}</option>)}
              </select>
            </label>
            <ProjectTextField name="goal" value={details.goal} valid={goalValid} busy={busy} stale={stale}
              onChange={goal => { setDetails({ ...details, goal }); setError(''); }} />
          </div>
        </details>
        <details>
          <summary>{text('repositories')}
            {!standardsValid && <span className="inline-error">{text('invalidDescription')}</span>}
          </summary>
          <div>
            <p>{text('standardsHint')}</p>
            <ProjectTextField name="standards" value={details.standards} valid={standardsValid} busy={busy} stale={stale}
              onChange={standards => { setDetails({ ...details, standards }); setError(''); }} />
          </div>
        </details>
        <details>
          <summary>{text('access')}</summary>
          <div><p>{text('ownerRole')} {text('accessHint')}</p></div>
        </details>
      </div>
      {error && <div role="alert" className="inline-error">{error}</div>}
      {stale && <button type="button" className="secondary-button" disabled={busy} onClick={reload}>{text('reload')}</button>}
      <footer>
        <button type="button" className="text-button" disabled={busy} onClick={close}>{labels.cancel}</button>
        <button type="submit" className="primary-button" disabled={!canSave}>{text('save')}</button>
      </footer>
    </form>
  </dialog>;
}

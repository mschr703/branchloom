import { useUiLanguage } from '../ui-language';
import { teamPeopleText } from './team-people-language';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Pencil, Trash2, X } from 'lucide-react';
import { profileChanged, profileInvalid, profileSide, profileTaken, profileUnavailable,
  validProfileName, validProfilePicture, type MemberProfile, type ProfileScope } from '../../shared/team-profile';
import './team-profile.css';

const supportedTypes = ['image/jpeg', 'image/png', 'image/webp'];
const photoLimit = 5 * 1024 * 1024;
const profileUpdates = new EventTarget();

export function memberMonogram(name: string): string {
  const parts = name.trim().split(/\s+/);
  const letters = parts.length > 1 ? [parts[0]!, parts.at(-1)!].map(part => Array.from(part)[0]) :
    Array.from(parts[0]!).slice(0, 2);
  return letters.join('').toLocaleUpperCase() || '?';
}

/** Strip filenames and metadata by sampling a small square of pixels on this device. */
export async function makePortrait(file: File): Promise<string> {
  if (!supportedTypes.includes(file.type) || !file.size || file.size > photoLimit) throw Error('format');
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    if (!width || !height || width * height > 25_000_000) throw Error('size');
    const side = Math.min(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = profileSide;
    const context = canvas.getContext('2d');
    if (!context) throw Error('canvas');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, profileSide, profileSide);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, profileSide, profileSide);
    const data = context.getImageData(0, 0, profileSide, profileSide).data;
    const rgb = new Uint8Array(profileSide * profileSide * 3);
    for (let i = 0, o = 0; i < data.length; i += 4) {
      rgb[o++] = data[i]!; rgb[o++] = data[i + 1]!; rgb[o++] = data[i + 2]!;
    }
    return btoa(String.fromCharCode(...rgb));
  } finally { bitmap.close(); }
}

export function Portrait({ value }: { value: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx || !validProfilePicture(value)) return;
    const rgb = atob(value);
    const frame = ctx.createImageData(profileSide, profileSide);
    for (let i = 0, o = 0; i < rgb.length; i += 3) {
      frame.data[o++] = rgb.charCodeAt(i); frame.data[o++] = rgb.charCodeAt(i + 1);
      frame.data[o++] = rgb.charCodeAt(i + 2); frame.data[o++] = 255;
    }
    ctx.putImageData(frame, 0, 0);
  }, [value]);
  return <canvas aria-hidden="true" ref={ref} width={profileSide} height={profileSide} className="team-profile-photo" />;
}

/** Do not put image bytes on the roster poll or expose them to agent context. */
export function TeamPortrait({ scope, revision }: { scope: ProfileScope; revision: number }) {
  const { workspaceId, projectId, memberId, expectedMemberId } = scope;
  const [image, setImage] = useState<{ key: string; value: string } | null>(null);
  const key = [workspaceId, projectId, memberId, expectedMemberId, revision].join('/');
  useEffect(() => {
    let live = true;
    void window.studio.teamMemberProfile({ workspaceId, projectId, memberId, expectedMemberId }).then(row => {
      if (live && row.memberId === memberId && row.revision === revision && row.picture)
        setImage({ key, value: row.picture });
    }).catch(() => { if (live) setImage(null); });
    return () => { live = false; };
  }, [key, workspaceId, projectId, memberId, expectedMemberId, revision]);
  return image?.key === key ? <Portrait value={image.value} /> : null;
}

type Props = { scope: ProfileScope; onSaved?: () => void; disabled?: boolean; compact?: boolean; avatar?: MemberProfile };

/** Mount once per project and membership. Editing from the roster or account dialog updates the same portrait. */
export function TopbarProfile({ workspaceId, projectId, memberId, disabled, render }: Omit<ProfileScope, 'expectedMemberId'> &
  { disabled?: boolean; render?: (profile: MemberProfile | null) => React.ReactNode }) {
  const [profile, setProfile] = useState<MemberProfile | null>(null);
  useEffect(() => {
    let active = true;
    const key = workspaceId + '/' + memberId;
    const changed = (event: Event) => {
      const saved = (event as CustomEvent<MemberProfile>).detail;
      if (saved.memberId === memberId) setProfile(saved);
    };
    profileUpdates.addEventListener(key, changed);
    void window.studio.teamMemberProfile?.({ workspaceId, projectId, memberId, expectedMemberId: memberId }).then(row => {
      if (active && row.memberId === memberId) setProfile(current => current ?? row);
    }).catch(() => undefined);
    return () => { active = false; profileUpdates.removeEventListener(key, changed); };
  }, [workspaceId, projectId, memberId]);
  if (render) return render(profile);
  return profile && <ProfileButton avatar={profile} disabled={disabled}
    scope={{ workspaceId, projectId, memberId, expectedMemberId: memberId }} />;
}

function profileError(e: unknown, t: typeof teamPeopleText.de) {
  const text = e instanceof Error ? e.message : '';
  if (text.includes(profileChanged)) return t.profileChanged;
  if (text.includes(profileTaken)) return t.profileTaken;
  if (text.includes(profileInvalid)) return t.profileInvalid;
  if (text.includes(profileUnavailable)) return t.profileUnavailable;
  return t.profileOffline;
}

export function ProfileButton({ scope, onSaved, disabled, compact, avatar }: Props) {
  const t = teamPeopleText[useUiLanguage()];
  const [open, setOpen] = useState(false);
  return <>
    {avatar ? <button type="button" className="icon-button topbar-profile" aria-haspopup="dialog"
      disabled={disabled} onClick={() => setOpen(true)} aria-label={t.profileLabel + ' ' + avatar.displayName}
      title={avatar.displayName + ' ' + t.profileSubtitle}>
      <span aria-hidden="true">{avatar.picture ? <Portrait value={avatar.picture} /> : memberMonogram(avatar.displayName)}</span>
    </button> : <button type="button" className={compact ? 'text-button profile-edit-link' : 'profile-action'}
      disabled={disabled} onClick={() => setOpen(true)} aria-label={t.editMine} title={t.editName} aria-haspopup="dialog">
      <Pencil size={compact ? 13 : 16} aria-hidden="true" />{compact ? <span>{t.profile}</span> : t.editProfile}
    </button>}
    {open && createPortal(<ProfileDialog key={[scope.workspaceId, scope.projectId, scope.expectedMemberId].join('/')}
      scope={scope} onSaved={onSaved} close={() => setOpen(false)} />, document.body)}
  </>;
}

function ProfileDialog({ scope, onSaved, close }: Props & { close: () => void }) {
  const t = teamPeopleText[useUiLanguage()];
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const [saved, setSaved] = useState<MemberProfile | null>(null);
  const [name, setName] = useState('');
  const [picture, setPicture] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { workspaceId, projectId, expectedMemberId, memberId } = scope;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const turn = ++generation.current;
    void window.studio.teamMemberProfile({ workspaceId, projectId, expectedMemberId, memberId }).then(row => {
      if (turn !== generation.current) return;
      setSaved(row); setName(row.displayName); setPicture(row.picture);
    }).catch(reason => { if (turn === generation.current) setError(profileError(reason, t)); });
    return () => { generation.current++; node.close(); };
  }, [workspaceId, projectId, expectedMemberId, memberId]);

  async function choose(file: File) {
    const turn = ++generation.current;
    setBusy(true); setError('');
    try {
      const result = await makePortrait(file);
      if (turn === generation.current) setPicture(result);
    } catch {
      if (turn === generation.current) setError(t.photoHint);
    } finally { if (turn === generation.current) setBusy(false); }
  }

  const next = name.trim().normalize('NFC');
  const dirty = saved && (next !== saved.displayName || picture !== saved.picture);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !saved || !dirty || memberId !== expectedMemberId) return;
    if (!validProfileName(next)) { setError(t.profileInvalid); return; }
    const turn = ++generation.current;
    setBusy(true); setError('');
    try {
      const updated = await window.studio.saveTeamMemberProfile({ ...scope, change: { expectedRevision: saved.revision, displayName: next, picture } });
      if (turn === generation.current) {
        profileUpdates.dispatchEvent(new CustomEvent(workspaceId + '/' + memberId, { detail: updated }));
        onSaved?.(); close();
      }
    } catch (reason) { if (turn === generation.current) setError(profileError(reason, t)); }
    finally { if (turn === generation.current) setBusy(false); }
  }
  return <dialog ref={dialog} className="team-profile-dialog" aria-labelledby={title}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header><h2 id={title}>{t.myProfile}</h2>
      <button type="button" className="icon-button" aria-label={t.closeProfile} disabled={busy} onClick={close}><X size={18} /></button>
    </header>
    {saved ? <form onSubmit={e => void save(e)}>
      <div className="profile-picture">
        <span className="profile-preview" aria-hidden="true">{picture ? <Portrait value={picture} /> : memberMonogram(next)}</span>
        <div>
          <input ref={input} type="file" hidden accept={supportedTypes.join(',')} onChange={e => {
            const file = e.currentTarget.files?.[0]; e.currentTarget.value = '';
            if (file) void choose(file);
          }} />
          <button type="button" disabled={busy} className="secondary-button" onClick={() => input.current?.click()}>
            <Camera size={16} aria-hidden="true" />{picture ? t.changePhoto : t.choosePhoto}
          </button>
          {picture && <button type="button" className="text-button" disabled={busy}
            onClick={() => { setPicture(null); setError(''); }}><Trash2 size={15} aria-hidden="true" />{t.remove}</button>}
        </div>
      </div>
      <label>{t.displayName}<input autoComplete="nickname" value={name} onChange={e => { setName(e.currentTarget.value); setError(''); }}
        required maxLength={80} disabled={busy} /></label>
      <p>{t.displayHint}</p>
      {error && <div role="alert" className="inline-error">{error}</div>}
      <footer>
        <button type="button" className="text-button" disabled={busy} onClick={close}>{t.cancel}</button>
        <button type="submit" className="primary-button" disabled={!dirty || !next || busy}>{t.saveProfile}</button>
      </footer>
    </form> : error ? <p className="inline-error" role="alert">{error}</p> : <p role="status">{t.loadingProfile}</p>}
  </dialog>;
}

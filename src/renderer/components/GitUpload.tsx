import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import type { GitUploadProblem, GitUploadScope, GitUploadView } from '../../shared/git-upload';
import type { TeamStateFollow } from '../../shared/team-agent-setup';
import { failureText } from '../failure-text';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { useGitUploadText } from './git-upload-language';
import { SettingSwitch } from './SettingRows';
import './git-upload.css';

const MOVED = /upload target changed since it was shown/;
const declined = (repositoryId: string) => `branchloom:no-upload:${repositoryId}`;

/** What this device knows about uploading the project. Without a folder or a repository there is nothing to say. */
function useUpload(scope: GitUploadScope | null, how: { look?: true; notice?: true }) {
  const [view, setView] = useState<GitUploadView | null>(null);
  const [error, setError] = useState(''), [working, setWorking] = useState(false);
  const { projectId, workspaceId, memberId } = scope ?? {}, key = [projectId, workspaceId, memberId].join(':');
  const current = useRef(key), looked = useRef(how);
  current.current = key;
  const open = useRef<{ place: string; everybody: GitUploadView['open'] }>(undefined), repository = useRef<string | null>(null);
  const take = (next: GitUploadView | null, asked = false) => {
    if (current.current !== key) return;
    repository.current = next?.repositoryId ?? null;
    const place = next?.target?.place;
    if (place && (asked || next.open !== undefined)) open.current = { place, everybody: next.open ?? null };
    // The remote is asked once for each place, and before anybody can agree to it.
    if (place && open.current?.place !== place && (next.problem === 'moved' || looked.current.look && !next.on)) return read({ look: true });
    setView(next && { ...next, open: open.current?.place === place ? open.current?.everybody : undefined });
  };
  const read = (more: typeof how = looked.current.notice ? looked.current : {}) => {
    if (!scope) return;
    window.studio.gitUpload({ ...scope, ...more }).then(next => take(next, more.look), () => take(null));
  };
  useEffect(() => {
    setView(null); setError(''); open.current = undefined; repository.current = null;
    if (!scope || typeof window.studio.gitUpload !== 'function') return;
    read(looked.current);
    return window.studio.onGitUpload(repositoryId => { if (!repository.current || repository.current === repositoryId) read(); });
  }, [key]);
  async function run(work: (scope: GitUploadScope) => Promise<GitUploadView>) {
    if (!scope || working) return;
    setWorking(true); setError('');
    try { take(await work(scope)); }
    catch (reason) { if (current.current === key) { setError(failureText(reason)); read(looked.current); } }
    finally { setWorking(false); }
  }
  return { view, error, working,
    set: (on: boolean) => run(at => window.studio.setGitUpload({ ...at, on, ...on && view?.target && { place: view.target.place } })),
    upload: (own: boolean) => run(at => window.studio.uploadGitNow({ ...at, ...own && { own } })) };
}
type Upload = ReturnType<typeof useUpload>;

function useFailure() {
  const t = useGitUploadText(), language = useUiLanguage();
  return (error: string) => MOVED.test(error) ? t('Das Ziel hat sich gerade geändert. Sieh es dir noch einmal an.') : shownFailure(language, error);
}

/** What keeps the work on this device, and the one step that helps. */
function Problem({ upload: { view, error, working, set, upload }, children }: { upload: Upload; children?: ReactNode }) {
  const t = useGitUploadText(), failure = useFailure(), { problem, target, own, open } = view!;
  const address = target?.address ?? '', branch = target?.branch ?? '', signIn = t('Git ist auf diesem Gerät nicht angemeldet. Lade einmal selbst hoch, zum Beispiel mit „Push origin“ in GitHub Desktop.');
  const texts: Record<GitUploadProblem, string> = {
    offline: t('{0} ist gerade nicht erreichbar. Branchloom lädt das Übernommene bald von selbst hoch.', address),
    failed: t('Das Hochladen hat nicht geklappt. Branchloom versucht es bald wieder.'),
    behind: t('Auf {0} liegt schon etwas Neueres. Hole es zuerst in deinen Projektordner, zum Beispiel mit „Pull origin“ in GitHub Desktop.', address),
    'own-commits': t('{0} {0|eigener Commit ist|eigene Commits sind} noch nicht hochgeladen. {0|Er würde|Sie würden} mitgehen.', own),
    moved: target ? t('Dein Projektordner gehört jetzt zu {0}, Branch {1}. Soll Branchloom künftig dorthin hochladen?', address, branch)
      : t('Dein Projektordner hat gerade kein eindeutiges Ziel. Wechsle dort zurück auf den Branch, der hochgeladen werden soll.'),
    check: t('Dieses Projekt prüft selbst, bevor etwas hochgeladen wird. Diese Prüfung startet nur mit deinem Klick.'),
    'check-failed': t('Die eigene Prüfung des Projekts hat das Hochladen gestoppt.'),
    'sign-in': signIn, program: signIn,
    denied: t('Dein Konto darf zu {0} nichts hochladen.', address),
    refused: t('{0} hat das Hochladen abgelehnt, zum Beispiel wegen einer Regel für den Branch {1} oder wegen eines Zugangsschlüssels in einer Datei.', address, branch),
    large: t('Eine Datei ist zu groß für {0}. GitHub nimmt höchstens 100 MB je Datei.', address),
    missing: t('{0} gibt es nicht, oder dein Konto hat keinen Zugriff darauf.', address),
  };
  const elsewhere = problem === 'moved' && !!target;
  return <>
    <p role="status">{texts[problem!]}</p>
    {elsewhere && open !== false && <p data-warning={open || undefined}>{open ? t('Dieses Repository ist öffentlich. Jeder kann lesen, was hochgeladen wird.') : t('Ob es öffentlich ist, konnte Branchloom nicht prüfen.')}</p>}
    {error && <p role="alert">{failure(error)}</p>}
    <span className="git-upload-actions"><button type="button" className="secondary-button" disabled={working} onClick={() => void (elsewhere ? set(true) : upload(problem === 'own-commits'))}>
      {elsewhere ? t('Dorthin hochladen') : problem === 'own-commits' ? t('Alles hochladen') : problem === 'check' ? t('Prüfen und hochladen') : t('Nochmal versuchen')}</button>{children}</span>
  </>;
}

/** Places that already speak about the upload right where something was adopted. The line above the page stays silent then. */
let speaking = 0;
const listeners = new Set<() => void>();
const speak = (change: 1 | -1) => { speaking += change; for (const listener of listeners) listener(); };
const spoken = () => speaking > 0;
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Where something was adopted: the offer to switch it on, or how far the upload is. Only what went wrong is still worth a line when it was not right now. */
export function GitUpload({ scope, fresh, onUploaded }: { scope: GitUploadScope; fresh: boolean; onUploaded?: () => void }) {
  const t = useGitUploadText(), upload = useUpload(scope, fresh ? { look: true } : {}), failure = useFailure(), { view, error, working } = upload;
  const [asked, setAsked] = useState(false);
  const refused = view && !view.on && (asked || localStorage.getItem(declined(view.repositoryId)) !== null);
  const speaks = !!view?.on, there = speaks && !view.busy && !working && !view.problem && !view.waiting;
  useEffect(() => { if (there) onUploaded?.(); }, [there]);
  useEffect(() => {
    if (!speaks) return;
    speak(1);
    return () => speak(-1);
  }, [speaks]);
  if (!view || refused || !view.on && !view.target) return null;
  const { target, open } = view;
  if (view.on && !view.busy && !working && view.problem) return <div className="git-upload"><Problem upload={upload} /></div>;
  if (!fresh && !(view.on && (view.busy || working))) return null;
  if (view.on) return <div className="git-upload"><p role="status">{view.busy || working || view.waiting ? t('Wird zu {0} hochgeladen …', target?.address ?? '')
    : <span className="git-upload-done"><Check size={15} aria-hidden />{t('Hochgeladen zu {0}.', target?.address ?? '')}</span>}</p></div>;
  return <div className="git-upload">
    <div><p>{t('Nach jedem Übernehmen von selbst zu {0} hochladen?', target!.address)}</p>
      <p><small>{t('Branch {0}. Hochgeladen wird nur, was du übernommen hast. Du kannst es jederzeit ausschalten.', target!.branch)}{open === null && ' ' + t('Ob es öffentlich ist, konnte Branchloom nicht prüfen.')}</small></p>
      {open && <p data-warning>{t('Dieses Repository ist öffentlich. Jeder kann lesen, was hochgeladen wird.')}</p>}</div>
    {error && <p role="alert">{failure(error)}</p>}
    <span className="git-upload-actions">
      <button type="button" className="secondary-button" disabled={working} onClick={() => void upload.set(true)}>{open ? t('Trotzdem einschalten') : t('Einschalten')}</button>
      <button type="button" className="text-button" disabled={working} onClick={() => { localStorage.setItem(declined(view.repositoryId), '1'); setAsked(true); }}>{t('Nicht mehr fragen')}</button>
    </span>
  </div>;
}

/** The same choice where the other settings of the project are. */
export function GitUploadSwitch({ scope }: { scope: GitUploadScope }) {
  const t = useGitUploadText(), upload = useUpload(scope, { look: true }), failure = useFailure(), { view, error, working } = upload;
  const [sure, setSure] = useState(false);
  if (!view) return null;
  const { target, open, on } = view, agreed = (next: boolean) => { setSure(false); void upload.set(next); };
  return <div className="git-upload-setting">
    <SettingSwitch name="gitUpload" label={t('Übernommenes automatisch hochladen')} checked={on} disabled={working || !on && !target} onChange={next => { if (next && open) setSure(true); else agreed(next); }}
      hint={!target ? !on && t('Dein Projektordner ist mit keinem eindeutigen Ziel verbunden, zum Beispiel einem Repository auf GitHub.')
        : <>{t('{0}, Branch {1}', target.address, target.branch)}{!on && open === null && '. ' + t('Ob es öffentlich ist, konnte Branchloom nicht prüfen.')}</>} />
    {sure && !on && <div className="git-upload"><p data-warning>{t('Dieses Repository ist öffentlich. Jeder kann lesen, was hochgeladen wird.')}</p><span className="git-upload-actions">
      <button type="button" className="secondary-button" disabled={working} onClick={() => agreed(true)}>{t('Trotzdem einschalten')}</button>
      <button type="button" className="text-button" onClick={() => setSure(false)}>{t('Abbrechen')}</button></span></div>}
    {on && (view.problem && !view.busy && !working ? <div className="git-upload"><Problem upload={upload} /></div>
      : <p className="git-upload-state" role="status">{view.busy || working ? t('Wird zu {0} hochgeladen …', target?.address ?? '') : view.lastSuccessAt && t('Zuletzt hochgeladen: {0}', t.date(view.lastSuccessAt, { dateStyle: 'medium', timeStyle: 'short' }))}</p>)}
    {error && !(on && view.problem) && <p role="alert">{failure(error)}</p>}
  </div>;
}

/** Work can be adopted without anybody looking, and the line at the card is gone after a while. What went wrong then stands above the page. */
export function GitUploadNotice({ scope }: { scope: GitUploadScope | null }) {
  const t = useGitUploadText(), upload = useUpload(scope, { notice: true }), { view } = upload;
  const [hidden, setHidden] = useState(''), elsewhere = useSyncExternalStore(listen, spoken, spoken);
  if (!view?.on || !view.problem || view.busy || elsewhere || hidden === `${view.repositoryId}:${view.problem}`) return null;
  return <div className="git-upload git-upload-notice"><Problem upload={upload}>
    <button type="button" className="text-button" onClick={() => setHidden(`${view.repositoryId}:${view.problem}`)}>{t('Hinweis ausblenden')}</button></Problem></div>;
}

const stays = {
  changes: 'Agenten starten schon vom neuen Stand. Dein Ordner bleibt beim alten, weil darin ungesicherte Änderungen liegen.',
  own: 'Agenten starten schon vom neuen Stand. Dein Ordner bleibt, wie er ist, weil du darin an einem eigenen Stand arbeitest.',
  agent: 'Agenten starten schon vom neuen Stand. Dein Ordner geht mit, sobald kein Agent mehr im Projekt arbeitet.',
  filter: 'Agenten starten schon vom neuen Stand. Dein Ordner bleibt beim alten, weil das Projekt Git LFS oder einen anderen Filter nutzt. Hole ihn dort selbst, zum Beispiel mit „Pull origin“ in GitHub Desktop.',
} as const satisfies Record<NonNullable<TeamStateFollow['stays']>, string>;

/** The other side: a colleague gets what the owner shared. Everybody decides that for their own device. */
export function TeamStateSwitch({ follow, disabled, onChange, showGit = true, corrected, onPackets }: {
  follow: TeamStateFollow; disabled: boolean; onChange: (on: boolean) => void;
  showGit?: boolean; corrected?: boolean; onPackets?: (on: boolean) => void;
}) {
  const t = useGitUploadText(), language = useUiLanguage();
  return <div className="git-upload-setting">
    {showGit && <SettingSwitch name="teamStateFollow" label={t('Neuen Stand automatisch holen')}
      hint={corrected ? t('Nur über Git. Bei Korrekturen bleiben die Dateien in deinem Ordner unverändert.') : t('Dein Ordner geht nur mit, wenn darin nichts verloren gehen kann.')}
      checked={follow.on} disabled={disabled} onChange={onChange} />}
    {onPackets && <SettingSwitch name="teamPacketFollow" label={t('Freigegebene Team-Pakete in diesem Ordner automatisch holen')}
      hint={t('Nur Pakete, die der Owner für dich freigibt. Ein Widerruf entfernt bereits geladene Kopien nicht.')} checked={follow.packets === true} disabled={disabled} onChange={onPackets} />}
    {(follow.problem || follow.stays) && <p className="git-upload-state" role="status">{follow.problem ? shownFailure(language, follow.problem) : t(stays[follow.stays!])}</p>}
  </div>;
}

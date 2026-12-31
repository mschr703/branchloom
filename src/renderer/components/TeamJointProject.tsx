import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Mic, Monitor, Smartphone, Square } from 'lucide-react';
import { JOINT_PAGE_LINK_LIMIT, type JointProjectDiff, type JointProjectFrame, type JointProjectPreview } from '../../shared/team-joint-project';
import type { JointResult, JointScope } from '../../shared/team-joint-result';
import { useUiLanguage } from '../ui-language';
import { canLeaveFeedback } from '../trial-feedback-leave';
import { useVoiceClip } from '../use-voice-clip';
import { voiceText } from '../voice-language';
import { LiveProject } from './LiveProject';
import { trialText } from './trial-feedback-language';
import { hasJointTextChange, jointNoteBody, JOINT_NOTE_LIMIT, type JointNote, type JointNoteResult } from '../../shared/team-joint-project';
import './result-trial-feedback.css';
import { jointMessage } from '../../shared/team-joint-messages';
import { useJointText, type JointPhrase } from './joint-phrases-language';

const revisionLabel = { current: 'Prüfstand', base: 'Git-Basis' } as const satisfies Record<string, JointPhrase>;
type Revision = keyof typeof revisionLabel;
type View = Revision | 'changes';
type Viewport = JointProjectPreview['viewport'];
type Navigate = (page?: string, viewport?: Viewport) => void;

/** Only explicit clicks request a capture. Keep the parent group's withdrawal polling active. */
export function useJointProject(scope: JointScope, result: JointResult, invalidate: (reason: unknown) => void) {
  const [project, setProject] = useState<JointProjectPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const ticket = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  function close() {
    ticket.current++;
    setProject(null); setLoading(false);
    restore.current = true;
  }
  useLayoutEffect(() => {
    if (!project && restore.current) { trigger.current?.focus(); restore.current = false; }
  }, [project, loading]);
  useLayoutEffect(() => {
    const hide = () => { if (document.hidden) close(); };
    document.addEventListener('visibilitychange', hide);
    return () => { ticket.current++; document.removeEventListener('visibilitychange', hide); };
  }, []);

  const load: Navigate = async (page, viewport = window.matchMedia?.('(max-width: 640px)').matches ? 'mobile' : 'desktop') => {
    if (loading) return;
    const generation = ++ticket.current;
    setLoading(true);
    try {
      const { fingerprint, commit, baseCommit } = result;
      const next = await window.studio.previewTeamJointProject({ ...scope, fingerprint, commit, confirmed: true,
        ...(page !== undefined ? { page } : {}), viewport });
      if (ticket.current !== generation) return;
      if (next.fingerprint !== fingerprint || next.commit !== commit || next.baseCommit !== baseCommit ||
        next.viewport !== viewport || (page !== undefined && next.page !== page)) throw Error(jointMessage.changed);
      setProject(next);
    } catch (reason) { if (ticket.current === generation) invalidate(reason); }
    finally { if (ticket.current === generation) setLoading(false); }
  };
  return { project, loading, trigger, load, close };
}

const changes = { added: 'Neu', deleted: 'Gelöscht', modified: 'Geändert', unknown: 'Basis fehlt' } as const satisfies Record<string, JointPhrase>;
const sign = { removed: '−', added: '+', context: ' ', meta: ' ', hunk: ' ' };

export function JointFileLabel({ detail, cardId, recipients }: {
  detail: string; cardId: string; recipients?: Recipient[];
}) {
  const match = recipients?.find(card => card.cardId === cardId);
  return <small>{detail}{match && <> · <bdi>{match.label}</bdi></>}</small>;
}

function ProjectDiff({ files, recipients }: { files: JointProjectDiff[]; recipients?: Recipient[] }) {
  const t = useJointText();
  return <div className="joint-files joint-diff">{files.map((file, i) =>
    <details key={file.path} open={i === 0}>
      <summary><ChevronDown size={16} aria-hidden="true" /><span>{file.path}</span>
        <JointFileLabel detail={t(changes[file.change])} cardId={file.cardId} recipients={recipients} /></summary>
      {file.lines.length > 0 && <div className="joint-diff-text" role="region" aria-label={t('Zeilenvergleich {0}', file.path)} tabIndex={0}>
        {file.lines.map((line, index) => <div data-kind={line.kind} key={index}>
          <span>{line.oldLine}</span><span>{line.newLine}</span><span>{sign[line.kind]}</span>
          <code>{line.text || ' '}</code>
        </div>)}
      </div>}
      {file.state === 'complete' && !file.lines.length && <p>{t('Leere Datei')}</p>}
      {file.state === 'truncated' && <p>{t('Gekürzte Ansicht. Den vollständigen Vergleich findest du im Git-Verlauf der Prüfkopie.')}</p>}
      {file.state === 'unavailable' && <p>{t('Die vorige Fassung fehlt oder ist geschützt, binär oder zu groß. Prüfe sie lokal in Git.')}</p>}
      {file.state === 'legacy' && <p>{t('Für diese ältere Kopie fehlen die Vergleichsdaten. Vergleiche die beiden Commits lokal in Git.')}</p>}
    </details>)}</div>;
}

const tips = {
  'script-shell': 'Ohne JavaScript ist kein Seiteninhalt erkennbar. Prüfe den Dateivergleich oder stelle eine statische HTML-Ausgabe bereit.',
  missing: 'Diese Seite gibt es in diesem Stand nicht. Wähle eine andere Seite oder sieh dir die Änderungen an.',
  unavailable: 'Diese Seite kann nicht sicher angezeigt werden. Prüfe die Dateien lokal im Ordner der Git-Kopie.',
  legacy: 'Diese ältere Kopie hat keine gespeicherte Basisansicht. Vergleiche die beiden Commits lokal in Git.',
  failed: 'Die Aufnahme ist fehlgeschlagen. Öffne das Projekt erneut oder prüfe die Änderungen im Dateivergleich.',
} as const satisfies Record<string, JointPhrase>;

function linkEvidence(frame: JointProjectFrame) {
  if (frame.kind !== 'image' || !frame.image.startsWith('data:image/png;base64,') ||
      frame.incomplete || frame.clipped) return;
  return frame.linkCheck;
}

function PageLinks({ frame, other, revision }: { frame: JointProjectFrame; other: JointProjectFrame; revision: Revision }) {
  const t = useJointText();
  const check = linkEvidence(frame);
  if (!check) return null;
  const { missing, present, limited } = check;
  if (!missing.length && !present.length) return <p>{t('Keine sichtbaren lokalen HTML-Verweise erkannt.')}</p>;
  // The page selector is a union of both inventories. Only a matching link on the other side proves a change.
  const comparison = linkEvidence(other);
  const comparable = !limited && !comparison?.limited && frame.kind === 'image' && other.kind === 'image' &&
    frame.width === other.width ? comparison : undefined;
  const elsewhere = revision === 'current' ? t('In der Git-Basis vorhanden') : t('Im Prüfstand vorhanden');
  return <details className="joint-page-links">
    <summary>
      <ChevronDown size={16} aria-hidden="true" />
      <span>{t('Seitenlinks')} · {t(revisionLabel[revision])}</span>
      <span>{t('{0} vorhanden', present.length)}{missing.length > 0 && <> · <strong data-missing="true">
        {t('{0} {0|Ziel fehlt|Ziele fehlen}', missing.length)}</strong></>}{limited && ` · ${t('Auswahl')}`}</span>
    </summary>
    <p>{t('Nur sichtbare lokale HTML-Links dieser Seite. Die Zielseiten wurden nicht geöffnet.')}{limited && ` ${t('Die Auswertung ist auf die ersten {0} passenden Links begrenzt.', JOINT_PAGE_LINK_LIMIT)}`}</p>
    <ul>{missing.map(target => <li key={target}>
      <bdi>{target}</bdi>
      <span data-missing="true">{t('Fehlt')}{comparable?.present.includes(target) && ' · ' + elsewhere}</span>
    </li>)}
    {present.map(target => <li key={target}><bdi>{target}</bdi><span>{t('Vorhanden')}</span></li>)}</ul>
  </details>;
}

export function ProjectImage({ frame, other, page, revision, disabled, navigate }: {
  frame: JointProjectFrame; other: JointProjectFrame; page: string; revision: Revision; disabled: boolean; navigate: (page: string) => void;
}) {
  const t = useJointText();
  if (frame.kind !== 'image') return <p className="joint-web-hint" role="status">{t(tips[frame.kind])}</p>;
  if (!frame.image.startsWith('data:image/png;base64,')) return <p role="alert">{t(tips.failed)}</p>;
  return <>
    <div className="joint-web-scroll" tabIndex={0} role="region" aria-label={t('Projektseite {0}', page)}>
      <div className="joint-web-page" style={{ maxWidth: frame.width }}>
        <img src={frame.image} width={frame.width} height={frame.height} alt={t('{0} von {1}', t(revisionLabel[revision]), page)} draggable={false} />
        {frame.links.map((link, index) => <button type="button" key={index} className="joint-web-link"
          disabled={disabled} aria-label={t('Seite {0} öffnen', link.page)} title={link.page}
          style={{ left: 100 * link.x / frame.width + '%', top: 100 * link.y / frame.height + '%',
            width: 100 * link.width / frame.width + '%', height: 100 * link.height / frame.height + '%' }}
          onClick={() => navigate(link.page)} />)}
      </div>
    </div>
    {!disabled && <PageLinks key={revision} frame={frame} other={other} revision={revision} />}
    {frame.incomplete && <p>{t('Die Aufnahme ist unvollständig. Seitenlinks lassen sich hier nicht verlässlich prüfen.')}</p>}
    {frame.clipped && <p>{t('Die Aufnahme zeigt einen Ausschnitt. Prüfe lange oder breite Seiten auch im Projekt.')}</p>}
  </>;
}

export function ProjectNavigation({ pages, page, viewport, loading, load }: {
  pages: string[]; page: string; viewport: Viewport; loading: boolean; load: (page: string, viewport: Viewport) => void;
}) {
  const t = useJointText();
  return <div className="joint-web-navigation">
    {pages.length > 1 ? <select aria-label={t('Projektseite')} value={page} disabled={loading}
      onChange={event => load(event.currentTarget.value, viewport)}>
      {pages.map(name => <option value={name} key={name}>{name}</option>)}
    </select> : <span>{page}</span>}
    <div role="group" aria-label={t('Ansichtsbreite')}>
      <button type="button" disabled={loading} onClick={() => { if (viewport !== 'desktop') load(page, 'desktop'); }} aria-pressed={viewport === 'desktop'}
        title={t('Desktop · 1280 px')} aria-label={t('Desktop · 1280 px')}><Monitor size={17} /></button>
      <button type="button" disabled={loading} onClick={() => { if (viewport !== 'mobile') load(page, 'mobile'); }} aria-pressed={viewport === 'mobile'}
        title={t('Mobil · 390 px')} aria-label={t('Mobil · 390 px')}><Smartphone size={17} /></button>
    </div>
  </div>;
}

type Recipient = { cardId: string; runId: string; label: string; actorId: string; title: string };
type NoteRecipient = Recipient & { viewId: string };
type Draft = Omit<JointNote, 'confirmed'>;

/** Confirmed sends belong to the verified result, even while the user is browsing another page.
 * Unsent drafts belong to the displayed image or filter. */
export function useJointDelivery(recipients: Recipient[], disabled: boolean, project: JointProjectPreview | null,
  trigger: { current: HTMLButtonElement | null }, onCard?: (cardId: string) => void) {
  const t = trialText(useUiLanguage());
  const pending = useRef(false);
  type Delivery = { status: 'changed' | 'unsafe' } | { draft: Draft; status: 'sending' | 'sent' | 'uncertain' };
  const [delivery, setDelivery] = useState<Delivery>();
  const statusTarget = useRef<HTMLParagraphElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const follow = useRef(false);
  const recipient = delivery && 'draft' in delivery
    ? recipients.find(card => card.cardId === delivery.draft.cardId && card.runId === delivery.draft.runId) : undefined;
  const missing = delivery && 'draft' in delivery && !recipient;
  useLayoutEffect(() => {
    if (missing) setDelivery({ status: 'changed' });
  }, [missing]);
  useLayoutEffect(() => {
    if ((project?.noteViewId && project.current.kind === 'image') ||
        project?.changes.some(file => file.noteViewId && hasJointTextChange(file)))
      setDelivery(current => current?.status === 'changed' ? undefined : current);
  }, [project]);
  useLayoutEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    if (document.activeElement !== document.body) return;
    const target = delivery ? action.current ?? statusTarget.current : opener.current ?? back.current ?? trigger.current;
    target?.focus();
  }, [delivery]);

  async function send(draft: Draft, button: HTMLButtonElement, editing?: () => boolean): Promise<JointNoteResult | undefined> {
    if (pending.current || disabled || (delivery && (delivery.status !== 'uncertain' || delivery.draft !== draft))) return;
    pending.current = true;
    follow.current = document.activeElement === button;
    const sending = { draft, status: 'sending' as const };
    setDelivery(sending);
    let status: JointNoteResult;
    try { status = await window.studio.sendTeamJointNote({ ...draft, confirmed: true }); }
    catch { status = 'uncertain'; }
    finally { pending.current = false; }
    if (statusTarget.current) follow.current = document.activeElement === statusTarget.current;
    // Keep rejected text only in the original editor. Losing access must release the entire payload.
    const next: Delivery | undefined = status === 'unsafe' ? (editing?.() ? undefined : { status })
      : status === 'changed' ? { status } : { draft, status };
    setDelivery(current => current === sending ? next : current);
    return status;
  }

  function receipt() {
    if (!delivery) return null;
    if (missing || delivery.status === 'changed')
      return <p className="joint-observation" role="alert" tabIndex={-1} ref={statusTarget}>{t('noteChanged')}</p>;
    const done = <button type="button" className="text-button" ref={action} onClick={event => {
      follow.current = document.activeElement === event.currentTarget;
      setDelivery(undefined);
    }}>{t('noteDone')}</button>;
    if (!('draft' in delivery)) return <div className="joint-observation trial-feedback">
      <p role="alert">{t('noteUnsafe')}</p>{done}
    </div>;
    const { draft, status } = delivery;
    const label = recipient!.label;
    const open = onCard && <button type="button" className="secondary-button" disabled={disabled}
      aria-label={t('open') + ' · ' + label} onClick={() => onCard(draft.cardId)}>{t('open')}</button>;
    return <div className="joint-observation trial-feedback" data-feedback-saving={status === 'sending' || undefined}>
      <p>{t('noteTo')} · <strong><bdi>{label}</bdi></strong></p>
      <p className="joint-note-body">{jointNoteBody(draft)}</p>
      {status === 'sending' ? <p key="sending" role="status" tabIndex={-1} ref={statusTarget}>{t('noteSending')}</p>
        : status === 'sent' ? <>
          <p role="status">{t('noteSent')}</p>
          <div className="trial-feedback-buttons">{done}{open}</div>
        </> : <>
          <p role="alert">{t(onCard ? 'noteCheckCard' : 'noteUncertain')}</p>
          <div className="trial-feedback-buttons">
            <button type="button" className="primary-button" disabled={disabled} ref={action}
              onClick={event => void send(draft, event.currentTarget)}>{t('noteRetry')}</button>
            {open}
          </div>
        </>}
    </div>;
  }
  return { send, receipt: receipt(), opener, back };
}

function JointObservation({ scope, project, recipients, loading, delivery, comparison }: {
  scope: JointScope; project: JointProjectPreview; recipients: NoteRecipient[]; loading: boolean;
  comparison?: 'diff' | 'scriptDiff';
  delivery: ReturnType<typeof useJointDelivery>;
}) {
  const language = useUiLanguage(), t = trialText(language);
  const [cardId, setCardId] = useState('');
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<Draft>();
  const [unsafe, setUnsafe] = useState(false);
  const prompt = useRef<HTMLParagraphElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const selected = recipients.find(card => card.cardId === cardId);
  const prefix = comparison ? t(comparison) + '\n' : '';
  const canEdit = useRef(false);
  const joint = useJointText(), limit = JOINT_NOTE_LIMIT - prefix.length;
  const voice = useVoiceClip(words => {
    if (!canEdit.current || !field.current?.closest('details')?.open || !words) return;
    setText(value => value && !value.endsWith('\n') ? value + '\n' + words : value + words);
    setUnsafe(false);
  }, language);
  const speaking = voice.state !== 'idle';
  const canDictate = typeof window.studio.transcribe === 'function' && typeof window.studio.prepareTranscription === 'function' &&
    typeof window.studio.cancelTranscription === 'function' && typeof window.studio.onDeviceLocked === 'function';
  const blocked = loading || speaking || !selected || !text.trim() || text.length > limit;
  useLayoutEffect(() => { if (loading && speaking) voice.cancel(); }, [loading, speaking]);
  useLayoutEffect(() => {
    canEdit.current = !loading;
    return () => { canEdit.current = false; };
  }, [loading]);
  useLayoutEffect(() => {
    if (draft) prompt.current?.focus();
    else if (text) {
      field.current?.closest('details')?.setAttribute('open', '');
      if (!unsafe || document.activeElement === document.body) field.current?.focus();
    }
  }, [draft]);

  function review() {
    if (!selected || blocked) return;
    setUnsafe(false);
    setDraft({ ...scope, cardId, runId: selected.runId, text: prefix + text.trim(), language,
      mutationId: crypto.randomUUID(), viewId: selected.viewId, commit: project.commit, fingerprint: project.fingerprint });
  }

  async function send(button: HTMLButtonElement) {
    if (!draft || !selected || loading) return;
    const status = await delivery.send(draft, button, () => canEdit.current);
    if (!status) return;
    setDraft(undefined);
    if (status === 'unsafe' && canEdit.current) setUnsafe(true);
    else { setText(''); setCardId(''); }
  }

  if (delivery.receipt) return null;
  return <details className="joint-observation" data-feedback-discard={text || speaking ? t('discard') : undefined}
    onToggle={event => { if (!event.currentTarget.open && speaking) voice.cancel(); }}>
    <summary ref={delivery.opener}>{t(comparison ? 'diffStart' : 'start')}</summary>
    <div className="trial-feedback">
      {draft ? <>
        <p tabIndex={-1} ref={prompt}>{t('noteTo')} · <strong><bdi>{selected?.label}</bdi></strong></p>
        <p className="joint-note-body">{jointNoteBody(draft)}</p>
        <p>{t('noteShared')}</p>
        <div className="trial-feedback-buttons">
          <button type="button" className="primary-button" disabled={loading} onClick={event => void send(event.currentTarget)}>{t('noteSend')}</button>
          <button type="button" className="text-button" onClick={() => setDraft(undefined)}>{t('noteEdit')}</button>
        </div>
      </> : <>
        <label>{t('target')}<select value={cardId} disabled={loading || speaking} onChange={event => setCardId(event.currentTarget.value)}>
          <option value="">{t('choose')}</option>
          {recipients.map(card => <option key={card.cardId} value={card.cardId}>{card.label}</option>)}
        </select></label>
        <label>{t('noteText')}<textarea ref={field} rows={3} maxLength={limit} value={text}
          disabled={loading || speaking} onChange={event => { setText(event.currentTarget.value); setUnsafe(false); }} /></label>
        {canDictate && <div className="trial-feedback-buttons">
          <button type="button" className="text-button" onClick={voice.toggle}
            disabled={!selected || loading || voice.state === 'opening' || voice.state === 'working'}>
            {voice.state === 'recording' ? <Square size={14} aria-hidden /> : <Mic size={16} aria-hidden />}
            <span aria-live="polite">{voice.state === 'opening' ? voiceText(language).opening
              : t(voice.state === 'recording' ? 'stop' : voice.state === 'working' ? 'working' : 'voice')}</span>
          </button>
          {speaking && <button type="button" className="text-button" onClick={voice.cancel}>{t('cancelVoice')}</button>}
        </div>}
        {voice.error && <p role="alert">{voice.error}</p>}
        {text.length > limit && <p role="alert">{joint('Kürze die Nachricht auf höchstens {0} Zeichen.', limit)}</p>}
        {unsafe && <p role="alert">{t('noteUnsafe')}</p>}
        <button type="button" className="secondary-button" disabled={blocked}
          onClick={review}>{t('notePreview')}</button>
      </>}
    </div>
  </details>;
}

export function TeamJointProject({ project, loading, unconfirmed, load, close, scope, recipients, delivery }: {
  scope?: JointScope;
  /** The team server does not answer and this view is out of sight. Nobody presents what they cannot see or stop. */
  unconfirmed?: boolean;
  recipients?: Recipient[];
  delivery?: ReturnType<typeof useJointDelivery>;
  project: JointProjectPreview; loading: boolean; load: Navigate; close: () => void;
}) {
  const t = useJointText();
  const language = useUiLanguage();
  const { current, base, page, pages, viewport, commit, baseCommit } = project;
  const [view, setView] = useState<View>(page ? 'current' : 'changes');
  const [scriptsOnly, setScriptsOnly] = useState(false);
  const scripts = project.changes.filter(file => /\.luau?$/i.test(file.path));
  const canFilter = scripts.length > 0 && scripts.length < project.changes.length;
  const filtered = scriptsOnly && canFilter;
  const files = filtered ? scripts : project.changes;
  const image = !!page && view === 'current' && current.kind === 'image';
  const imageViewId = current.kind === 'image' && current.image.startsWith('data:image/png;base64,') && project.noteViewId;
  const comparison = view === 'changes' && files.some(file => file.noteViewId && hasJointTextChange(file));
  const targets = recipients?.flatMap(card => {
    const viewId = comparison
      ? files.find(file => file.cardId === card.cardId && file.noteViewId && hasJointTextChange(file))?.noteViewId
      : imageViewId;
    return viewId ? [{ ...card, viewId }] : [];
  });
  // Names in recent activity may disappear on refresh. They never decide which card gets a note.
  const context = targets?.map(target => [target.cardId, target.runId, target.actorId, target.title, target.viewId]);
  const fallback = useRef<HTMLButtonElement>(null);
  const back = delivery?.back ?? fallback;
  const panel = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement>(null);
  // A pending delivery lives outside this preview and survives internal navigation.
  const leave = () => canLeaveFeedback(section.current);
  const switchTo = (next: View) => { if (next !== view && leave()) setView(next); };
  const navigate: Navigate = (next, size) => { if (leave()) load(next, size); };
  useLayoutEffect(() => { back.current?.focus(); }, []);
  useLayoutEffect(() => {
    if (panel.current && !panel.current.contains(document.activeElement)) panel.current.focus({ preventScroll: true });
  }, [project]);
  return <section ref={section} className="joint-project" aria-label={t('Projektvorschau')}>
    <div className="joint-web-title">
      <button className="text-button" type="button" ref={back} onClick={() => { if (leave()) close(); }}>
        <ArrowLeft size={16} aria-hidden="true" />{t('Zum Prüfbericht')}</button>
      <span>{t('Lokale Vorschau')} · {t('Keine Übernahme ins Projekt')}</span>
    </div>
    <div className="joint-web-bar">
      <div role="group" aria-label={t('Vergleich')} className="joint-web-views">
        <button type="button" aria-pressed={view === 'current'} onClick={() => switchTo('current')} disabled={!page}>
          {t('Prüfstand')} <code title={commit}>{commit.slice(0, 8)}</code></button>
        <button type="button" aria-pressed={view === 'base'} onClick={() => switchTo('base')} disabled={!page}>
          {t('Git-Basis')} <code title={baseCommit}>{baseCommit.slice(0, 8)}</code></button>
        <button type="button" aria-pressed={view === 'changes'} onClick={() => switchTo('changes')}>
          {t('Änderungen')} <span>{project.changes.length}</span></button>
      </div>
      {page && view !== 'changes' && <ProjectNavigation {...{ pages, page, viewport, loading }} load={navigate} />}
      {view === 'changes' && canFilter && <label className="joint-consent">
        <input type="checkbox" checked={scriptsOnly} disabled={loading} onChange={event => { if (leave()) setScriptsOnly(event.currentTarget.checked); }} />
        <span>{t('Nur Skripte ({0})', scripts.length)}</span>
      </label>}
    </div>
    {scope && page && image && !unconfirmed &&
      <LiveProject projectId={scope.projectId} language={language} remote={{ workspaceId: scope.workspaceId,
        projectId: scope.projectId, expectedMemberId: scope.memberId }} source={{ kind: 'joint', group: scope,
        fingerprint: project.fingerprint, commit, page, viewport }} />}
    {view === 'changes' && scripts.length > 0
      ? <p className="joint-web-hint">{t('Die Vorschau vergleicht Lua- und Luau-Dateien als Text. Sie führt keine Skripte aus.')}</p>
      : !page && <p className="joint-web-hint">{t('Keine geeignete HTML-Seite gefunden. Für eine Webvorschau braucht die Kopie eine statische HTML-Datei mit lokalen Ressourcen. Prüfe hier die Änderungen oder öffne den Ordner im Prüfbericht.')}</p>}
    {loading && <p role="status">{t('Die Seite wird lokal geprüft und dargestellt …')}</p>}
    <div className="joint-web-surface" aria-busy={loading} tabIndex={-1} ref={panel}>
      {view === 'changes' || !page ? <ProjectDiff files={files} recipients={recipients} />
        : <ProjectImage key={page + viewport} frame={project[view]} other={view === 'current' ? base : current}
          revision={view} page={page} disabled={loading}
          navigate={next => navigate(next, viewport)} />}
    </div>
    {view !== 'changes' && <p>{t('Statische Aufnahme mit lokalen Seitenlinks. Projektskripte, Formulare und externe Inhalte sind gesperrt.')}</p>}
    {scope && (image || comparison) && (
      delivery && targets?.length && typeof window.studio.sendTeamJointNote === 'function'
        ? <JointObservation key={JSON.stringify([scope, page, viewport, language, view, filtered, context])}
          scope={scope} project={project} recipients={targets} loading={loading} delivery={delivery}
          comparison={comparison ? (filtered ? 'scriptDiff' : 'diff') : undefined} />
        : <p>{trialText(language)('team')}</p>)}
  </section>;
}

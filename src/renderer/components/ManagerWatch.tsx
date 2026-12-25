import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Eye } from 'lucide-react';
import { DEFAULT_WATCH_HOURS, MAX_WATCH_GOAL, WATCH_HOURS, WATCH_LEVELS, type WatchLevel, type WatchOrder, type WatchOverview, type WatchReport } from '../../shared/manager-watch';
import { recipientChanged } from '../../shared/project-chat';
import { BranchloomMark } from './BranchloomMark';
import { ManagerReport, stillStuck, watchCounts, watchTime } from './ManagerReport';
import { managerWatchText } from './manager-watch-language';
import './manager-watch.css';

interface News { projectId: string; at: number; report: WatchReport }
/** An order that began as a sentence in the chat. */
export interface WatchDraft { goal: string; everyHours: number }
type OrderDraft = WatchDraft & { level: WatchLevel };

/** A look that nobody asked for and that failed is made up for by the next one. After three it asks. An agent that got on meanwhile is no news either. */
const isNews = (report: WatchReport) => !report.seen && !(report.by === 'notice' && report.hints.every(hint => hint.over)) && (report.state === 'done' || (report.state === 'failed' && report.by === 'person'));

/**
 * What the manager found since the person was here last, at the place in the conversation where it arrived. `turns` is the conversation,
 * `settled` says that nothing is being loaded or answered right now. Without `orders` the manager looks at nothing
 * here by itself, but it still says when an agent on this device does not get on.
 */
export function useManagerWatch({ projectId, orders, active, settled, turns }: { projectId: string; orders: boolean; active: boolean; settled: boolean; turns: readonly { restored?: boolean }[] }) {
  const available = typeof window !== 'undefined' && typeof window.studio?.managerWatch === 'function';
  const [held, setHeld] = useState<{ projectId: string; overview: WatchOverview }>();
  const [news, setNews] = useState<News[]>([]);
  const [unread, setUnread] = useState<{ projectId: string; upTo: number }>();
  const shown = useRef(new Set<number>());
  const overview = available && held?.projectId === projectId ? held.overview : undefined;
  const running = overview?.reports.some(report => report.state === 'running') ?? false;

  const receive = useCallback((next: WatchOverview) => setHeld({ projectId, overview: next }), [projectId]);
  useEffect(() => {
    if (!available || !active) return;
    let live = true;
    const load = () => { window.studio.managerWatch(projectId).then(next => { if (live) receive(next); }, () => undefined); };
    load();
    const timer = setInterval(load, running ? 2_000 : 5_000);
    return () => { live = false; clearInterval(timer); };
  }, [available, active, projectId, running, receive]);

  // Another conversation is not the one it was said in. The panel still has every report.
  const first = turns[0], before = useRef({ projectId, first });
  useLayoutEffect(() => {
    const old = before.current;
    before.current = { projectId, first };
    if (old.projectId !== projectId || (old.first !== first && (old.first || first?.restored))) setNews([]);
  }, [projectId, first]);
  useEffect(() => {
    if (!overview || !active || !settled) return;
    const fresh = overview.reports.filter(report => isNews(report) && !shown.current.has(report.id)).reverse();
    if (!fresh.length) return;
    for (const report of fresh) shown.current.add(report.id);
    setNews(old => [...old, ...fresh.map(report => ({ projectId, at: turns.length, report }))]);
    setUnread({ projectId, upTo: fresh.at(-1)!.id });
  }, [overview, active, settled, projectId, turns.length]);
  // Whoever works in another window has not seen it yet and still gets the notification.
  useEffect(() => {
    if (!unread || !active) return;
    const read = () => {
      if (!document.hasFocus()) return;
      setUnread(undefined);
      window.studio.readManagerWatch(unread).catch(() => undefined);
    };
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [unread, active]);

  const here = news.filter(item => item.projectId === projectId);
  // What the manager began after a report goes on, so the chat shows how it stands now.
  const current = (report: WatchReport) => overview?.reports.find(item => item.id === report.id) ?? report;
  const reload = () => window.studio.managerWatch(projectId).then(receive, () => undefined);
  return { projectId, overview: orders ? overview : undefined, running, receive, reload, count: here.length, inChat: (id: number) => here.some(item => item.report.id === id),
    /** Several notices below each other say only once who can stop a run. */
    foot: here.map(item => current(item.report)).filter(stillStuck).at(-1)?.id,
    /** Reports that arrived after this many turns. The last place also takes everything behind it. */
    newsAt: (turn: number) => here.filter(item => Math.min(item.at, turns.length) === turn).map(item => current(item.report)) };
}
type Watch = ReturnType<typeof useManagerWatch>;
type Text = ReturnType<typeof managerWatchText.useText>;

const rhythm = (t: Text, hours: number) => hours === 1 ? t('Stündlich') : hours === 24 ? t('Einmal am Tag') : t('Alle {0} Stunden', hours);

export function ManagerNews({ watch, turn, label, onOpenCard }: { watch: Watch; turn: number; label: string; onOpenCard?: (cardId: string) => void }) {
  return watch.newsAt(turn).map(report => <article key={`watch-${report.id}`} className="project-chat-turn assistant manager-news" aria-label={label}>
    <span className="project-chat-avatar" title={label} aria-hidden="true"><BranchloomMark /></span>
    <ManagerReport report={report} foot={report.id === watch.foot} onOpenCard={onOpenCard} onStarted={watch.reload} />
  </article>);
}

export function ManagerWatchButton({ watch, open, onToggle, controls }: { watch: Watch; open: boolean; onToggle: () => void; controls: string }) {
  const t = managerWatchText.useText();
  if (!watch.overview) return null;
  const { order } = watch.overview;
  const label = order?.state === 'asks' ? t('Weiter nachschauen?') : order?.state === 'on' ? rhythm(t, order.everyHours) : t('Regelmäßig nachschauen');
  return <button type="button" className="manager-watch-open" data-state={order?.state ?? 'off'} title={t('Regelmäßig nachschauen')} aria-expanded={open} aria-controls={controls} onClick={onToggle}>
    <Eye size={16} aria-hidden="true" /><span>{label}</span></button>;
}

interface PanelProps {
  id: string; watch: Watch; draft?: WatchDraft; onOpenCard?: (cardId: string) => void;
  /** The agent of this chat. Undefined as long as nobody can answer. */
  agent?: string;
  /** Its key. The first use of an offered agent makes the choice. */
  receiver: () => Promise<string>;
  onRecipientChanged: (reason: unknown) => void;
  /** Leaves the form. A sentence from the chat goes back to where it came from. */
  onLeave: () => void;
  /** The sentence from the chat became an order. */
  onOrdered: () => void;
}

/** The order to look regularly: what for, how often, and what came out of it. */
export function ManagerWatchPanel({ id, watch, draft, agent, receiver, onRecipientChanged, onLeave, onOrdered, onOpenCard }: PanelProps) {
  const t = managerWatchText.useText();
  const [editing, setEditing] = useState(!!draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const overview = watch.overview!, { order, reports, paused, shared } = overview, { projectId, running } = watch;

  async function run(action: () => Promise<WatchOverview>) {
    if (busy) return;
    setBusy(true); setError('');
    try { watch.receive(await action()); setEditing(false); }
    catch (reason) {
      if (String(reason).includes(recipientChanged)) onRecipientChanged(reason);
      else setError(t.message(reason));
    } finally { setBusy(false); }
  }
  const save = ({ goal, everyHours, level }: OrderDraft, notify?: boolean) => run(async () => {
    const next = await window.studio.saveManagerWatch({ projectId, goal, everyHours, level: shared ? 'report' : level, recipientKey: await receiver(), language: t.language });
    watch.receive(next);
    if (notify !== undefined) await chooseNotice(notify, t.language);
    if (draft) onOrdered();
    return next;
  });
  const look = () => run(async () => window.studio.lookManagerWatch({ projectId, recipientKey: await receiver(), language: t.language }));
  const stop = () => run(() => window.studio.stopManagerWatch(projectId));

  const ordered = order && order.state !== 'off' ? order : null,
    // What stands in the chat right now is not said a second time above it.
    // A notice speaks about one moment and belongs to the chat alone.
    finished = reports.filter(report => report.state !== 'running' && report.by !== 'notice' && !watch.inChat(report.id));
  const form = editing || (!ordered && !running);
  return <section id={id} className="manager-watch" aria-label={t('Regelmäßig nachschauen')}>
    {form ? <WatchForm key={draft?.goal} start={draft ?? order} level={order?.level ?? 'click'} shared={shared} known={!!ordered} agent={agent} busy={busy} onSave={save} onLook={ordered ? undefined : look}
      onLeave={() => { setEditing(false); if (!ordered || draft) onLeave(); }} /> : <>
      <p role="status">{stateText(t, { order: ordered, running, paused, agent })}</p>
      {ordered ? <p className="manager-watch-goal">{t(levels[shared ? 'report' : ordered.level])} · {ordered.goal}</p> : null}
      <div className="manager-watch-actions">
        {ordered?.state === 'asks' ? <button type="button" className="secondary-button small" disabled={busy || !agent} onClick={() => void save(ordered)}>{t('Weiter nachschauen')}</button>
          : ordered ? <button type="button" className="secondary-button small" disabled={busy || running || paused || !agent} onClick={() => void look()}>{t('Jetzt nachschauen')}</button> : null}
        {ordered ? <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(true)}>{t('Ändern')}</button> : null}
        <button type="button" className="text-button" disabled={busy} onClick={() => void stop()}>{ordered ? t('Ausschalten') : t('Abbrechen')}</button>
      </div>
    </>}
    {error ? <p role="alert">{error}</p> : null}
    {!draft && finished.length ? <div className="manager-watch-reports" role="group" aria-label={t('Berichte')}>{finished.map((report, index) => report.state === 'quiet'
      ? <p key={report.id}>{t('Zuletzt {0}: nichts Neues.', watchTime(t, report.endedAt ?? report.startedAt))}</p>
      : <details key={report.id} open={index === 0}><summary><time dateTime={report.endedAt ?? report.startedAt}>{watchTime(t, report.endedAt ?? report.startedAt)}</time><span>{watchCounts(t, report) || report.note}</span></summary>
        <ManagerReport report={report} heading={false} onOpenCard={onOpenCard} onStarted={watch.reload} /></details>)}</div> : null}
  </section>;
}

function stateText(t: Text, { order, running, paused, agent }: { order: WatchOrder | null; running: boolean; paused: boolean; agent?: string }): string {
  if (running) return t('Der Manager schaut gerade nach.');
  if (order?.state === 'asks') return order.question === 'expired' ? t('Die sieben Tage sind um. Soll der Manager weiter nachschauen?')
    : order.question === 'failed' ? t('Das Nachschauen hat dreimal nicht geklappt. Soll es der Manager noch einmal versuchen?')
    : agent ? t('Im Chat antwortet jetzt ein anderer Agent. Soll {0} weiter nachschauen?', agent) : t('Wähle unten im Chat zuerst einen Agenten.');
  if (paused || !order) return t('Das Projekt ist angehalten. So lange schaut niemand nach.');
  const next = watchTime(t, order.nextAt);
  return order.everyHours === 1 ? t('Schaut jede Stunde nach. Nächstes Mal {0}.', next) : order.everyHours === 24 ? t('Schaut einmal am Tag nach. Nächstes Mal {0}.', next)
    : t('Schaut alle {0} Stunden nach. Nächstes Mal {1}.', order.everyHours, next);
}

const noticeChoice = async () => (await window.studio.eventNotices()).preferences.events.report;
/** The same choice as in the settings. The sound stays what it was. */
async function chooseNotice(notify: boolean, language: Text['language']): Promise<void> {
  const choice = await noticeChoice();
  if (choice.notify !== notify) await window.studio.saveEventNotices({ language, events: { report: { ...choice, notify } } });
}

const levels = { report: 'Nur berichten', click: 'Karten anlegen, Start nach Klick', auto: 'Völlig autonom' } as const satisfies Record<WatchLevel, string>;
const levelMeans = { report: ['Am Board ändert sich nichts.'],
  click: ['Fehlt etwas, lässt er den Agenten der Karte einmal nachbessern. Fällt ihm mehr auf, legt er neue Karten an. Dort startet ein Agent erst nach deinem Klick.', 'Löschen, ins Projekt übernehmen und hochladen bleibt bei dir.'],
  auto: ['Er startet auch seine neuen Karten selbst und lässt bis zu dreimal nachbessern.', 'Löschen, ins Projekt übernehmen und hochladen bleibt bei dir.'] } as const satisfies Record<WatchLevel, readonly string[]>;

function WatchForm({ start, level: chosen, shared, known, agent, busy, onSave, onLook, onLeave }: {
  start: WatchDraft | null; level: WatchLevel; /** Others work on this board, so the manager only reports. */ shared: boolean; known: boolean; agent?: string; busy: boolean;
  onSave: (draft: OrderDraft, notify: boolean) => void; onLook?: () => void; onLeave: () => void;
}) {
  const t = managerWatchText.useText(), id = useId(), field = useRef<HTMLTextAreaElement>(null);
  const [goal, setGoal] = useState(start?.goal ?? t('Prüfe, ob die fertigen Karten wirklich passen, und sag mir, wenn etwas hängt.'));
  const [everyHours, setEveryHours] = useState(start?.everyHours ?? DEFAULT_WATCH_HOURS);
  const [level, setLevel] = useState(chosen);
  // Whoever turns it on wants to hear about it. Afterwards the choice in the settings counts.
  const [notify, setNotify] = useState(true);
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (!known) return;
    let live = true;
    noticeChoice().then(choice => { if (live) setNotify(choice.notify); }, () => undefined);
    return () => { live = false; };
  }, [known]);
  const submit = (event: FormEvent) => { event.preventDefault(); if (agent) onSave({ goal, everyHours, level }, notify); };
  return <form onSubmit={submit}>
    <label htmlFor={id + 'goal'}>{t('Worauf soll er achten?')}</label>
    <textarea ref={field} id={id + 'goal'} rows={2} maxLength={MAX_WATCH_GOAL} value={goal} disabled={busy} onChange={event => setGoal(event.target.value)} />
    <div className="manager-watch-choices">
      <label>{t('Wie oft?')}<select value={everyHours} disabled={busy} onChange={event => setEveryHours(Number(event.target.value))}>
        {WATCH_HOURS.map(hours => <option key={hours} value={hours}>{rhythm(t, hours)}</option>)}</select></label>
      {shared ? null : <label>{t('Was darf er selbst?')}<select value={level} disabled={busy} aria-describedby={id + 'level'} onChange={event => setLevel(event.target.value as WatchLevel)}>
        {WATCH_LEVELS.map(item => <option key={item} value={item}>{t(levels[item])}</option>)}</select></label>}
      <label className="manager-watch-notify"><input type="checkbox" checked={notify} disabled={busy} onChange={event => setNotify(event.target.checked)} />{t('Benachrichtigen, wenn etwas nicht passt')}</label>
    </div>
    <p id={id + 'level'} role="status">{shared ? t('Hier arbeiten mehrere mit. Deshalb berichtet er nur, am Board ändert sich nichts.') : levelMeans[level].map(text => t(text)).join(' ')}</p>
    <p>{agent ? t('{0} liest dafür fertige Karten, ihre Änderungen, Tests und Berichte. Nachgeschaut wird nur, solange die App läuft. Nach sieben Tagen kommt die Frage, ob es weitergehen soll.', agent)
      : t('Wähle unten im Chat zuerst einen Agenten.')}</p>
    <div className="manager-watch-actions">
      <button type="submit" className="primary-button small" disabled={busy || !agent}>{known ? t('Speichern') : t('Einschalten')}</button>
      {onLook ? <button type="button" className="text-button" disabled={busy || !agent} onClick={onLook}>{t('Nur jetzt nachschauen')}</button> : null}
      <button type="button" className="text-button" disabled={busy} onClick={onLeave}>{t('Abbrechen')}</button>
    </div>
  </form>;
}

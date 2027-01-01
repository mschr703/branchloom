import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { FolderInput, X } from 'lucide-react';
import { COPY_NO_FOLDER, COPY_PATH, creationFormats, fileEnding, nextEndings, type CopyPlan, type Creation, type CreationFormat, type CreationScope, type ProjectCopy } from '../../shared/creations';
import { creationPhrases } from '../creations-language';
import { failureText } from '../failure-text';
import type { useCreations } from '../use-creations';
import { CreationThing } from './CreationThing';
import { GitUpload } from './GitUpload';

/** So long nobody asks for a place that is only half typed. */
const TYPED_MS = 250;
/** Stands for a folder that is not in the list. Nothing in a project can be called this. */
const OTHER = '*';
const states = { same: 'Liegt so im Projekt', changed: 'Im Projekt geändert', gone: 'Nicht mehr im Projekt', away: 'Projektordner nicht erreichbar' } as const satisfies Record<ProjectCopy['state'], string>;
const steps = { new: 'Übernehmen', update: 'Aktualisieren', replace: 'Ersetzen', same: 'In Git speichern' } as const satisfies Record<CopyPlan['step'], string>;
const stops = {
  busy: 'Git ist im Projektordner gerade mit etwas anderem beschäftigt. Speichern kannst du die Datei danach.', 'no-branch': 'Im Projektordner ist kein Branch offen. Wechsle zuerst auf einen, wenn Agenten die Datei bekommen sollen.',
  ignored: 'Git lässt diesen Ort aus. Wähle einen anderen Ordner, wenn Agenten die Datei bekommen sollen.', staged: 'Für diese Datei wartet in Git schon eine Änderung. Speichere oder verwirf sie zuerst in deinem Git-Programm. Danach kannst du diese Fassung hier in Git speichern.',
} as const satisfies Record<Extract<NonNullable<CopyPlan['git']>, { stop: string }>['stop'], string>;
export const fileSize = (bytes: number) => bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1_000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

/** What stands in the fields. */
interface Place { format: CreationFormat; folder: string; name: string; ending: string; /** The folder is typed. */ other?: boolean; /** Somebody changed what was suggested. */ own?: true }
const placeOf = (format: CreationFormat, path: string): Place => { const at = path.lastIndexOf('/'), dot = path.lastIndexOf('.'); return { format, folder: path.slice(0, Math.max(at, 0)), name: path.slice(at + 1, dot), ending: path.slice(dot + 1) }; };
const pathOf = ({ folder, name, ending }: Place) => [folder.trim().replace(/[\\/]+$/u, ''), `${name.trim()}.${ending}`].filter(Boolean).join('/');
const plain = (ending: string) => ending === 'jpeg' ? 'jpg' : ending;
/** As which file this version could take the place of that one. */
const formatAt = (item: Creation, path: string) => creationFormats(item).find(format => plain(format === 'file' ? fileEnding(item.file!.file) : format) === plain(fileEnding(path)));

/** What lies there now, when it is a picture. */
function There({ type, bytes, name }: { type: string; bytes: Uint8Array; name: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [bytes, type]);
  return url ? <img src={url} alt={name} draggable={false} /> : null;
}

/** A button is off while its step runs, and its line may be gone after it. Whoever used the keyboard goes on from the section. */
function useStay(section: RefObject<HTMLElement | null>, busy: boolean) {
  const inside = useRef(false);
  useLayoutEffect(() => {
    const here = () => Boolean(section.current?.contains(document.activeElement));
    if (busy) { inside.current = here(); return; }
    if (inside.current && !here()) section.current?.focus();
    inside.current = false;
  }, [busy]);
}

/** One place in the project folder, and the way back to what was there before. */
function CopyLine({ copy: { path, state, undo, keeps }, number, left = false, still = false, creations: { busy, ask, run, saveOriginal }, onSaid, children }: {
  copy: ProjectCopy; number?: number; /** The collection does not have it any more. */ left?: boolean; /** Something else is being decided. */ still?: boolean; creations: ReturnType<typeof useCreations>; onSaid(words: string): void; children?: ReactNode;
}) {
  const t = creationPhrases.useText();
  const back = async () => {
    // Where nothing lies any more nothing can get lost.
    if (state !== 'gone' && !window.confirm(undo === 'remove' ? t('„{0}“ wieder aus dem Projekt entfernen?', path) : t('„{0}“ wieder durch die ursprüngliche Datei ersetzen?', path))) return;
    const next = await ask({ action: 'undoCopy', path });
    if (next) onSaid([undo === 'remove' ? t('„{0}“ ist nicht mehr im Projekt.', path) : t('Bei „{0}“ liegt wieder die ursprüngliche Datei.', path),
      next.stays && t('In Git liegt weiter die übernommene Fassung. Agenten arbeiten damit, bis du die Änderung dort speicherst.')].filter(Boolean).join(' '));
  };
  const forget = async () => {
    if (keeps && !window.confirm(t('„{0}“ aus der Liste entfernen?', path) + ' ' + t('Die ursprüngliche Datei kannst du danach nicht mehr zurückholen.'))) return;
    await run({ action: 'forgetCopy', path });
  };
  return <li data-state={state}>
    <span><bdi>{path}</bdi><small>{[left && t('Nicht mehr in der Sammlung'), number && t('Fassung {0}', number), t(states[state])].filter(Boolean).join(' · ')}</small></span>
    <span className="creation-copy-acts">{children}
      {undo && !still && <button type="button" className="text-button" disabled={busy} onClick={() => void back()}>{t(undo === 'remove' ? 'Wieder entfernen' : 'Ursprüngliche Datei zurückholen')}</button>}
      {keeps && !undo && !still && <button type="button" className="text-button" disabled={busy} onClick={() => void saveOriginal(path)}>{t('Ursprüngliche Datei speichern')}</button>}</span>
    {(state === 'gone' || left) && <button type="button" className="icon-button" disabled={busy} aria-label={t('„{0}“ aus der Liste nehmen', path)} title={t('Aus der Liste nehmen')} onClick={() => void forget()}><X size={14} aria-hidden /></button>}
  </li>;
}

/** What came from here and took the place of a file of the person, although the collection does not have it any more. Without the team server that is everything that is known. */
export function LeftCopies({ creations, offline }: { creations: ReturnType<typeof useCreations>; offline?: boolean }) {
  const t = creationPhrases.useText(), { busy, alone } = creations, view = offline ? undefined : creations.view, [said, setSaid] = useState(''), section = useRef<HTMLElement>(null), title = t(view ? 'Noch im Projekt' : 'Im Projekt');
  const known = new Set([...view?.collection ?? [], ...view?.past ?? []].map(({ id }) => id)), left = view ? (view.copies ?? []).filter(({ creationId }) => !known.has(creationId)) : creations.left ?? [];
  useEffect(() => { if (!view) alone(); }, [!view]);
  useStay(section, busy);
  return left.length || said ? <section ref={section} className="creation-project" aria-label={title} tabIndex={-1}><h3>{title}</h3>
    {left.length > 0 && <ul className="creation-copies">{left.map(copy => <CopyLine key={copy.path} left={Boolean(view)} number={view ? undefined : copy.number} {...{ copy, creations }} onSaid={setSaid} />)}</ul>}
    <p className="creation-note" role="status">{said}</p></section> : null;
}

/** Where versions of one thing lie in the project folder of this device, and how one gets there: first the place and what changes, then the yes of the person. */
export function CreationProjectCopy({ scope, host, item, versions, may, titles, creations, onOpen }: {
  scope: CreationScope; /** A team works with this folder of mine. */ host?: boolean; /** The version that is looked at. */ item: Creation; /** All of the same thing, the newest first. */ versions: readonly Creation[]; may: boolean; /** Names of cards. */ titles: ReadonlyMap<string, string>;
  creations: ReturnType<typeof useCreations>; /** A new version takes the place of the one that is open. */ onOpen?: (creationId: string) => void;
}) {
  const t = creationPhrases.useText(), { busy, view, ask, plan: look, clear } = creations, group = useId(), hint = useId();
  const [open, setOpen] = useState(false), [place, setPlace] = useState<Place>(), [plan, setPlan] = useState<CopyPlan>(), [problem, setProblem] = useState<unknown>(), [places, setPlaces] = useState<readonly string[]>([]);
  const [looking, setLooking] = useState(false), [inGit, setInGit] = useState(true), [said, setSaid] = useState(''), [uploads, setUploads] = useState(false);
  const ticket = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined), opened = useRef(false), again = useRef(false);
  const section = useRef<HTMLElement>(null), form = useRef<HTMLFormElement>(null), opener = useRef<HTMLButtonElement>(null), main = useRef<HTMLButtonElement>(null);
  const all = versions.length ? versions : [item], copies = (view?.copies ?? []).filter(({ creationId }) => all.some(({ id }) => id === creationId)), formats = creationFormats(item);
  const newest = all.find(({ id }) => view?.collection.some(kept => kept.id === id)), numberOf = (creationId: string, known?: number) => all.find(({ id }) => id === creationId)?.version?.number ?? known;
  // Nobody can tell any more whether an earlier version was ever passed.
  const unseen = item.waits || view?.checks?.kinds.includes(item.kind) && !view.checks.may && !view.collection.some(({ id }) => id === item.id), ready = may && !unseen && formats.length > 0;
  const branch = plan?.git && 'branch' in plan.git ? plan.git : undefined, stop = plan?.git && 'stop' in plan.git ? plan.git.stop : undefined, action = plan && (plan.step !== 'same' || branch && !branch.saved) ? steps[plan.step] : undefined;

  // Somebody works on the file in another program and comes back to see it here.
  const lies = copies.length > 0;
  useEffect(() => {
    if (!lies) return;
    creations.look();
    window.addEventListener('focus', creations.look);
    return () => window.removeEventListener('focus', creations.look);
  }, [lies]);
  useEffect(() => () => { ticket.current++; clearTimeout(timer.current); }, []);
  useLayoutEffect(() => {
    if (open) form.current?.focus(); else if (opened.current) (opener.current ?? section.current)?.focus();
    opened.current = open;
  }, [open]);
  const seen = plan !== undefined || problem !== undefined;
  useLayoutEffect(() => { if (open && seen) form.current?.scrollIntoView?.({ block: 'nearest' }); }, [open, seen]);
  useStay(section, busy);
  // The button was off while it was tried. Whoever used the keyboard goes on from there.
  useLayoutEffect(() => { if (!again.current || looking || busy) return; again.current = false; (main.current ?? form.current)?.focus(); }, [looking, busy]);

  const check = async (format: CreationFormat, path?: string, anyFormat = false) => {
    const mine = ++ticket.current;
    clearTimeout(timer.current); setLooking(true);
    try {
      const { plan: next, places: found } = await look({ creationId: item.id, format, ...(path !== undefined && { path }), ...(anyFormat && { anyFormat }) });
      if (mine !== ticket.current || !next) return;
      setPlan(next); setProblem(undefined);
      if (found) { setPlaces([...found].sort((a, b) => a.localeCompare(b))); setPlace(placeOf(next.format, next.path)); }
    } catch (reason) { if (mine === ticket.current) { setPlan(undefined); setProblem(reason); } }
    finally { if (mine === ticket.current) setLooking(false); }
  };
  /** With a path only that one is meant. Without it there is a suggestion that can be changed. */
  const start = (path?: string, format?: CreationFormat) => {
    const usual = copies.map(copy => formatAt(item, copy.path)).find(Boolean) ?? (view?.robloxSounds && formats.includes('rbxmx') ? 'rbxmx' : formats[0]!);
    clear(); setSaid(''); setUploads(false); setPlan(undefined); setProblem(undefined); setPlace(undefined); setInGit(true); setOpen(true);
    void check(format ?? usual, path, !format && path === undefined && formats.length > 1);
  };
  const close = () => { ticket.current++; clearTimeout(timer.current); setLooking(false); setOpen(false); };
  const change = (next: Place, wait = 0) => {
    ticket.current++; clearTimeout(timer.current);
    setPlace({ ...next, own: true }); setLooking(true);
    timer.current = setTimeout(() => void check(next.format, pathOf(next)), wait);
  };
  const turn = (format: CreationFormat) => {
    const next = { ...place!, format, ending: format };
    if (next.own) return change(next);
    setPlace(next); void check(format);
  };
  const put = async () => {
    if (!plan || !action || looking || busy) return;
    const { path, token, format, step } = plan, commit = Boolean(branch && !branch.saved && (inGit || step === 'same'));
    if (step === 'replace' && !window.confirm(t('„{0}“ ersetzen?', path) + ' ' + t('Die bisherige Datei kannst du danach zurückholen.'))) return;
    const next = (await ask({ action: 'putCopy', creationId: item.id, format, path, token, confirmed: true, ...(step === 'replace' && { replace: true as const }), ...(commit && { commit: true as const }) }))?.plan;
    if (!next) { again.current = true; await check(format, path); return; }
    const saved = commit && next.git && 'branch' in next.git && next.git.saved;
    setSaid([!commit ? t('„{0}“ liegt jetzt im Projekt.', next.path) : saved ? t('„{0}“ liegt jetzt im Projekt und ist in Git gespeichert.', next.path) : t('„{0}“ liegt jetzt im Projekt. In Git speichern ließ sie sich nicht.', next.path),
      host && saved && t('Das Team bekommt sie, sobald dieser Stand hochgeladen ist.'), step === 'new' && t('Benutzt wird die Datei erst, wenn sie jemand einbaut.'),
      step === 'new' && !all.some(({ cards }) => cards.length) && t('Häng sie an eine Karte, dann macht das ein Agent.')].filter(Boolean).join(' '));
    setUploads(Boolean(saved));
    close();
  };
  const take = async ({ path }: ProjectCopy) => {
    const id = (await ask({ action: 'takeCopy', path }))?.copies?.find(copy => copy.path === path)?.creationId;
    if (id && id !== item.id) onOpen?.(id);
  };
  const chooseFolder = async () => {
    const { projectId, team } = scope;
    try { if (await window.studio.chooseTeamAgentFolder({ projectId, workspaceId: team!.workspaceId, expectedMemberId: team!.expectedMemberId })) start(); }
    catch (reason) { setProblem(reason); }
  };

  if (!lies && !ready) return null;
  const quoted = (name: string, number?: number) => t('„{0}“', name) + (number ? ` (${t('Fassung {0}', number)})` : '');
  const what = quoted(item.name, item.version?.number), card = plan?.cardId && titles.get(plan.cardId), was = plan?.was, before = was && numberOf(was.creationId, was.number);
  /** One sentence about what the yes would do. */
  const outcome = () => {
    if (!plan) return null;
    if (plan.step === 'new') return t('{0} kommt als neue Datei dazu.', what);
    if (plan.step === 'same') return t('{0} liegt dort schon genau so.', what);
    if (plan.step === 'update') return t('{0} ersetzt dort Fassung {1}. Seitdem hat niemand etwas daran geändert.', what, before ?? 1);
    const other = was && !all.some(({ id }) => id === was.creationId) ? [...view?.collection ?? [], ...view?.past ?? []].find(({ id }) => id === was.creationId)?.name : undefined;
    const lying = was?.edited && !other ? t('Dort liegt Fassung {0}, aber jemand hat sie im Projekt geändert.', before ?? 1) : other ? t('Dort liegt „{0}“ aus der Sammlung.', other)
      : plan.from === 'card' && card ? t('Dort liegt der Platzhalter für „{0}“.', card) : t('Dort liegt schon eine andere Datei.');
    return `${lying} ${plan.there ? t('Die Datei hat {0} und ist vom {1}.', fileSize(plan.there.size), t.date(plan.there.at, { dateStyle: 'medium', timeStyle: 'short' })) : ''}`;
  };
  /** What saving in Git, or leaving it, does to the cards. */
  const effect = branch && !branch.saved ? inGit || plan!.step === 'same' ? branch.ready && t('Danach {0|muss|müssen} {0} {0|Karte|Karten}, die schon bereit zur Übernahme {0|ist|sind}, noch einmal geprüft werden.', branch.ready)
    : t('Bis die Datei in Git gespeichert ist, startet die nächste Karte eines Ablaufs nicht.') : undefined;
  const noFolder = problem !== undefined && failureText(problem) === COPY_NO_FOLDER && Boolean(scope.team) && typeof window.studio.chooseTeamAgentFolder === 'function';

  return <section ref={section} className="creation-project" aria-label={t('Im Projekt')} tabIndex={-1}><h3>{t('Im Projekt')}</h3>
    {lies && <ul className="creation-copies">{copies.map(copy => {
      const format = copy.creationId !== item.id && (copy.state === 'same' || copy.state === 'changed') && ready ? formatAt(item, copy.path) : undefined;
      const takes = copy.state === 'changed' && may && newest?.mine && view?.past && !(newest.waits && newest.notYet === undefined) && nextEndings(newest.kind).includes(fileEnding(copy.path));
      return <CopyLine key={copy.path} number={numberOf(copy.creationId, copy.number)} still={open} {...{ copy, creations }} onSaid={setSaid}>
        {takes && <button type="button" className="text-button" disabled={busy} onClick={() => void take(copy)}>{t('Als neue Fassung übernehmen')}</button>}
        {format && !open && <button type="button" className="text-button" disabled={busy} onClick={() => start(copy.path, format)}>{item.version ? t('Fassung {0} einsetzen', item.version.number) : t('Aktualisieren')}</button>}
      </CopyLine>; })}</ul>}
    {open ? <form ref={form} className="creation-copy" tabIndex={-1} aria-label={t('Ins Projekt übernehmen')} onSubmit={event => { event.preventDefault(); void put(); }}
      onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); close(); } }}>
      {place && <>
        {formats.length > 1 && <span className="creation-kinds" role="radiogroup" aria-label={t('Dateiformat')}>{formats.map(format => <label key={format}>
          <input type="radio" name={group} checked={place.format === format} onChange={() => turn(format)} /><span>{format.toUpperCase()}</span></label>)}</span>}
        <label><span>{t('Ordner im Projekt')}</span>
          <select value={place.other ? OTHER : place.folder} onChange={event => { const { value } = event.target; change(value === OTHER ? { ...place, other: true } : { ...place, folder: value, other: false }); }}>
            {[...new Set([...(place.other ? [] : [place.folder]), ...places])].map(folder => <option key={folder} value={folder}>{folder || t('Direkt im Projektordner')}</option>)}
            <option value={OTHER}>{t('Anderer Ordner')}</option>
          </select></label>
        {place.other && <input type="text" autoFocus aria-label={t('Anderer Ordner')} maxLength={COPY_PATH} value={place.folder} onChange={event => change({ ...place, folder: event.target.value }, TYPED_MS)} />}
        <label><span>{t('Dateiname')}</span><span className="creation-file-name"><input type="text" maxLength={120} value={place.name} onChange={event => change({ ...place, name: event.target.value }, TYPED_MS)} /><span>.{place.ending}</span></span></label>
      </>}
      <div className="creation-outcome" aria-live="polite" aria-busy={looking}>
        {plan && !place && <p><bdi>{plan.path}</bdi></p>}
        {plan?.from === 'alike' ? <p className="creation-note">{t('Vorgeschlagen, weil dort ähnliche Dateien liegen.')}</p> : plan?.from === 'card' && card && <p className="creation-note">{t('Vorgeschlagen, weil „{0}“ dort einen Platzhalter hat.', card)}</p>}
        {problem !== undefined ? <p className={noFolder ? 'creation-note' : 'inline-error'}>{t.message(problem)}</p> : plan ? <p>{outcome()}</p> : <p className="creation-note">{t('Ein passender Ort wird gesucht.')}</p>}
        {plan?.there?.bytes && plan.there.type && plan.step !== 'same' && <div className="creation-compare">
          <figure><There type={plan.there.type} bytes={plan.there.bytes} name={t('Jetzt')} /><figcaption>{t('Jetzt')}</figcaption></figure>
          <figure><CreationThing scope={scope} item={item} name={t('Danach')} /><figcaption>{t('Danach')}</figcaption></figure></div>}
        {plan?.folder && <p className="creation-note">{t('Der Ordner „{0}“ wird dabei angelegt.', plan.folder)}</p>}
        {stop && <p className="creation-note">{t(stops[stop])}</p>}
        {scope.team && plan && plan.step !== 'same' && <p className="creation-note">{t('Sie kommt nur in deinen Projektordner. Ins gemeinsame Projekt bringt sie der Agent einer Karte.')}</p>}
      </div>
      {branch && !branch.saved && plan!.step !== 'same' && <label className="creation-in-git"><input type="checkbox" aria-describedby={effect ? hint : undefined} checked={inGit} onChange={event => setInGit(event.target.checked)} /><span>{t('In Git speichern (Branch {0}), damit Agenten die Datei bekommen', branch.branch)}</span></label>}
      {effect && <p id={hint} className="creation-note">{effect}</p>}
      <div className="creation-copy-steps">
        {noFolder ? <button type="button" className="primary-button" disabled={busy} onClick={() => void chooseFolder()}>{t('Projektordner wählen')}</button>
          : action && <button ref={main} type="submit" className="primary-button" disabled={busy || looking}>{t(action)}</button>}
        <button type="button" className="secondary-button" onClick={() => { clear(); close(); }}>{t(action || noFolder ? 'Abbrechen' : 'Schließen')}</button>
      </div>
    </form> : ready && <button ref={opener} type="button" className="secondary-button" disabled={busy} onClick={() => start()}><FolderInput size={16} aria-hidden />{t('Ins Projekt übernehmen')}</button>}
    <p className="creation-note" role="status">{said}</p>
    {uploads && <GitUpload scope={{ projectId: scope.projectId }} fresh />}
  </section>;
}

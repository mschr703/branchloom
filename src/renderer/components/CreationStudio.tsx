import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Hammer, Pencil, Search, Upload, X, type LucideIcon } from 'lucide-react';
import { isRough } from '../../shared/block-model';
import { CREATION_WORDS, creationKinds, CREATIONS_UNDERWAY, fitsNeed, madeKind, MODELS_WANTED, type CardNeed, type CreationCall, type CreationKind, type CreationOrder, type CreationScope, type CreationsView, type MadeKind, type Suggestion } from '../../shared/creations';
import type { AgentPreset } from '../../shared/types';
import { aimCreation, creationSeen, useCreationAim, useShownCreation } from '../creation-aim';
import { modelLook } from '../creation-media';
import { basisOf, improvable, isBuilt, worksOf, type Work } from '../creation-works';
import { creationPhrases } from '../creations-language';
import { reducedMotion } from '../motion';
import { sendsMessage } from '../shortcuts';
import { useCreations } from '../use-creations';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { CheckRules, Unchecked } from './CreationChecks';
import { CreationDetail, useCardChoices, type CardChoice } from './CreationDetail';
import { LeftCopies } from './CreationProjectCopy';
import { CreationStage } from './CreationStage';
import { kindIcons, kindNames, SuggestionThing } from './CreationThing';
import { CreationCollection } from './CreationCollection';
import { CreationWorks } from './CreationWorks';
import type { AgentOffer } from './IdeaAgentSetup';
import { ModelStage } from './ModelStage';
import './idea-composer.css';
import './creations.css';

interface Props { scope: CreationScope; /** The team that works on this project of mine. */ host?: string; /** Missing in a team, where they are read when somebody wants to choose one. */ cards?: readonly CardChoice[]; /** The team server is silent. What somebody is writing stays meanwhile, out of reach. */ offline?: boolean; onOpenCard?: (cardId: string) => void; onOpenAgents?: () => void }

/** One field, what the agents make of it, and what the project keeps. */
export function CreationStudio(props: Props) { return <Studio key={JSON.stringify(props.scope)} {...props} />; }

const NEEDS_SHOWN = 5;
const makers = { icon: Pencil, picture: Pencil, sound: Search, model: Hammer, map: Hammer } as const satisfies Record<CreationKind, LucideIcon>;
/** Who makes it. Each choice of an agent is one of its own. */
const ROLES = { icon: 'create', picture: 'picture', model: 'build', map: 'build' } as const satisfies Record<MadeKind, string>;
/** What is said about the things there are suggestions for. */
const says = {
  icon: { question: 'Welches Icon brauchst du?', example: 'Welches Icon brauchst du? Zum Beispiel: Münze, golden', start: 'Icons zeichnen', ask: 'Zeichnen lassen', askFor: '„{0}“ zeichnen lassen' },
  picture: { question: 'Welches Bild brauchst du?', example: 'Welches Bild brauchst du? Zum Beispiel: Hafen am Abend', start: 'Bilder malen', ask: 'Malen lassen', askFor: '„{0}“ malen lassen' },
  sound: { question: 'Welchen Sound brauchst du?', example: 'Welchen Sound brauchst du? Zum Beispiel: Explosion', start: 'Bei Roblox suchen', ask: 'Bei Roblox suchen', askFor: '„{0}“ bei Roblox suchen' },
  model: { question: 'Welches 3D-Modell brauchst du?', example: 'Welches 3D-Modell brauchst du? Zum Beispiel: Marktstand aus Holz', start: 'Modelle bauen', ask: 'Bauen lassen', askFor: '„{0}“ bauen lassen' },
  map: { question: 'Wie soll die Spielwelt aussehen?', example: 'Insel mit Hafen, zwei Wegen zum Leuchtturm und einer Brücke', start: 'Spielwelt entwerfen', ask: 'Bauen lassen', askFor: '„{0}“ bauen lassen' },
} as const satisfies Record<CreationKind, object>;
/** An agent can go on from one of these. */
const changes = {
  icon: 'Was soll daran anders sein? Zum Beispiel: dickerer Rand', picture: 'Was soll daran anders sein? Zum Beispiel: mehr Nebel',
  model: 'Was soll daran anders sein? Zum Beispiel: höheres Dach', map: 'Was soll sich ändern? Zum Beispiel die Brücke verbreitern',
} as const satisfies Record<MadeKind, string>;
const shows = ({ steps }: Work, creationId: string) => steps.find(({ round }) => round?.icons.some(({ id }) => id === creationId));

function Studio({ scope, host, cards: here, offline = false, onOpenCard, onOpenAgents }: Props) {
  const t = creationPhrases.useText(), creations = useCreations(scope, host, offline), { view, error, busy, run, ask } = creations;
  const [folder, setFolder] = useState<string | null>(null), current = view?.folders?.find(entry => entry.id === folder);
  const destination = current ? { folderId: current.id } : {};
  const [words, setWords] = useState(''), [change, setChange] = useState(''), [link, setLink] = useState(''), [picked, setPicked] = useState<Suggestion>(), [open, setOpen] = useState<string>();
  /** The one piece of work that is open, and what of it is on the stage. That is the latest unless somebody goes back. */
  const [opened, setOpened] = useState<{ work?: string; step?: string }>(), /** The failed order that the words in the field come from. */ [retries, setRetries] = useState<string>();
  const [wanted, setWanted] = useState<CreationKind>(), [agents, setAgents] = useState<AgentPreset[]>(), [chosen, setChosen] = useState(false), [offer, setOffer] = useState<AgentOffer<unknown> | null>();
  const target = useCreationAim(scope.projectId), [placed, setPlaced] = useState<{ cardId: string; title: string; name: string }>(), [removed, setRemoved] = useState<string>(), [playError, setPlayError] = useState<unknown>(), [allNeeds, setAllNeeds] = useState(false);
  const page = useRef<HTMLElement>(null), field = useRef<HTMLTextAreaElement>(null), linkField = useRef<HTMLInputElement>(null), flight = useRef<{ id: string; from: DOMRect }>(undefined), improving = useRef(false), returning = useRef(false);
  /** The order that somebody waits for, as long as they do nothing else here. */
  const waits = useRef<string>(undefined), aside = () => { waits.current = undefined; };
  useEffect(() => {
    let live = true;
    void window.studio.agents().then(found => { if (live) setAgents(found); }, () => {});
    return () => { live = false; };
  }, []);

  const works = view ? worksOf(view) : [], work = works.find(({ id }) => id === opened?.work), step = work?.steps.find(({ id }) => id === opened?.step) ?? work?.steps.at(-1);
  const kind: CreationKind = picked ? madeKind(picked) : wanted ?? works[0]?.kind ?? 'icon';
  const aim = target && fitsNeed(target.kind, kind) ? target : undefined;
  // Decided once, or when somebody comes from a card. Nothing opens or closes by itself later on.
  if (view && !opened) setOpened({ work: (target ? works.find(({ steps }) => steps.some(({ needId }) => needId === target.needId)) ?? works.find(work => fitsNeed(target.kind, work.kind)) : works[0])?.id });
  /** What came in while this page is open waits to be looked at. */
  const seen = useRef<Set<string>>(undefined);
  if (view) seen.current ??= new Set([...view.rounds, ...view.failed ?? []].map(({ id }) => id));
  useEffect(() => { for (const { id, round, failure } of work?.steps ?? []) if (round || failure !== undefined) seen.current!.add(id); });
  const isNew = (id: string) => !seen.current!.has(id);

  const collection = view?.collection ?? [], unchecked = collection.filter(({ waits }) => waits);
  // Once there is a newer version of what is open, for example from a colleague, the dialog goes on with that one.
  const seriesId = open && view?.past?.find(({ id }) => id === open)?.version?.seriesId;
  const detail = collection.find(({ id }) => id === open) ?? (seriesId ? collection.filter(({ version }) => version?.seriesId === seriesId).sort((a, b) => b.version!.number - a.version!.number)[0] : undefined);

  const needs = view?.needs ?? [], missing = needs.filter(need => !need.creationId), forCards = works.some(({ cardId, steps }) => cardId !== undefined || steps.some(({ needId }) => needId !== undefined));
  const cards = useCardChoices(scope, here, missing.length > 0 || unchecked.length > 0 || open !== undefined || forCards), titles = new Map(cards?.map(card => [card.id, card.title]));
  /** The card on which an agent built it. It has no title once it is off the board, and nothing is said while nobody knows the cards. */
  const builtOn = ({ cardId }: Work) => cardId && cards?.length ? { cardId, title: titles.get(cardId) } : undefined;
  /** What is in the field from now on: a wish about one of the suggestions, or something new. */
  const about = (icon?: Suggestion, wish = '') => { aside(); setRetries(undefined); setPicked(icon); setChange(wish); };
  /** Somebody comes from a card. What is missing there is already in the field. */
  useEffect(() => {
    if (!target) return;
    if (returning.current) { returning.current = false; return; }
    setPlaced(undefined); setOpen(undefined); setOpened(undefined); about(); setWords(target.name); setLink(''); setWanted(target.kind);
    if (view) creations.look();
    field.current?.focus();
  }, [target]);
  /** Somebody comes from the card on which it was built. */
  const sight = useShownCreation(scope.projectId), arrives = useRef(false);
  useEffect(() => {
    if (!sight || !view) return;
    const home = works.find(work => shows(work, sight));
    creationSeen();
    if (home) { arrives.current = true; aside(); setOpened({ work: home.id, step: shows(home, sight)!.id }); }
  }, [sight, view]);
  useLayoutEffect(() => {
    if (!arrives.current) return;
    arrives.current = false;
    page.current?.querySelector<HTMLElement>('.creation-works-head > [aria-expanded="true"]')?.focus();
  }, [opened]);
  // Once its card has it, nothing is made for it any more.
  const awaits = missing.some(({ id }) => id === target?.needId), awaited = useRef(false);
  useEffect(() => { if (awaited.current && !awaits) aimCreation(undefined); awaited.current = awaits; }, [awaits]);
  /** What somebody waited for is there. */
  useLayoutEffect(() => {
    const { current: id } = waits, round = view?.rounds.find(round => round.id === id), [made, ...others] = round?.icons ?? [];
    if (!view || !round && view.asking?.some(order => order.id === id)) return;
    aside();
    // A model is worked on step by step, so the next step goes on from the newest one.
    if (made?.model !== undefined && round!.change !== undefined && !others.length && !words && !picked) setPicked(made);
    if (!made || madeKind(made) !== 'map') return;
    // It comes into view only for somebody who is still looking at the field.
    const stage = page.current?.querySelector<HTMLElement>('.creation-stage'), composer = field.current?.getBoundingClientRect();
    if (stage && composer && composer.bottom > 0 && composer.top < window.innerHeight && stage.getBoundingClientRect().bottom > window.innerHeight)
      stage.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'instant' : 'smooth' });
  }, [view]);
  /** Somebody else took away what is open here. */
  const gone = open !== undefined && view !== undefined && !detail && !busy, name = useRef('');
  if (detail) name.current = detail.name;
  useEffect(() => { if (gone) { setOpen(undefined); setRemoved(name.current); } }, [gone]);
  useEffect(() => { if (open) setRemoved(undefined); }, [open]);
  /** The icon travels from its big place to its small one, so that it stays clear where it went. */
  useLayoutEffect(() => {
    const { current } = flight, tile = current && page.current?.querySelector<HTMLElement>(`[data-creation="${current.id}"] img`);
    if (!current || !tile) return;
    flight.current = undefined;
    const to = tile.getBoundingClientRect();
    if (reducedMotion() || !tile.animate || !to.width) return;
    tile.animate([{ transform: `translate(${current.from.left - to.left}px, ${current.from.top - to.top}px) scale(${current.from.width / to.width})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: 240, easing: 'cubic-bezier(.2, 0, 0, 1)' });
  }, [collection.length]);
  const text = picked ? change : words, write = picked ? setChange : setWords, empty = useRef(true);
  empty.current = !words && !picked && !target;

  if (!view) return error || creations.left || offline ? <div className="creation-studio">{error !== undefined && !offline && <p role="alert" className="inline-error">{t.message(error)}</p>}<LeftCopies {...{ creations, offline }} /></div> : null;
  const say = says[kind];
  // Pictures come from one program only. Whoever does not have it is told before writing anything.
  const sounds = kind === 'sound', able = kind !== 'picture' ? agents ?? [] : (agents ?? []).filter(agent => agent.kind === 'codex' && agent.enabled), without = kind === 'picture' && agents !== undefined && !able.length;
  const filesOnly = sounds && !view.robloxSounds;
  const chooseSound = () => void creations.add({ kind: 'sound', ...destination, ...(aim && { cardId: aim.cardId, needId: aim.needId }) });
  /** The agent is chosen next to the field, for the kind that is chosen there. Any other kind has its own, and the answer says so if there is none. */
  const full = (view.asking?.length ?? 0) >= CREATIONS_UNDERWAY, role = sounds || without ? undefined : ROLES[kind], can = (kind: MadeKind) => !busy && !full && !view.paused && (ROLES[kind] !== role || chosen || Boolean(offer));
  const ready = !filesOnly && Boolean(text.trim()) && (sounds ? !busy : !without && can(kind));
  /** Sends an agent off. The field is free again at once, and what comes of it has a place of its own. */
  const start = async (kind: MadeKind, words: string, { basis, finer, again, needId }: { basis?: Suggestion; finer?: true; again?: string; needId?: string }) => {
    setPlaced(undefined);
    const call: Omit<Extract<CreationCall, { action: 'draw' }>, keyof CreationScope> = { action: 'draw', ...(kind !== 'icon' && { kind }), words, ...(basis && { basis: basis.id }), ...(finer && { finer }), ...(again && { again }), ...(needId && { needId }), language: t.language };
    const orders = ({ asking = [], failed = [] }: CreationsView) => [...asking, ...failed], known = new Set(orders(view).map(({ id }) => id));
    const next = await ask(call, async () => { if (ROLES[kind] === role && !chosen) await offer!.take(); if (basis?.model !== undefined) call.look = await modelLook(scope, basis); });
    const order = next && orders(next).find(({ id }) => !known.has(id));
    if (order) { waits.current = order.id; setOpened({ work: order.of ?? order.id }); }
    return next !== undefined;
  };
  const draw = async () => {
    if (!ready) return;
    // The person listens over there and comes back with the address.
    if (sounds) { setPlaced(undefined); if (await run({ action: 'searchSounds', words })) linkField.current?.focus(); return; }
    if (!await start(kind, text, { basis: picked, again: retries, needId: aim?.needId })) return;
    // Whoever went on writing meanwhile keeps that.
    write(now => now === text ? '' : now); setPicked(now => now === picked ? undefined : now); setRetries(undefined);
    if (aim) aimCreation(undefined);
  };
  /** Words for something new stay where they are. */
  const workOut = async (icon: Suggestion) => {
    const said = picked?.id === icon.id ? change : '';
    if (await start(madeKind(icon), said.trim() ? said : t('Ausarbeiten'), { basis: icon, finer: true }) && picked?.id === icon.id) { setChange(now => now === said ? '' : now); setPicked(now => now === picked ? undefined : now); }
  };
  const aimAt = ({ cardId, id: needId, kind, name }: CardNeed) => aimCreation({ projectId: scope.projectId, cardId, needId, kind, name, title: titles.get(cardId) ?? '' });
  /** The words of an order go back into the field, with what they were about and the card they were for. */
  const bring = (order: CreationOrder) => {
    const basis = basisOf(view, order.basis), need = missing.find(({ id }) => id === order.needId);
    if (basis) { setPicked(basis); setChange(order.finer && order.change === t('Ausarbeiten') ? '' : order.change ?? ''); }
    else { setPicked(undefined); setWanted(order.kind); setWords([order.wish, order.change].filter(Boolean).join(', ')); }
    if (basis || !need) aimCreation(undefined); else if (need.id !== target?.needId) { returning.current = true; aimAt(need); }
  };
  const cancel = async (order: CreationOrder) => {
    aside(); field.current?.focus({ preventScroll: true });
    if (await run({ action: 'cancel', orderId: order.id }) && empty.current && !(order.finer && order.change === t('Ausarbeiten'))) bring(order);
  };
  /** The button goes away with it, so the keyboard goes on at the field. */
  const clear = async (step: { action: 'forget'; roundId: string } | { action: 'cancel'; orderId: string }) => { if (await run(step)) field.current?.focus({ preventScroll: true }); };
  const improve = (icon: Suggestion, wish = '') => {
    const home = works.find(work => shows(work, icon.id));
    improving.current = true; setOpen(undefined); about(icon, wish);
    if (home) setOpened({ work: home.id, step: shows(home, icon.id)!.id });
  };
  const returnTo = () => { const back = improving.current; improving.current = false; return back ? field.current : page.current?.querySelector<HTMLElement>(`[data-creation="${open}"] button`); };
  const keep = async (icon: Suggestion) => {
    const from = page.current?.querySelector(`[data-tile="${icon.id}"] img`)?.getBoundingClientRect();
    if (from) flight.current = { id: icon.id, from };
    if (!await run({ action: 'keep', creationId: icon.id, ...destination })) flight.current = undefined;
  };
  // The card it was made for comes first, whatever somebody is after in the meantime.
  const own = missing.find(({ id }) => id === step?.needId), home = work && builtOn(work);
  /** Only a version that somebody had changed goes back to where the first one was built. The one in the project may be finer than what the agent described. */
  const back = home?.title !== undefined && step?.change !== undefined && !collection.some(({ id, cards }) => cards.includes(home.cardId) && step.round?.icons.some(icon => icon.id === id)) ? { cardId: home.cardId, title: home.title } : undefined;
  const goal: { cardId: string; needId?: string; title: string } | undefined = own ? { cardId: own.cardId, needId: own.id, title: titles.get(own.cardId) ?? '' } : target && work && fitsNeed(target.kind, work.kind) ? target : back;
  /** From a suggestion to the card that asked for it, in one step. */
  const place = async (icon: Suggestion, { cardId, needId, title }: NonNullable<typeof goal>) => {
    if (!collection.some(({ id }) => id === icon.id) && !await run({ action: 'keep', creationId: icon.id, ...destination }) || !await run({ action: 'hangCreation', creationId: icon.id, cardId, on: true, ...(needId && { needId }) })) return;
    setPlaced({ cardId, title, name: icon.name }); setPicked(undefined);
    if (needId && needId === target?.needId) aimCreation(undefined);
  };
  const addSound = async () => {
    const name = words.trim();
    if (!await run({ action: 'addSound', link, ...destination, ...(name && { name }), ...(aim && { cardId: aim.cardId, needId: aim.needId }) })) return;
    if (aim) { setPlaced({ cardId: aim.cardId, title: aim.title, name: name || aim.name }); aimCreation(undefined); }
    setWords(''); setLink('');
  };
  const pass = (creationId: string) => run({ action: 'passCreation', creationId });
  const listen = (creationId: string) => void run({ action: 'openSound', creationId });
  const question = t(picked ? 'Was soll daran anders sein?' : say.question), failure = error ?? playError, tells = placed ?? aim, nothingYet = !works.some(work => !work.cardId && work.kind === kind);
  /** A model from the collection has no suggestions around it. */
  const single = picked?.model !== undefined && !works.some(work => shows(work, picked.id)) ? picked : undefined;

  return <>{offline && <div className="creation-studio"><LeftCopies {...{ creations, offline }} /></div>}
  <section ref={page} className="creation-studio" aria-label={t('Erstellen')} hidden={offline} inert={offline}>
    <div className="creation-columns"><div className="creation-work">
    {tells && <p className="creation-aim" role="status" data-done={Boolean(placed) || undefined}>
      <span>{placed ? t('„{0}“ hängt jetzt an „{1}“.', placed.name, placed.title) : t('Für „{0}“: {1}', tells.title, tells.name)}</span>
      {onOpenCard && <button type="button" className="text-button" onClick={() => onOpenCard(tells.cardId)}>{t('Zur Karte')}</button>}
      <button type="button" className="icon-button" aria-label={t(placed ? 'Schließen' : 'Nicht mehr für diese Karte')} title={t(placed ? 'Schließen' : 'Nicht mehr für diese Karte')} onClick={() => { if (placed) setPlaced(undefined); else aimCreation(undefined); }}><X size={14} aria-hidden /></button></p>}
    {removed && <p className="creation-aim" role="status" data-done><span>{t('„{0}“ wurde inzwischen aus der Sammlung entfernt.', removed)}</span>
      <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={() => setRemoved(undefined)}><X size={14} aria-hidden /></button></p>}
    <form className="ideas-ask creation-ask" onSubmit={event => { event.preventDefault(); void draw(); }}>
      {!filesOnly && <div className="creation-words">
        {picked && <span className="creation-basis" key={picked.id}><SuggestionThing scope={scope} icon={picked} />
          <button type="button" aria-label={t('Auswahl aufheben')} title={t('Auswahl aufheben')} onClick={() => { about(); field.current?.focus(); }}><X size={12} aria-hidden /></button></span>}
        <textarea ref={field} rows={1} aria-label={question} maxLength={CREATION_WORDS} value={text}
          placeholder={t(picked ? changes[madeKind(picked)] : say.example)} onChange={event => { aside(); write(event.target.value); }}
          onKeyDown={event => { if (!sendsMessage(event)) return; event.preventDefault(); if (!event.repeat) void draw(); }} />
      </div>}
      <div className="ideas-ask-tools">
        <span className="creation-kinds" role="radiogroup" aria-label={t('Was soll entstehen?')}>{creationKinds.map(each => { const Sign = kindIcons[each]; return <label key={each} title={t(kindNames[each])}>
          <input type="radio" name="creation-kind" aria-label={t(kindNames[each])} checked={kind === each} disabled={Boolean(picked)} onChange={() => { aside(); setWanted(each); field.current?.focus(); }} /><Sign size={15} aria-hidden /><span>{t(kindNames[each])}</span></label>; })}</span>
        {role && <ConversationAgentSetup scope={{ projectId: scope.projectId, role, ...(scope.team && { team: scope.team }) }} agents={able} popup disabled={busy || offline} onReadyChange={setChosen} onOffer={setOffer} onOpenAgents={onOpenAgents} />}
        {filesOnly ? view.may && !view.unsupported && <button type="button" className="primary-button" disabled={busy} onClick={chooseSound}>{t('Datei wählen')}</button>
          : <button type="submit" className="primary-button" disabled={!ready}>{t(picked ? 'Nachbessern' : say.start)}</button>}
      </div>
    </form>
    {sounds && view.robloxSounds && view.may && !view.unsupported && <form className="creation-link" onSubmit={event => { event.preventDefault(); void addSound(); }}>
      <input ref={linkField} type="text" value={link} maxLength={500} aria-label={t('Link des Sounds')} placeholder={t('Gefunden? Link einfügen')} onChange={event => setLink(event.target.value)} />
      <button type="submit" className="secondary-button" disabled={busy || !link.trim()}>{t(aim ? 'An die Karte hängen' : 'In die Sammlung')}</button></form>}
    {sounds ? view.robloxSounds && <p className="creation-note">{t('Diese Sounds sind nur für Roblox-Spiele gedacht. Für alles andere nimm eine eigene Datei.')} {view.may && !view.unsupported && <button type="button" className="text-button" disabled={busy} onClick={chooseSound}>{t('Datei wählen')}</button>}</p>
      : without ? <p className="creation-note">{t('Bilder malt Codex. Das ist in ChatGPT ab Plus enthalten, mit Claude Code geht es noch nicht.')} {onOpenAgents && <button type="button" className="text-button" onClick={onOpenAgents}>{t('Agenten öffnen')}</button>}</p>
      : view.paused ? <p className="creation-note">{t('Das Projekt ist angehalten. Der Agent fängt erst an, wenn es weitergeht.')}</p>
      : full ? <p className="creation-note">{t.message('Auf diesem Computer laufen schon vier Aufträge. Warte, bis einer fertig ist, oder brich einen ab.')}</p>
      : failure === undefined && !picked && nothingYet && (kind === 'picture' ? <p className="creation-note">{t('Ein Bild verbraucht dein Codex-Limit deutlich schneller als Text.')}</p>
        : isBuilt(kind) && <p className="creation-note">{t('Zuerst entstehen {0} grobe Entwürfe zur Auswahl. Ausgearbeitet wird nur der, den du wählst.', MODELS_WANTED)}</p>)}
    {failure !== undefined && <p role="alert" className="inline-error">{t.message(failure)}</p>}

    {single && <div className="creation-stage" role="group" aria-label={single.name}>
      <ModelStage scope={scope} item={single} />
      <div className="creation-line"><span className="creation-wish"><bdi>{single.name}</bdi></span>{isRough(single.model!) && <span className="creation-choose">
        <button type="button" className="primary-button" disabled={!can(madeKind(single))} onClick={() => void workOut(single)}>{t('Ausarbeiten')}</button></span>}</div>
    </div>}
    {works.length > 0 && <CreationWorks {...{ scope, view, works, isNew }} open={work?.id} onCancel={order => void cancel(order)}
      cards={new Map(needs.flatMap(({ id, cardId }) => titles.has(cardId) ? [[id, titles.get(cardId)!] as const] : []))}
      origins={new Map(works.flatMap(work => { const from = builtOn(work); return from ? [[work.id, from.title === undefined ? t('aus einer Karte, die nicht mehr auf dem Board ist') : t('aus „{0}“', from.title)] as const] : []; }))}
      onTurn={({ id }) => { aside(); setOpened({ work: id === work?.id ? undefined : id }); if (picked && !change.trim()) about(); }}>
      {work && step && <CreationStage {...{ scope, view, work, step, picked, busy, home }} free={can(work.kind)} fresh={isNew(step.id)} actions={{
        improve: icon => { about(icon); field.current?.focus(); }, ...(onOpenCard && { openCard: onOpenCard }),
        show: id => { aside(); setOpened({ work: work.id, step: id }); }, pick: icon => about(icon.id === picked?.id ? undefined : icon), workOut: icon => void workOut(icon), keep: icon => void keep(icon), open: setOpen,
        save: icon => void creations.save(icon.id, icon.file ? 'file' : icon.model === undefined ? 'png' : 'glb'), forget: roundId => void clear({ action: 'forget', roundId }), ...(goal && { place: icon => void place(icon, goal) }),
        cancel: order => void cancel(order), remove: orderId => void clear({ action: 'cancel', orderId }), rephrase: order => { aside(); setRetries(order.id); bring(order); field.current?.focus(); },
        again: order => void start(order.kind, order.change ?? order.wish, { basis: basisOf(view, order.basis), finer: order.finer, again: order.id, needId: order.needId }),
      }} />}</CreationWorks>}
    </div>
    <div className="creation-side">
    <Unchecked scope={scope} items={unchecked} titles={titles} may={view.checks?.may ?? false} busy={busy} onOpen={setOpen} onPass={id => void pass(id)} onListen={listen} onError={setPlayError} />
    {missing.length > 0 && <section className="creation-missing" aria-label={t('Fehlt noch')}><h3>{t('Fehlt noch')}</h3>
      <ul>{(allNeeds ? missing : missing.slice(0, NEEDS_SHOWN)).map(need => { const Sign = kindIcons[need.kind], Maker = makers[need.kind], title = titles.get(need.cardId) ?? ''; return <li key={need.id} data-aimed={need.id === aim?.needId || undefined}>
        <button type="button" title={need.place && t('Platzhalter in {0}', need.place)} disabled={!onOpenCard} onClick={() => onOpenCard?.(need.cardId)}><Sign size={16} aria-hidden /><span><b>{need.name}</b><small>{title}</small></span></button>
        {view.may && (need.kind !== 'sound' || view.robloxSounds) && <button type="button" className="icon-button" aria-label={t(says[need.kind].askFor, need.name)} title={t(says[need.kind].ask)} onClick={() => aimAt(need)}><Maker size={14} aria-hidden /></button>}
        {view.may && need.kind !== 'map' && <button type="button" className="icon-button" disabled={busy} aria-label={t('Datei für „{0}“ wählen', need.name)} title={t('Datei wählen')} onClick={() => void creations.add({ kind: need.kind, cardId: need.cardId, needId: need.id })}><Upload size={14} aria-hidden /></button>}</li>; })}</ul>
      {missing.length > NEEDS_SHOWN && !allNeeds && <button type="button" className="text-button" onClick={() => setAllNeeds(true)}>{t('Alle {0} zeigen', missing.length)}</button>}
    </section>}
    {view.checks && <CheckRules checks={view.checks} busy={busy} onChange={(kinds, people) => void run({ action: 'setChecks', kinds, people })} />}
    <CreationCollection {...{ scope, view, creations, current }} onLocation={setFolder} onOpen={setOpen} onError={setPlayError} />
    <LeftCopies creations={creations} />
    </div></div>
  </section>
    {detail && <CreationDetail key={detail.id} host={Boolean(host)} onLocation={setFolder} onOpen={setOpen} {...{ scope, cards, needs: missing, creations, returnTo, onOpenCard }} item={detail} may={view.may} onPass={view.checks?.may ? () => void pass(detail.id) : undefined} onReturn={view.checks?.may ? say => void run({ action: 'returnCreation', creationId: detail.id, ...(say && { say }) }) : undefined} onClose={() => { setOpen(undefined); setRemoved(undefined); }} onImprove={improvable(detail) && (() => improve(improvable(detail)!, detail.notYet))} />}</>;
}

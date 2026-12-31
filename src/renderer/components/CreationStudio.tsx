import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, Hammer, Pencil, Search, Trash2, Upload, X, type LucideIcon } from 'lucide-react';
import { isRough } from '../../shared/block-model';
import { canFollow, CREATION_WORDS, creationKinds, currentVersion, fitsNeed, ICONS_WANTED, madeKind, MODELS_WANTED, PICTURES_WANTED, type CardNeed, type Creation, type CreationCall, type CreationKind, type CreationScope, type MadeKind, type Suggestion } from '../../shared/creations';
import type { AgentPreset } from '../../shared/types';
import { aimCreation, useCreationAim } from '../creation-aim';
import { modelLook } from '../creation-media';
import { creationPhrases } from '../creations-language';
import { reducedMotion } from '../motion';
import { sendsMessage } from '../shortcuts';
import { useCreations } from '../use-creations';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { CheckRules, Unchecked } from './CreationChecks';
import { CreationDetail, useCardChoices, type CardChoice } from './CreationDetail';
import { LeftCopies } from './CreationProjectCopy';
import { CreationThing, kindIcons, kindNames } from './CreationThing';
import { CreationCollection } from './CreationCollection';
import type { AgentOffer } from './IdeaAgentSetup';
import { ModelStage } from './ModelStage';
import './idea-composer.css';
import './creations.css';

interface Props { scope: CreationScope; /** The team that works on this project of mine. */ host?: string; /** Missing in a team, where they are read when somebody wants to choose one. */ cards?: readonly CardChoice[]; /** The team server is silent. What somebody is writing stays meanwhile, out of reach. */ offline?: boolean; onOpenCard?: (cardId: string) => void; onOpenAgents?: () => void }

/** One field, a few suggestions, and what the project keeps. */
export function CreationStudio(props: Props) { return <Studio key={JSON.stringify(props.scope)} {...props} />; }

const NEEDS_SHOWN = 5;
const makers = { icon: Pencil, picture: Pencil, sound: Search, model: Hammer, map: Hammer } as const satisfies Record<CreationKind, LucideIcon>;
const WANTED = { icon: ICONS_WANTED, picture: PICTURES_WANTED, model: MODELS_WANTED, map: MODELS_WANTED } as const satisfies Record<MadeKind, number>;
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
/** An agent makes these, and can go on from one of them. */
const makes = {
  icon: { change: 'Was soll daran anders sein? Zum Beispiel: dickerer Rand', making: 'Der Agent zeichnet: {0}', changing: 'Der Agent bessert nach: {0}' },
  picture: { change: 'Was soll daran anders sein? Zum Beispiel: mehr Nebel', making: 'Codex malt, das dauert ein paar Minuten: {0}', changing: 'Codex ändert das Bild, das dauert ein paar Minuten: {0}' },
  model: { change: 'Was soll daran anders sein? Zum Beispiel: höheres Dach', making: 'Der Agent baut, das dauert ein paar Minuten: {0}', changing: 'Der Agent baut um, das dauert ein paar Minuten: {0}' },
  map: { change: 'Was soll sich ändern? Zum Beispiel die Brücke verbreitern', making: 'Der Agent entwirft die Spielwelt für „{0}“.', changing: 'Der Agent baut um, das dauert ein paar Minuten: {0}' },
} as const satisfies Record<MadeKind, object>;
/** Why there are several of them, and what becomes of the one that somebody picks. */
const why = { rough: '{0} grobe Entwürfe zur Auswahl. So siehst du früh, welche Richtung passt. Ausgearbeitet wird nur der, den du wählst.', ready: '{0} Vorschläge zur Auswahl. Nimm den, der am besten passt, oder lass ihn noch ändern.' } as const;
function Studio({ scope, host, cards: here, offline = false, onOpenCard, onOpenAgents }: Props) {
  const t = creationPhrases.useText(), creations = useCreations(scope, host, offline), { view, error, busy, asking, run } = creations;
  const [folder, setFolder] = useState<string | null>(null), current = view?.folders?.find(entry => entry.id === folder);
  const destination = current ? { folderId: current.id } : {};
  const [words, setWords] = useState(''), [change, setChange] = useState(''), [link, setLink] = useState(''), [at, setAt] = useState<number>(), [picked, setPicked] = useState<Suggestion>(), [open, setOpen] = useState<string>();
  const [wanted, setWanted] = useState<CreationKind>(), [agents, setAgents] = useState<AgentPreset[]>(), [chosen, setChosen] = useState(false), [offer, setOffer] = useState<AgentOffer<unknown> | null>();
  const target = useCreationAim(scope.projectId), [placed, setPlaced] = useState<{ cardId: string; title: string; name: string }>(), [removed, setRemoved] = useState<string>(), [playError, setPlayError] = useState<unknown>(), [allNeeds, setAllNeeds] = useState(false);
  const page = useRef<HTMLElement>(null), field = useRef<HTMLTextAreaElement>(null), linkField = useRef<HTMLInputElement>(null), flight = useRef<{ id: string; from: DOMRect }>(undefined), wrote = useRef(false), improving = useRef(false), sent = useRef<{ words: string; basis?: string; last?: string }>(undefined);
  useEffect(() => {
    let live = true;
    void window.studio.agents().then(found => { if (live) setAgents(found); }, () => {});
    return () => { live = false; };
  }, []);

  const history = view?.rounds ?? [], newest = history.at(-1)?.icons[0];
  const kind: CreationKind = view?.asking?.kind ?? (picked ? madeKind(picked) : wanted ?? (newest ? madeKind(newest) : 'icon'));
  const aim = target && fitsNeed(target.kind, kind) ? target : undefined;
  // Keep the stage and its actions on the selected material, also when arriving from a card.
  const rounds = history.filter(round => round.icons[0] && madeKind(round.icons[0]) === kind);
  const last = rounds.at(-1)?.id, latest = useRef(last), fresh = useRef<string>(undefined);
  // New suggestions come to the front. What they grew out of has done its part.
  if (latest.current !== last) {
    if (latest.current !== undefined || wrote.current) { fresh.current = rounds.length ? last : undefined; }
    latest.current = last;
    if (at !== undefined) setAt(undefined);
    // A model is worked on step by step, so the next step goes on from the newest one.
    if (picked && wrote.current) { const [next, ...others] = rounds.at(-1)?.icons ?? []; setPicked(picked.model !== undefined && next?.model !== undefined && !others.length ? next : undefined); }
    wrote.current = false;
  }
  const index = Math.min(at ?? rounds.length - 1, rounds.length - 1), round = rounds[index], collection = view?.collection ?? [];
  const inRound = Boolean(picked && round?.icons.some(({ id }) => id === picked.id)), shown = inRound ? picked : round?.icons[0];
  /** What the buttons below are about. The model on the stage has them without being chosen first. */
  const chosenOne = picked ?? (shown?.model !== undefined ? shown : undefined);
  const onStage = picked && !inRound ? undefined : chosenOne;
  const inCollection = chosenOne && collection.find(({ id }) => id === chosenOne.id), unchecked = collection.filter(({ waits }) => waits);
  // Once there is a newer version of what is open, for example from a colleague, the dialog goes on with that one.
  const seriesId = open && view?.past?.find(({ id }) => id === open)?.version?.seriesId;
  const detail = collection.find(({ id }) => id === open) ?? (seriesId ? collection.filter(({ version }) => version?.seriesId === seriesId).sort((a, b) => b.version!.number - a.version!.number)[0] : undefined);

  const missing = (view?.needs ?? []).filter(need => !need.creationId), cards = useCardChoices(scope, here, missing.length > 0 || unchecked.length > 0 || open !== undefined), titles = new Map(cards?.map(card => [card.id, card.title]));
  /** Somebody comes from a card. What is missing there is already in the field. */
  useEffect(() => {
    if (!target) return;
    setPlaced(undefined); setOpen(undefined); setPicked(undefined); setWords(target.name); setLink(''); setWanted(target.kind);
    if (view) creations.look();
    field.current?.focus();
  }, [target]);
  // Once its card has it, nothing is made for it any more.
  const awaits = missing.some(({ id }) => id === target?.needId), awaited = useRef(false);
  useEffect(() => { if (awaited.current && !awaits) aimCreation(undefined); awaited.current = awaits; }, [awaits]);
  // Reveal the result only for the person who just asked and is still looking at the composer.
  useLayoutEffect(() => {
    if (asking || !last || !sent.current || sent.current.last === last || kind !== 'map') return;
    const stage = page.current?.querySelector<HTMLElement>('.creation-stage');
    const composer = field.current?.getBoundingClientRect();
    if (stage && composer && composer.bottom > 0 && composer.top < window.innerHeight && stage.getBoundingClientRect().bottom > window.innerHeight)
      stage.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'instant' : 'smooth' });
  }, [asking, kind, last]);
  /** Without new suggestions the words come back, ready for another try. Also those of somebody who looked elsewhere in the meantime. */
  useEffect(() => {
    if (asking || !view) return;
    const { current } = sent, { unanswered } = view;
    sent.current = undefined;
    if (current) { if (current.last === last && (!current.basis || current.basis === picked?.id)) (current.basis ? setChange : setWords)(now => now || current.words); return; }
    if (!unanswered || target || picked || words || change) return;
    const { basis } = unanswered, kept = collection.find(({ id }) => id === basis), from = history.flatMap(({ icons }) => icons).find(({ id }) => id === basis) ?? (kept && improvable(kept));
    if (from) { setPicked(from); setChange(unanswered.words); } else { setWanted(unanswered.kind); setWords(unanswered.words); }
  }, [asking, view === undefined]);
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

  if (!view) return error || creations.left || offline ? <div className="creation-studio">{error !== undefined && !offline && <p role="alert" className="inline-error">{t.message(error)}</p>}<LeftCopies {...{ creations, offline }} /></div> : null;
  const made = rounds.at(-1)?.icons[0], say = says[kind];
  // Pictures come from one program only. Whoever does not have it is told before writing anything.
  const sounds = kind === 'sound', able = kind !== 'picture' ? agents ?? [] : (agents ?? []).filter(agent => agent.kind === 'codex' && agent.enabled), without = kind === 'picture' && agents !== undefined && !able.length;
  const filesOnly = sounds && !view.robloxSounds;
  const chooseSound = () => void creations.add({ kind: 'sound', ...destination, ...(aim && { cardId: aim.cardId, needId: aim.needId }) });
  const text = picked ? change : words, write = picked ? setChange : setWords, free = !busy && !without && !asking && !view.paused && (chosen || Boolean(offer)), ready = !filesOnly && Boolean(text.trim()) && (sounds ? !busy : free);
  /** With `finer` a rough model is worked out. What stands in the field goes along, but it need not say anything. */
  const draw = async (finer?: true) => {
    if (!(finer ? free : ready)) return;
    setPlaced(undefined);
    // The person listens over there and comes back with the address.
    if (sounds) { if (await run({ action: 'searchSounds', words })) linkField.current?.focus(); return; }
    // Words for something new stay where they are while the model on the stage is worked out.
    const basis = finer ? chosenOne : picked, said = finer && !picked ? '' : text;
    if (finer && !picked) { setPicked(basis); setChange(''); }
    wrote.current = true; sent.current = { words: said, basis: basis?.id, last };
    const call: Omit<Extract<CreationCall, { action: 'draw' }>, keyof CreationScope> = { action: 'draw', ...(kind !== 'icon' && !sounds && { kind }), words: said.trim() ? said : t('Ausarbeiten'), ...(basis && { basis: basis.id }), ...(finer && { finer }), language: t.language };
    if (await run(call, async () => { if (!chosen) await offer!.take(); if (basis?.model !== undefined) call.look = await modelLook(scope, basis); })) { if (said) write(''); }
    else wrote.current = false;
  };
  const pick = (icon: Suggestion) => { setPicked(old => old?.id === icon.id ? undefined : icon); setChange(''); };
  const improve = (icon: Suggestion, wish = '') => { improving.current = true; setOpen(undefined); setPicked(icon); setChange(wish); };
  const returnTo = () => { const back = improving.current; improving.current = false; return back ? field.current : page.current?.querySelector<HTMLElement>(`[data-creation="${open}"] button`); };
  const keep = async (icon: Suggestion) => {
    const from = page.current?.querySelector(`[data-tile="${icon.id}"] img`)?.getBoundingClientRect();
    if (from) flight.current = { id: icon.id, from };
    if (!await run({ action: 'keep', creationId: icon.id, ...destination })) flight.current = undefined;
  };
  /** From a suggestion to the card that asked for it, in one step. */
  const place = async (icon: Suggestion) => {
    if (!aim || !fitsNeed(aim.kind, madeKind(icon))) return;
    const { cardId, needId, title } = aim;
    if (!inCollection && !await run({ action: 'keep', creationId: icon.id, ...destination }) || !await run({ action: 'hangCreation', creationId: icon.id, cardId, on: true, needId })) return;
    setPlaced({ cardId, title, name: icon.name }); setPicked(undefined); aimCreation(undefined);
  };
  const addSound = async () => {
    const name = words.trim();
    if (!await run({ action: 'addSound', link, ...destination, ...(name && { name }), ...(aim && { cardId: aim.cardId, needId: aim.needId }) })) return;
    if (aim) { setPlaced({ cardId: aim.cardId, title: aim.title, name: name || aim.name }); aimCreation(undefined); }
    setWords(''); setLink('');
  };
  const pass = (creationId: string) => run({ action: 'passCreation', creationId });
  const listen = (creationId: string) => void run({ action: 'openSound', creationId });
  const aimAt = ({ cardId, id: needId, kind, name }: CardNeed) => aimCreation({ projectId: scope.projectId, cardId, needId, kind, name, title: titles.get(cardId) ?? '' });
  const look = (icon: Suggestion) => <CreationThing scope={scope} item={{ id: icon.id, kind: madeKind(icon), name: icon.name, svg: icon.svg, model: icon.model, here: true }} name={icon.name} />;
  const rough = chosenOne?.model !== undefined && isRough(chosenOne.model), next = rough ? 'secondary-button' : 'primary-button';
  // What this round began with may have a newer version by now, or be gone.
  const origin = round?.versionOf ?? round?.instead, newestOf = origin && currentVersion(origin, view), before = newestOf && canFollow(newestOf) ? newestOf : undefined, renews = before?.notYet !== undefined;
  const archived = onStage && view.past?.some(item => item.id === onStage.id);
  // The next step for a rough model. It can also be kept the way it is.
  const workOut = rough && <button type="button" className="primary-button" disabled={!free} onClick={() => void draw(true)}>{t('Ausarbeiten')}</button>;
  const reason = (count: number, rough: boolean) => count > 1 && <p className="creation-note creation-why">{t(rough ? why.rough : why.ready, count)}</p>;
  const question = t(picked ? 'Was soll daran anders sein?' : say.question), failure = error ?? playError ?? (sounds ? undefined : view.failure);

  return <>{offline && <div className="creation-studio"><LeftCopies {...{ creations, offline }} /></div>}
  <section ref={page} className="creation-studio" aria-label={t('Erstellen')} hidden={offline} inert={offline}>
    <div className="creation-columns"><div className="creation-work">
    {(aim || placed) && <p className="creation-aim" role="status" data-done={!aim || undefined}>
      <span>{aim ? t('Für „{0}“: {1}', aim.title, aim.name) : t('„{0}“ hängt jetzt an „{1}“.', placed!.name, placed!.title)}</span>
      {onOpenCard && <button type="button" className="text-button" onClick={() => onOpenCard((aim ?? placed)!.cardId)}>{t('Zur Karte')}</button>}
      <button type="button" className="icon-button" aria-label={t(aim ? 'Nicht mehr für diese Karte' : 'Schließen')} title={t(aim ? 'Nicht mehr für diese Karte' : 'Schließen')} onClick={() => { if (aim) aimCreation(undefined); else setPlaced(undefined); }}><X size={14} aria-hidden /></button></p>}
    {removed && <p className="creation-aim" role="status" data-done><span>{t('„{0}“ wurde inzwischen aus der Sammlung entfernt.', removed)}</span>
      <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={() => setRemoved(undefined)}><X size={14} aria-hidden /></button></p>}
    <form className="ideas-ask creation-ask" onSubmit={event => { event.preventDefault(); void draw(); }}>
      {!filesOnly && <div className="creation-words">
        {picked && <span className="creation-basis" key={picked.id}>{look(picked)}
          <button type="button" aria-label={t('Auswahl aufheben')} title={t('Auswahl aufheben')} disabled={asking} onClick={() => { setPicked(undefined); field.current?.focus(); }}><X size={12} aria-hidden /></button></span>}
        <textarea ref={field} rows={1} aria-label={question} maxLength={CREATION_WORDS} value={text} disabled={asking}
          placeholder={t(picked ? makes[madeKind(picked)].change : say.example)} onChange={event => write(event.target.value)}
          onKeyDown={event => { if (!sendsMessage(event)) return; event.preventDefault(); if (!event.repeat) void draw(); }} />
      </div>}
      <div className="ideas-ask-tools">
        <span className="creation-kinds" role="radiogroup" aria-label={t('Was soll entstehen?')}>{creationKinds.map(each => { const Sign = kindIcons[each]; return <label key={each} title={t(kindNames[each])}>
          <input type="radio" name="creation-kind" aria-label={t(kindNames[each])} checked={kind === each} disabled={asking || Boolean(picked)} onChange={() => { setWanted(each); field.current?.focus(); }} /><Sign size={15} aria-hidden /><span>{t(kindNames[each])}</span></label>; })}</span>
        {!without && kind !== 'sound' && <ConversationAgentSetup scope={{ projectId: scope.projectId, role: ROLES[kind], ...(scope.team && { team: scope.team }) }} agents={able} popup disabled={busy || asking || offline} onReadyChange={setChosen} onOffer={setOffer} onOpenAgents={onOpenAgents} />}
        {asking ? <button type="button" className="secondary-button" onClick={() => { wrote.current = false; void run({ action: 'cancel' }); }}>{t('Abbrechen')}</button>
          : filesOnly ? view.may && !view.unsupported && <button type="button" className="primary-button" disabled={busy} onClick={chooseSound}>{t('Datei wählen')}</button>
          : <button type="submit" className="primary-button" disabled={!ready}>{t(picked ? 'Nachbessern' : say.start)}</button>}
      </div>
    </form>
    {sounds && view.robloxSounds && view.may && !view.unsupported && <form className="creation-link" onSubmit={event => { event.preventDefault(); void addSound(); }}>
      <input ref={linkField} type="text" value={link} maxLength={500} aria-label={t('Link des Sounds')} placeholder={t('Gefunden? Link einfügen')} onChange={event => setLink(event.target.value)} />
      <button type="submit" className="secondary-button" disabled={busy || !link.trim()}>{t(aim ? 'An die Karte hängen' : 'In die Sammlung')}</button></form>}
    {sounds ? view.robloxSounds && <p className="creation-note">{t('Diese Sounds sind nur für Roblox-Spiele gedacht. Für alles andere nimm eine eigene Datei.')} {view.may && !view.unsupported && <button type="button" className="text-button" disabled={busy} onClick={chooseSound}>{t('Datei wählen')}</button>}</p>
      : without ? <p className="creation-note">{t('Bilder malt Codex. Das ist in ChatGPT ab Plus enthalten, mit Claude Code geht es noch nicht.')} {onOpenAgents && <button type="button" className="text-button" onClick={onOpenAgents}>{t('Agenten öffnen')}</button>}</p>
      : kind === 'picture' && !asking && failure === undefined && (!made || madeKind(made) !== 'picture') && <p className="creation-note">{t('Ein Bild verbraucht dein Codex-Limit deutlich schneller als Text.')}</p>}
    {failure !== undefined && !asking && <p role="alert" className="inline-error">{t.message(failure)}</p>}
    {(kind === 'model' || kind === 'map') && !asking && !failure && !picked && !view.paused && !round && <p className="creation-note">{t('Zuerst entstehen {0} grobe Entwürfe zur Auswahl. Ausgearbeitet wird nur der, den du wählst.', MODELS_WANTED)}</p>}
    {view.paused && !asking && !sounds && <p className="creation-note">{t('Das Projekt ist angehalten. Der Agent fängt erst an, wenn es weitergeht.')}</p>}

    {asking ? <div className="creation-stage">
      {(kind === 'model' || kind === 'map') && <div className="creation-model" data-waiting aria-hidden>{view.asking!.change && picked && look(picked)}</div>}
      <ul className="creation-tiles" data-kind={kind} aria-hidden>{Array.from({ length: view.asking!.change && kind !== 'icon' ? 1 : WANTED[view.asking!.kind] }, (_, tile) => <li key={tile} className="creation-tile" data-waiting style={{ '--at': tile } as CSSProperties}>{view.asking!.change && picked && look(picked)}</li>)}</ul>
      {!(view.asking!.change && kind !== 'icon') && reason(WANTED[view.asking!.kind], kind === 'model' || kind === 'map')}
      <p className="creation-line" role="status"><i aria-hidden />{view.asking!.change ? t(makes[view.asking!.kind].changing, view.asking!.change) : t(makes[view.asking!.kind].making, view.asking!.wish)}</p>
    </div> : picked?.model !== undefined && !inRound ? <div className="creation-stage" role="group" aria-label={picked.name}>
      <ModelStage scope={scope} item={picked} />
      <div className="creation-line"><span className="creation-wish"><bdi>{picked.name}</bdi></span><span className="creation-choose">{workOut}</span></div>
    </div> : round && !sounds && <div className="creation-stage" key={round.id} data-fresh={round.id === fresh.current || undefined} role="group" aria-label={t('Vorschläge')}>
      {shown?.model !== undefined && <ModelStage scope={scope} item={shown} />}
      <ul className="creation-tiles" data-kind={round.icons[0] && madeKind(round.icons[0])} data-picked={inRound || undefined}>{round.icons.map((icon, tile) => <li key={icon.id} style={{ '--at': tile } as CSSProperties}>
        <button type="button" className="creation-tile" data-tile={icon.id} aria-pressed={icon.id === picked?.id} aria-label={icon.name} title={icon.name} onClick={() => pick(icon)}>
          {look(icon)}{collection.some(({ id }) => id === icon.id) && <span className="creation-kept" title={t('In der Sammlung')}><Check size={14} aria-label={t('In der Sammlung')} /></span>}</button></li>)}</ul>
      {reason(round.icons.length, round.icons.every(icon => icon.model !== undefined && isRough(icon.model)))}
      <div className="creation-line">
        {rounds.length > 1 && <span className="creation-steps">
          <button type="button" className="icon-button" aria-label={t('Frühere Vorschläge')} title={t('Frühere Vorschläge')} disabled={index === 0} onClick={() => setAt(index - 1)}><ChevronLeft size={16} aria-hidden /></button>
          <small>{t('{0} von {1}', index + 1, rounds.length)}</small>
          <button type="button" className="icon-button" aria-label={t('Spätere Vorschläge')} title={t('Spätere Vorschläge')} disabled={index === rounds.length - 1} onClick={() => setAt(index + 1)}><ChevronRight size={16} aria-hidden /></button></span>}
        <span className="creation-wish"><bdi>{round.wish}</bdi>{round.change && <> · <bdi>{round.change}</bdi></>}</span>
        {onStage && <span className="creation-choose">
          <button type="button" className="icon-button" aria-label={t(onStage.model === undefined ? 'Als PNG speichern' : 'Als GLB speichern')} title={t(onStage.model === undefined ? 'Als PNG speichern' : 'Als GLB speichern')} disabled={busy} onClick={() => void creations.save(onStage.id, onStage.file ? 'file' : onStage.model === undefined ? 'png' : 'glb')}><Download size={16} aria-hidden /></button>{workOut}
          {archived ? <span className="creation-note">{t('Frühere Fassung')}</span> :
            aim && view.may && !view.unsupported ? <button type="button" className={next} disabled={busy} onClick={() => void place(onStage)}>{t('An die Karte hängen')}</button> : inCollection ? <button type="button" className={next} disabled={busy} onClick={() => setOpen(onStage.id)}>{t('An Karte hängen')}</button>
            : view.may && !view.unsupported && <button type="button" className={next} disabled={busy} onClick={() => void keep(onStage)}>{t(renews ? 'Neue Fassung abgeben' : before ? 'Neue Fassung speichern' : 'In die Sammlung')}</button>}</span>}
        {!inRound && <button type="button" className="icon-button" aria-label={t('Vorschläge verwerfen')} title={t('Vorschläge verwerfen')} disabled={busy} onClick={() => void run({ action: 'forget', roundId: round.id })}><Trash2 size={16} aria-hidden /></button>}
      </div>
      {onStage && !inCollection && !archived && !aim && !renews && before && before.cards.length > 0 &&
        <p className="creation-note">{t('An den Karten bleibt die bisherige Fassung von „{0}“.', before.name)}</p>}
    </div>}
    </div>
    <div className="creation-side">
    <Unchecked scope={scope} items={unchecked} titles={titles} may={view.checks?.may ?? false} busy={busy} onOpen={setOpen} onPass={id => void pass(id)} onListen={listen} onError={setPlayError} />
    {missing.length > 0 && <section className="creation-missing" aria-label={t('Fehlt noch')}><h3>{t('Fehlt noch')}</h3>
      <ul>{(allNeeds ? missing : missing.slice(0, NEEDS_SHOWN)).map(need => { const Sign = kindIcons[need.kind], Maker = makers[need.kind], title = titles.get(need.cardId) ?? ''; return <li key={need.id} data-aimed={need.id === aim?.needId || undefined}>
        <button type="button" title={need.place && t('Platzhalter in {0}', need.place)} disabled={!onOpenCard} onClick={() => onOpenCard?.(need.cardId)}><Sign size={16} aria-hidden /><span><b>{need.name}</b><small>{title}</small></span></button>
        {view.may && (need.kind !== 'sound' || view.robloxSounds) && <button type="button" className="icon-button" disabled={asking} aria-label={t(says[need.kind].askFor, need.name)} title={t(says[need.kind].ask)} onClick={() => aimAt(need)}><Maker size={14} aria-hidden /></button>}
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

/** An icon as it was drawn, a model as it was built, or any picture that lies on this device, also one that somebody took themselves. */
const improvable = ({ id, kind, name, svg, model, file, here }: Creation): Suggestion | undefined => svg ? { id, name, svg } : model !== undefined ? { id, name, model, ...(kind === 'map' && { map: true as const }) } : kind === 'picture' && file && here ? { id, name, file } : undefined;

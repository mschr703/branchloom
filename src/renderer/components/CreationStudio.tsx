import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { CREATION_WORDS, ICONS_WANTED, isMade, PICTURES_WANTED, type CardNeed, type Creation, type CreationScope, type MadeKind, type Suggestion } from '../../shared/creations';
import type { AgentPreset } from '../../shared/types';
import { aimCreation, useCreationAim } from '../creation-aim';
import { creationPhrases } from '../creations-language';
import { reducedMotion } from '../motion';
import { sendsMessage } from '../shortcuts';
import { useCreations } from '../use-creations';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { CreationDetail, useCardChoices, type CardChoice } from './CreationDetail';
import { CreationThing, kindIcons, kindNames, SoundButton } from './CreationThing';
import type { AgentOffer } from './IdeaAgentSetup';
import './idea-composer.css';
import './creations.css';

interface Props { scope: CreationScope; /** The team that works on this project of mine. */ host?: string; /** Missing in a team, where they are read when somebody wants to choose one. */ cards?: readonly CardChoice[]; onOpenCard?: (cardId: string) => void; onOpenAgents?: () => void }

/** One field, a few suggestions, and what the project keeps. */
export function CreationStudio(props: Props) { return <Studio key={JSON.stringify(props.scope)} {...props} />; }

const NEEDS_SHOWN = 5;
const kindOf = ({ file }: Suggestion): MadeKind => file ? 'picture' : 'icon';
/** What is said about the two things an agent can make. */
const says = {
  icon: { question: 'Welches Icon brauchst du?', example: 'Welches Icon brauchst du? Zum Beispiel: Münze, golden', change: 'Was soll daran anders sein? Zum Beispiel: dickerer Rand', start: 'Icons zeichnen', making: 'Der Agent zeichnet: {0}', changing: 'Der Agent bessert nach: {0}', ask: 'Zeichnen lassen', askFor: '„{0}“ zeichnen lassen' },
  picture: { question: 'Welches Bild brauchst du?', example: 'Welches Bild brauchst du? Zum Beispiel: Hafen am Abend', change: 'Was soll daran anders sein? Zum Beispiel: mehr Nebel', start: 'Bilder malen', making: 'Codex malt, das dauert ein paar Minuten: {0}', changing: 'Codex ändert das Bild, das dauert ein paar Minuten: {0}', ask: 'Malen lassen', askFor: '„{0}“ malen lassen' },
} as const satisfies Record<MadeKind, object>;
function Studio({ scope, host, cards: here, onOpenCard, onOpenAgents }: Props) {
  const t = creationPhrases.useText(), creations = useCreations(scope, host), { view, error, busy, asking, run } = creations;
  const [words, setWords] = useState(''), [change, setChange] = useState(''), [at, setAt] = useState<number>(), [picked, setPicked] = useState<Suggestion>(), [open, setOpen] = useState<string>();
  const [wanted, setWanted] = useState<MadeKind>(), [agents, setAgents] = useState<AgentPreset[]>(), [chosen, setChosen] = useState(false), [offer, setOffer] = useState<AgentOffer<unknown> | null>();
  const aim = useCreationAim(scope.projectId), [placed, setPlaced] = useState<{ cardId: string; title: string; name: string }>(), [playError, setPlayError] = useState<unknown>(), [allNeeds, setAllNeeds] = useState(false);
  const page = useRef<HTMLElement>(null), field = useRef<HTMLTextAreaElement>(null), flight = useRef<{ id: string; from: DOMRect }>(undefined), wrote = useRef(false), improving = useRef(false), sent = useRef<{ words: string; basis?: string; last?: string }>(undefined);
  useEffect(() => {
    let live = true;
    void window.studio.agents().then(found => { if (live) setAgents(found); }, () => {});
    return () => { live = false; };
  }, []);

  const rounds = view?.rounds ?? [], last = rounds.at(-1)?.id, latest = useRef(last), fresh = useRef<string>(undefined);
  // New suggestions come to the front. What they grew out of has done its part.
  if (latest.current !== last) {
    if (latest.current !== undefined || wrote.current) { fresh.current = rounds.length ? last : undefined; }
    latest.current = last;
    if (at !== undefined) setAt(undefined);
    if (picked && wrote.current) setPicked(undefined);
    wrote.current = false;
  }
  const index = Math.min(at ?? rounds.length - 1, rounds.length - 1), round = rounds[index], collection = view?.collection ?? [];
  const inCollection = picked && collection.find(({ id }) => id === picked.id), detail = collection.find(({ id }) => id === open);

  const missing = (view?.needs ?? []).filter(need => !need.creationId), cards = useCardChoices(scope, here, missing.length > 0 || open !== undefined), titles = new Map(cards?.map(card => [card.id, card.title]));
  /** Somebody comes from a card. What is missing there is already in the field. */
  useEffect(() => {
    if (!aim) return;
    setPlaced(undefined); setOpen(undefined); setPicked(undefined); setWords(aim.name); if (isMade(aim.kind)) setWanted(aim.kind);
    if (view) creations.look();
    field.current?.focus();
  }, [aim]);
  // Once its card has it, nothing is made for it any more.
  const awaits = missing.some(({ id }) => id === aim?.needId), awaited = useRef(false);
  useEffect(() => { if (awaited.current && !awaits) aimCreation(undefined); awaited.current = awaits; }, [awaits]);
  /** Without new suggestions the words come back, ready for another try. */
  useEffect(() => {
    const { current } = sent;
    if (asking || !current) return;
    sent.current = undefined;
    if (current.last === last && (!current.basis || current.basis === picked?.id)) (current.basis ? setChange : setWords)(now => now || current.words);
  }, [asking]);
  /** The icon travels from its big place to its small one, so that it stays clear where it went. */
  useLayoutEffect(() => {
    const { current } = flight, tile = current && page.current?.querySelector<HTMLElement>(`[data-creation="${current.id}"] img`);
    if (!current || !tile) return;
    flight.current = undefined;
    const to = tile.getBoundingClientRect();
    if (reducedMotion() || !tile.animate || !to.width) return;
    tile.animate([{ transform: `translate(${current.from.left - to.left}px, ${current.from.top - to.top}px) scale(${current.from.width / to.width})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: 240, easing: 'cubic-bezier(.2, 0, 0, 1)' });
  }, [collection.length]);

  if (!view) return error ? <p role="alert" className="inline-error">{t.message(error)}</p> : null;
  const made = rounds.at(-1)?.icons[0], kind = view.asking?.kind ?? (picked ? kindOf(picked) : wanted ?? (made ? kindOf(made) : 'icon')), say = says[kind];
  // Pictures come from one program only. Whoever does not have it is told before writing anything.
  const able = kind === 'icon' ? agents ?? [] : (agents ?? []).filter(agent => agent.kind === 'codex' && agent.enabled), without = kind === 'picture' && agents !== undefined && !able.length;
  const text = picked ? change : words, write = picked ? setChange : setWords, ready = !without && !asking && !busy && !view.paused && Boolean(text.trim()) && (chosen || Boolean(offer));
  const draw = async () => {
    if (!ready) return;
    setPlaced(undefined);
    wrote.current = true; sent.current = { words: text, basis: picked?.id, last };
    if (await run({ action: 'draw', ...(kind === 'picture' && { kind }), words: text, ...(picked && { basis: picked.id }), language: t.language }, async () => { if (!chosen) await offer!.take(); })) write('');
    else wrote.current = false;
  };
  const pick = (icon: Suggestion) => { setPicked(old => old?.id === icon.id ? undefined : icon); setChange(''); };
  const improve = (icon: Suggestion) => { improving.current = true; setOpen(undefined); setPicked(icon); setChange(''); };
  const returnTo = () => { const back = improving.current; improving.current = false; return back ? field.current : page.current?.querySelector<HTMLElement>(`[data-creation="${open}"] button`); };
  const keep = async (icon: Suggestion) => {
    const from = page.current?.querySelector(`[data-tile="${icon.id}"] img`)?.getBoundingClientRect();
    if (from) flight.current = { id: icon.id, from };
    if (!await run({ action: 'keep', creationId: icon.id })) flight.current = undefined;
  };
  /** From a suggestion to the card that asked for it, in one step. */
  const place = async (icon: Suggestion) => {
    const { cardId, needId, title } = aim!;
    if (!inCollection && !await run({ action: 'keep', creationId: icon.id }) || !await run({ action: 'hangCreation', creationId: icon.id, cardId, on: true, needId })) return;
    setPlaced({ cardId, title, name: icon.name }); setPicked(undefined); aimCreation(undefined);
  };
  const aimAt = ({ cardId, id: needId, kind, name }: CardNeed) => aimCreation({ projectId: scope.projectId, cardId, needId, kind, name, title: titles.get(cardId) ?? '' });
  const look = (icon: Suggestion) => <CreationThing scope={scope} item={{ id: icon.id, kind: kindOf(icon), name: icon.name, svg: icon.svg, here: true }} name={icon.name} />;
  const question = t(picked ? 'Was soll daran anders sein?' : say.question), failure = error ?? playError ?? view.failure;

  return <section ref={page} className="creation-studio" aria-label={t('Erstellen')}>
    <div className="creation-columns"><div className="creation-work">
    {(aim || placed) && <p className="creation-aim" role="status" data-done={!aim || undefined}>
      <span>{aim ? t('Für „{0}“: {1}', aim.title, aim.name) : t('„{0}“ hängt jetzt an „{1}“.', placed!.name, placed!.title)}</span>
      {onOpenCard && <button type="button" className="text-button" onClick={() => onOpenCard((aim ?? placed)!.cardId)}>{t('Zur Karte')}</button>}
      <button type="button" className="icon-button" aria-label={t(aim ? 'Nicht mehr für diese Karte' : 'Schließen')} title={t(aim ? 'Nicht mehr für diese Karte' : 'Schließen')} onClick={() => { if (aim) aimCreation(undefined); else setPlaced(undefined); }}><X size={14} aria-hidden /></button></p>}
    <form className="ideas-ask creation-ask" onSubmit={event => { event.preventDefault(); void draw(); }}>
      <div className="creation-words">
        {picked && <span className="creation-basis" key={picked.id}>{look(picked)}
          <button type="button" aria-label={t('Auswahl aufheben')} title={t('Auswahl aufheben')} disabled={asking} onClick={() => { setPicked(undefined); field.current?.focus(); }}><X size={12} aria-hidden /></button></span>}
        <textarea ref={field} rows={1} aria-label={question} maxLength={CREATION_WORDS} value={text} disabled={asking}
          placeholder={t(picked ? say.change : say.example)} onChange={event => write(event.target.value)}
          onKeyDown={event => { if (!sendsMessage(event)) return; event.preventDefault(); if (!event.repeat) void draw(); }} />
      </div>
      <div className="ideas-ask-tools">
        <span className="creation-kinds" role="radiogroup" aria-label={t('Was soll entstehen?')}>{(['icon', 'picture'] as const).map(each => { const Sign = kindIcons[each]; return <label key={each} title={t(kindNames[each])}>
          <input type="radio" name="creation-kind" aria-label={t(kindNames[each])} checked={kind === each} disabled={asking || Boolean(picked)} onChange={() => { setWanted(each); field.current?.focus(); }} /><Sign size={15} aria-hidden /><span>{t(kindNames[each])}</span></label>; })}</span>
        {!without && <ConversationAgentSetup scope={{ projectId: scope.projectId, role: kind === 'picture' ? kind : 'create', ...(scope.team && { team: scope.team }) }} agents={able} popup disabled={busy || asking} onReadyChange={setChosen} onOffer={setOffer} onOpenAgents={onOpenAgents} />}
        {asking ? <button type="button" className="secondary-button" onClick={() => { wrote.current = false; void run({ action: 'cancel' }); }}>{t('Abbrechen')}</button>
          : <button type="submit" className="primary-button" disabled={!ready}>{t(picked ? 'Nachbessern' : say.start)}</button>}
      </div>
    </form>
    {without ? <p className="creation-note">{t('Bilder malt Codex. Das ist in ChatGPT ab Plus enthalten, mit Claude Code geht es noch nicht.')} {onOpenAgents && <button type="button" className="text-button" onClick={onOpenAgents}>{t('Agenten öffnen')}</button>}</p>
      : kind === 'picture' && !asking && failure === undefined && (!made || kindOf(made) === 'icon') && <p className="creation-note">{t('Ein Bild verbraucht dein Codex-Limit deutlich schneller als Text.')}</p>}
    {failure !== undefined && !asking && <p role="alert" className="inline-error">{t.message(failure)}</p>}
    {view.paused && !asking && <p className="creation-note">{t('Das Projekt ist angehalten. Der Agent zeichnet erst wieder, wenn es weitergeht.')}</p>}

    {asking ? <div className="creation-stage">
      <ul className="creation-tiles" data-kind={kind} aria-hidden>{Array.from({ length: kind === 'icon' ? ICONS_WANTED : view.asking!.change ? 1 : PICTURES_WANTED }, (_, tile) => <li key={tile} className="creation-tile" data-waiting style={{ '--at': tile } as CSSProperties}>{view.asking!.change && picked && look(picked)}</li>)}</ul>
      <p className="creation-line" role="status"><i aria-hidden />{view.asking!.change ? t(say.changing, view.asking!.change) : t(say.making, view.asking!.wish)}</p>
    </div> : round && <div className="creation-stage" key={round.id} data-fresh={round.id === fresh.current || undefined} role="group" aria-label={t('Vorschläge')}>
      <ul className="creation-tiles" data-kind={round.icons[0] && kindOf(round.icons[0])} data-picked={round.icons.some(({ id }) => id === picked?.id) || undefined}>{round.icons.map((icon, tile) => <li key={icon.id} style={{ '--at': tile } as CSSProperties}>
        <button type="button" className="creation-tile" data-tile={icon.id} aria-pressed={icon.id === picked?.id} aria-label={icon.name} title={icon.name} onClick={() => pick(icon)}>
          {look(icon)}{collection.some(({ id }) => id === icon.id) && <span className="creation-kept" title={t('In der Sammlung')}><Check size={14} aria-label={t('In der Sammlung')} /></span>}</button></li>)}</ul>
      <div className="creation-line">
        {rounds.length > 1 && <span className="creation-steps">
          <button type="button" className="icon-button" aria-label={t('Frühere Vorschläge')} title={t('Frühere Vorschläge')} disabled={index === 0} onClick={() => setAt(index - 1)}><ChevronLeft size={16} aria-hidden /></button>
          <small>{t('{0} von {1}', index + 1, rounds.length)}</small>
          <button type="button" className="icon-button" aria-label={t('Spätere Vorschläge')} title={t('Spätere Vorschläge')} disabled={index === rounds.length - 1} onClick={() => setAt(index + 1)}><ChevronRight size={16} aria-hidden /></button></span>}
        <span className="creation-wish"><bdi>{round.wish}</bdi>{round.change && <> · <bdi>{round.change}</bdi></>}</span>
        {picked && round.icons.some(({ id }) => id === picked.id) ? <span className="creation-choose">
          <button type="button" className="icon-button" aria-label={t('Als PNG speichern')} title={t('Als PNG speichern')} disabled={busy} onClick={() => void creations.save(picked.id, picked.file ? 'file' : 'png')}><Download size={16} aria-hidden /></button>
          {aim && view.may && !view.unsupported ? <button type="button" className="primary-button" disabled={busy} onClick={() => void place(picked)}>{t('An die Karte hängen')}</button> : inCollection ? <button type="button" className="primary-button" disabled={busy} onClick={() => setOpen(picked.id)}>{t('An Karte hängen')}</button>
            : view.may && !view.unsupported && <button type="button" className="primary-button" disabled={busy} onClick={() => void keep(picked)}>{t('In die Sammlung')}</button>}</span>
          : <button type="button" className="icon-button" aria-label={t('Vorschläge verwerfen')} title={t('Vorschläge verwerfen')} disabled={busy} onClick={() => void run({ action: 'forget', roundId: round.id })}><Trash2 size={16} aria-hidden /></button>}
      </div>
    </div>}
    </div>
    <div className="creation-side">
    {missing.length > 0 && <section className="creation-missing" aria-label={t('Fehlt noch')}><h3>{t('Fehlt noch')}</h3>
      <ul>{(allNeeds ? missing : missing.slice(0, NEEDS_SHOWN)).map(need => { const Sign = kindIcons[need.kind], title = titles.get(need.cardId) ?? ''; return <li key={need.id} data-aimed={need.id === aim?.needId || undefined}>
        <button type="button" title={need.place && t('Platzhalter in {0}', need.place)} disabled={!onOpenCard} onClick={() => onOpenCard?.(need.cardId)}><Sign size={16} aria-hidden /><span><b>{need.name}</b><small>{title}</small></span></button>
        {view.may && isMade(need.kind) && <button type="button" className="icon-button" disabled={asking} aria-label={t(says[need.kind].askFor, need.name)} title={t(says[need.kind].ask)} onClick={() => aimAt(need)}><Pencil size={14} aria-hidden /></button>}
        {view.may && <button type="button" className="icon-button" disabled={busy} aria-label={t('Datei für „{0}“ wählen', need.name)} title={t('Datei wählen')} onClick={() => void creations.add({ kind: need.kind, cardId: need.cardId, needId: need.id })}><Upload size={14} aria-hidden /></button>}</li>; })}</ul>
      {missing.length > NEEDS_SHOWN && !allNeeds && <button type="button" className="text-button" onClick={() => setAllNeeds(true)}>{t('Alle {0} zeigen', missing.length)}</button>}
    </section>}
    <section className="creation-collection" aria-label={t('Sammlung')}>
        <header><h3>{t('Sammlung')}</h3>{view.may && !view.unsupported && <button type="button" className="icon-button" disabled={busy} aria-label={t('Datei hinzufügen')} title={t('Datei hinzufügen')} onClick={() => void creations.add()}><Plus size={16} aria-hidden /></button>}</header>
        {view.unsupported ? <p className="creation-note">{t('Der Teamserver kennt diese Sammlung noch nicht. Speichere es so lange als Datei.')}</p> : collection.length ? <ul>{[...collection].reverse().map(item => <li key={item.id} data-creation={item.id}><Kept scope={scope} item={item} t={t} onOpen={() => setOpen(item.id)} />
          {item.kind === 'sound' && item.here && <SoundButton scope={scope} item={item} onError={setPlayError} />}</li>)}</ul>
          : view.may && <p className="creation-note">{t('Was du aufnimmst, liegt hier für alle Karten bereit.')}</p>}
        {!view.may && !view.unsupported && <p className="creation-note">{t('Aufnehmen kann, wer hier Agenten starten oder Karten verwalten darf.')}</p>}
    </section></div></div>
    {detail && <CreationDetail key={detail.id} {...{ scope, cards, needs: missing, creations, returnTo, onOpenCard }} item={detail} may={view.may} onClose={() => setOpen(undefined)} onImprove={improvable(detail) && (() => improve(improvable(detail)!))} />}
  </section>;
}

/** An icon as it was drawn, or any picture that lies on this device, also one that somebody took themselves. */
const improvable = ({ id, kind, name, svg, file, here }: Creation): Suggestion | undefined => svg ? { id, name, svg } : kind === 'picture' && file && here ? { id, name, file } : undefined;

function Kept({ scope, item, t, onOpen }: { scope: CreationScope; item: Creation; t: ReturnType<typeof creationPhrases.useText>; onOpen(): void }) {
  const cards = item.cards.length ? t('Hängt an {0} {0|Karte|Karten}', item.cards.length) : undefined;
  return <button type="button" aria-haspopup="dialog" aria-label={item.name} title={cards} onClick={onOpen}>
    <span className="creation-field"><CreationThing scope={scope} item={item} />{cards && <b aria-label={cards}>{item.cards.length}</b>}</span><bdi>{item.name}</bdi></button>;
}

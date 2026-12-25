import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, Trash2, X } from 'lucide-react';
import { CREATION_WORDS, ICONS_WANTED, type Creation, type CreationScope, type Drawing } from '../../shared/creations';
import type { AgentPreset } from '../../shared/types';
import { creationPhrases } from '../creations-language';
import { reducedMotion } from '../motion';
import { sendsMessage } from '../shortcuts';
import { useCreations } from '../use-creations';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { CreationDetail, type CardChoice } from './CreationDetail';
import type { AgentOffer } from './IdeaAgentSetup';
import './idea-composer.css';
import './creations.css';

interface Props { scope: CreationScope; /** Missing in a team, where they are read when somebody wants to choose one. */ cards?: readonly CardChoice[]; onOpenCard?: (cardId: string) => void; onOpenAgents?: () => void }
/** Only ever as a picture. Inside of the page a drawing could do more. */
export const DrawingImage = ({ svg, name }: { svg: string; name: string }) => <img src={`data:image/svg+xml,${encodeURIComponent(svg)}`} alt={name} draggable={false} />;

/** One field, a few suggestions, and what the project keeps. */
export function CreationStudio(props: Props) { return <Studio key={JSON.stringify(props.scope)} {...props} />; }

function Studio({ scope, cards, onOpenCard, onOpenAgents }: Props) {
  const t = creationPhrases.useText(), creations = useCreations(scope), { view, error, busy, asking, run } = creations;
  const [words, setWords] = useState(''), [change, setChange] = useState(''), [at, setAt] = useState<number>(), [picked, setPicked] = useState<Drawing>(), [open, setOpen] = useState<string>();
  const [agents, setAgents] = useState<AgentPreset[]>([]), [chosen, setChosen] = useState(false), [offer, setOffer] = useState<AgentOffer<unknown> | null>();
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
  const text = picked ? change : words, write = picked ? setChange : setWords, ready = !asking && !busy && !view.paused && Boolean(text.trim()) && (chosen || Boolean(offer));
  const draw = async () => {
    if (!ready) return;
    wrote.current = true; sent.current = { words: text, basis: picked?.id, last };
    if (await run({ action: 'draw', words: text, ...(picked && { basis: picked.id }), language: t.language }, async () => { if (!chosen) await offer!.take(); })) write('');
    else wrote.current = false;
  };
  const pick = (icon: Drawing) => { setPicked(old => old?.id === icon.id ? undefined : icon); setChange(''); };
  const improve = (icon: Drawing) => { improving.current = true; setOpen(undefined); setPicked(icon); setChange(''); };
  const returnTo = () => { const back = improving.current; improving.current = false; return back ? field.current : page.current?.querySelector<HTMLElement>(`[data-creation="${open}"] button`); };
  const keep = async (icon: Drawing) => {
    const from = page.current?.querySelector(`[data-tile="${icon.id}"] img`)?.getBoundingClientRect();
    if (from) flight.current = { id: icon.id, from };
    if (!await run({ action: 'keep', creationId: icon.id })) flight.current = undefined;
  };
  const question = t(picked ? 'Was soll daran anders sein?' : 'Welches Icon brauchst du?'), failure = error ?? view.failure;

  return <section ref={page} className="creation-studio" aria-label={t('Erstellen')}>
    <div className="creation-columns"><div className="creation-work">
    <form className="ideas-ask creation-ask" onSubmit={event => { event.preventDefault(); void draw(); }}>
      <div className="creation-words">
        {picked && <span className="creation-basis" key={picked.id}><DrawingImage {...picked} />
          <button type="button" aria-label={t('Auswahl aufheben')} title={t('Auswahl aufheben')} disabled={asking} onClick={() => { setPicked(undefined); field.current?.focus(); }}><X size={12} aria-hidden /></button></span>}
        <textarea ref={field} rows={1} aria-label={question} maxLength={CREATION_WORDS} value={text} disabled={asking}
          placeholder={t(picked ? 'Was soll daran anders sein? Zum Beispiel: dickerer Rand' : 'Welches Icon brauchst du? Zum Beispiel: Münze, golden')} onChange={event => write(event.target.value)}
          onKeyDown={event => { if (!sendsMessage(event)) return; event.preventDefault(); if (!event.repeat) void draw(); }} />
      </div>
      <div className="ideas-ask-tools">
        <ConversationAgentSetup scope={{ projectId: scope.projectId, role: 'create', ...(scope.team && { team: scope.team }) }} agents={agents} popup disabled={busy || asking} onReadyChange={setChosen} onOffer={setOffer} onOpenAgents={onOpenAgents} />
        {asking ? <button type="button" className="secondary-button" onClick={() => { wrote.current = false; void run({ action: 'cancel' }); }}>{t('Abbrechen')}</button>
          : <button type="submit" className="primary-button" disabled={!ready}>{t(picked ? 'Nachbessern' : 'Icons zeichnen')}</button>}
      </div>
    </form>
    {failure !== undefined && !asking && <p role="alert" className="inline-error">{t.message(failure)}</p>}
    {view.paused && !asking && <p className="creation-note">{t('Das Projekt ist angehalten. Der Agent zeichnet erst wieder, wenn es weitergeht.')}</p>}

    {asking ? <div className="creation-stage">
      <ul className="creation-tiles" aria-hidden>{Array.from({ length: ICONS_WANTED }, (_, tile) => <li key={tile} className="creation-tile" data-waiting style={{ '--at': tile } as CSSProperties}>{view.asking!.change && picked && <DrawingImage {...picked} />}</li>)}</ul>
      <p className="creation-line" role="status"><i aria-hidden />{view.asking!.change ? t('Der Agent bessert nach: {0}', view.asking!.change) : t('Der Agent zeichnet: {0}', view.asking!.wish)}</p>
    </div> : round && <div className="creation-stage" key={round.id} data-fresh={round.id === fresh.current || undefined} role="group" aria-label={t('Vorschläge')}>
      <ul className="creation-tiles" data-picked={round.icons.some(({ id }) => id === picked?.id) || undefined}>{round.icons.map((icon, tile) => <li key={icon.id} style={{ '--at': tile } as CSSProperties}>
        <button type="button" className="creation-tile" data-tile={icon.id} aria-pressed={icon.id === picked?.id} aria-label={icon.name} title={icon.name} onClick={() => pick(icon)}>
          <DrawingImage {...icon} />{collection.some(({ id }) => id === icon.id) && <span className="creation-kept" title={t('In der Sammlung')}><Check size={14} aria-label={t('In der Sammlung')} /></span>}</button></li>)}</ul>
      <div className="creation-line">
        {rounds.length > 1 && <span className="creation-steps">
          <button type="button" className="icon-button" aria-label={t('Frühere Vorschläge')} title={t('Frühere Vorschläge')} disabled={index === 0} onClick={() => setAt(index - 1)}><ChevronLeft size={16} aria-hidden /></button>
          <small>{t('{0} von {1}', index + 1, rounds.length)}</small>
          <button type="button" className="icon-button" aria-label={t('Spätere Vorschläge')} title={t('Spätere Vorschläge')} disabled={index === rounds.length - 1} onClick={() => setAt(index + 1)}><ChevronRight size={16} aria-hidden /></button></span>}
        <span className="creation-wish"><bdi>{round.wish}</bdi>{round.change && <> · <bdi>{round.change}</bdi></>}</span>
        {picked && round.icons.some(({ id }) => id === picked.id) ? <span className="creation-choose">
          <button type="button" className="icon-button" aria-label={t('Als PNG speichern')} title={t('Als PNG speichern')} disabled={busy} onClick={() => void creations.save(picked.id, 'png')}><Download size={16} aria-hidden /></button>
          {inCollection ? <button type="button" className="primary-button" disabled={busy} onClick={() => setOpen(picked.id)}>{t('An Karte hängen')}</button>
            : view.may && !view.unsupported && <button type="button" className="primary-button" disabled={busy} onClick={() => void keep(picked)}>{t('In die Sammlung')}</button>}</span>
          : <button type="button" className="icon-button" aria-label={t('Vorschläge verwerfen')} title={t('Vorschläge verwerfen')} disabled={busy} onClick={() => void run({ action: 'forget', roundId: round.id })}><Trash2 size={16} aria-hidden /></button>}
      </div>
    </div>}
    </div>
    <section className="creation-collection" aria-label={t('Sammlung')}>
        <h3>{t('Sammlung')}</h3>
        {view.unsupported ? <p className="creation-note">{t('Der Teamserver kennt diese Sammlung noch nicht. Speichere das Icon so lange als Datei.')}</p> : collection.length ? <ul>{[...collection].reverse().map(item => <li key={item.id} data-creation={item.id}><Kept item={item} t={t} onOpen={() => setOpen(item.id)} /></li>)}</ul>
          : view.may && <p className="creation-note">{t('Was du aufnimmst, liegt hier für alle Karten bereit.')}</p>}
        {!view.may && !view.unsupported && <p className="creation-note">{t('Aufnehmen kann, wer hier Agenten starten oder Karten verwalten darf.')}</p>}
    </section></div>
    {detail && <CreationDetail key={detail.id} {...{ scope, cards, creations, returnTo, onOpenCard }} item={detail} may={view.may} onClose={() => setOpen(undefined)} onImprove={detail.svg ? () => improve({ id: detail.id, name: detail.name, svg: detail.svg! }) : undefined} />}
  </section>;
}

function Kept({ item, t, onOpen }: { item: Creation; t: ReturnType<typeof creationPhrases.useText>; onOpen(): void }) {
  const cards = item.cards.length ? t('Hängt an {0} {0|Karte|Karten}', item.cards.length) : undefined;
  return <button type="button" aria-haspopup="dialog" aria-label={item.name} title={cards} onClick={onOpen}>
    <span className="creation-field">{item.svg && <DrawingImage svg={item.svg} name="" />}{cards && <b aria-label={cards}>{item.cards.length}</b>}</span><bdi>{item.name}</bdi></button>;
}

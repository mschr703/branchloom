import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, ChevronDown } from 'lucide-react';
import { CREATION_BACK, creationKinds, type Creation, type CreationChecks as Checks, type CreationKind, type CreationScope } from '../../shared/creations';
import { creationPhrases } from '../creations-language';
import { CreationThing, kindIcons, ListenButton } from './CreationThing';
import './team-agent-setup.css';

const many = { icon: 'Icons', picture: 'Bilder', sound: 'Sounds', model: '3D-Modelle', map: 'Spielwelten' } as const satisfies Record<CreationKind, string>;

/** Which kinds agents leave to people, and who may say that something fits. Everybody else only reads what applies. */
export function CheckRules({ checks: { kinds, people }, busy, onChange }: { checks: Checks; busy: boolean; onChange(kinds: CreationKind[], people: string[]): void }) {
  const t = creationPhrases.useText(), [open, setOpen] = useState(false), names = creationKinds.filter(kind => kinds.includes(kind)).map(kind => t(many[kind])).join(', ');
  if (!people) return names ? <p className="creation-checks creation-note">{t('Immer erst prüfen')}: {names}</p> : null;
  const allowed = people.filter(({ on }) => on).map(({ id }) => id), turn = <Item,>(all: readonly Item[], item: Item) => all.includes(item) ? all.filter(each => each !== item) : [...all, item];
  return <section className="creation-checks" aria-label={t('Immer erst prüfen')}>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><BadgeCheck size={16} aria-hidden /><span><b>{t('Immer erst prüfen')}</b><small>{names || t('Aus')}</small></span><ChevronDown size={15} aria-hidden /></button>
    {open && <div className="creation-check-rules">
      <p className="creation-note">{t('Agenten auf Karten machen das nicht selbst. Sie setzen einen Platzhalter und sagen, was fehlt.')}</p>
      <ul>{creationKinds.map(kind => { const Sign = kindIcons[kind], on = kinds.includes(kind); return <li key={kind}>
        <button type="button" className="team-agent-start" role="switch" aria-checked={on} disabled={busy} onClick={() => { const next = turn(kinds, kind); onChange(creationKinds.filter(each => next.includes(each)), allowed); }}><Sign size={15} aria-hidden /><b>{t(many[kind])}</b><span aria-hidden /></button></li>; })}</ul>
      {people.length > 0 && <fieldset disabled={busy}><legend>{t('„Passt“ sagen darf außer dir')}</legend>
        {people.map(({ id, name, on }) => <label key={id}><input type="checkbox" checked={on} onChange={() => { const next = turn(allowed, id); onChange(kinds, people.flatMap(person => next.includes(person.id) ? [person.id] : [])); }} /><bdi>{name}</bdi></label>)}
        <p className="creation-note">{t('Was andere aufnehmen, bekommt ein Agent erst danach.')}</p></fieldset>}
    </div>}
  </section>;
}

/** What became of the question whether it fits, as long as nobody has agreed. */
export const checkSaid = (t: ReturnType<typeof creationPhrases.useText>, { notYet }: Pick<Creation, 'notYet'>) => notYet === undefined ? t('Wartet auf „Passt“') : notYet ? t('Noch nicht: {0}', notYet) : t('Noch nicht');

/** A few words for whoever made it. Nobody has to write any. */
export function NotYet({ busy, onSend, onClose }: { busy: boolean; onSend(say?: string): void; onClose(): void }) {
  const t = creationPhrases.useText(), [say, setSay] = useState(''), field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); }, []);
  return <form className="creation-not-yet" onSubmit={event => { event.preventDefault(); if (!busy) onSend(say.trim() || undefined); }}
    onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <input ref={field} value={say} maxLength={CREATION_BACK} aria-label={t('Was soll daran anders sein?')} placeholder={t('Was soll anders sein? (freiwillig)')} onChange={event => setSay(event.target.value)} />
    <button type="submit" className="secondary-button" disabled={busy}>{t('Zurückgeben')}</button>
  </form>;
}

/** What somebody brought in and nobody has agreed to yet. */
export function Unchecked({ scope, items, titles, may, busy, onOpen, onPass, onListen, onError }: { scope: CreationScope; items: readonly Creation[]; titles: ReadonlyMap<string, string>; may: boolean; busy: boolean;
  onOpen(creationId: string): void; onPass(creationId: string): void; onListen(creationId: string): void; onError(reason: unknown): void }) {
  const t = creationPhrases.useText();
  return items.length ? <section className="creation-missing creation-unchecked" aria-label={t('Zu prüfen')}><h3>{t('Zu prüfen')}</h3>
    <ul>{items.map(item => { const about = item.notYet !== undefined ? checkSaid(t, item) : [item.by && t('Von {0}', item.by), item.cards.flatMap(id => titles.get(id) ?? []).join(', ')].filter(Boolean).join(' · '); return <li key={item.id}>
      <button type="button" aria-haspopup="dialog" onClick={() => onOpen(item.id)}><i><CreationThing scope={scope} item={item} /></i><span><b>{item.name}</b>{about && <small title={about} data-back={item.notYet !== undefined || undefined}>{about}</small>}</span></button>
      <ListenButton scope={scope} item={item} onOpen={() => onListen(item.id)} onError={onError} />
      {may && <button type="button" className="secondary-button" disabled={busy} aria-label={t('„{0}“ passt', item.name)} onClick={() => onPass(item.id)}>{t('Passt')}</button>}</li>; })}</ul>
    {!may && <p className="creation-note">{t('Ein Agent bekommt es erst, wenn der Owner oder jemand für ihn „Passt“ sagt.')}</p>}
  </section> : null;
}

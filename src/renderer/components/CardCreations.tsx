import { useEffect, useRef, useState } from 'react';
import { Check, Hourglass, Plus, SlidersHorizontal, Upload, X } from 'lucide-react';
import { creationKinds, NEED_NAME, type CardCreations as Material, type CardMaterialChange, type CardNeed, type CreationKind, type CreationScope } from '../../shared/creations';
import type { CreationAim } from '../creation-aim';
import { creationPhrases } from '../creations-language';
import { useTeamProjectNews } from '../team-project-news';
import { checkSaid } from './CreationChecks';
import { CreationThing, kindIcons, kindNames, ListenButton, SuggestionThing } from './CreationThing';
import './creations.css';

interface Props extends CreationScope {
  cardId: string;
  title: string;
  /** The team that works on this project of mine. Its members add things too. */
  host?: string | null;
  /** Something that changes when a run on this card begins or ends. */
  runs?: unknown;
  /** Leads to „Erstellen“ in the Design tab. */
  onCreate?: (aim: CreationAim) => void;
  /** Leads there as well, to something that an agent built on this card. */
  onShow?: (creationId: string) => void;
  /** Leads to where an agent is started. It never starts one. */
  onBuild?: () => void;
}
const examples = { icon: 'Zum Beispiel: Münze, golden', picture: 'Zum Beispiel: Hintergrund fürs Menü', sound: 'Zum Beispiel: Explosion, kurz', model: 'Zum Beispiel: Schatztruhe', map: 'Zum Beispiel: Insel mit Hafen' } as const satisfies Record<CreationKind, string>;

const ways = { icon: 'Zeichnen lassen', picture: 'Malen lassen', sound: 'Bei Roblox suchen', model: 'Bauen lassen', map: 'Bauen lassen' } as const satisfies Record<CreationKind, string>;

type Item = Material['items'][number];
const elsewhere = ({ file, here }: Item) => Boolean(file) && !here;

/** What the agent of this card gets, and what somebody still has to make. */
export function CardCreations(props: Props) { return <CardMaterial key={JSON.stringify([props.projectId, props.team, props.cardId])} {...props} />; }

function CardMaterial({ projectId, team, host, cardId, title, runs, onCreate, onShow, onBuild }: Props) {
  const [rulesOpen, setRulesOpen] = useState(false);
  const t = creationPhrases.useText(), [material, setMaterial] = useState<Material>(), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false), [adding, setAdding] = useState(false);
  const scope: CreationScope = { projectId, ...(team && { team }) }, live = useRef(true), step = useRef(0), plus = useRef<HTMLButtonElement>(null);
  /** An answer that was overtaken by a later step is no longer true. */
  const ask = async (change?: CardMaterialChange) => {
    const own = ++step.current, found = await window.studio.cardCreations({ ...scope, cardId, ...(change && { change }) });
    if (live.current && own === step.current) setMaterial(found);
    return found;
  };
  // Without an answer the card stays as it is. The start shows what the agent really gets.
  const look = () => { if (typeof window.studio.cardCreations === 'function') void ask().catch(() => {}); };
  useEffect(() => { live.current = true; look(); return () => { live.current = false; }; }, [runs]);
  useEffect(() => window.studio.onStudioImportsChanged?.(() => {
    setMaterial(current => current?.robloxSounds ? { ...current, robloxSounds: undefined } : current);
    look();
  }), []);
  const news = team?.workspaceId ?? host;
  useTeamProjectNews(news ?? '', projectId, look, Boolean(news));
  if (!material) return null;
  const { items, needs, may, passes, unsupported } = material, built = onShow ? material.built ?? [] : [], unseen = items.filter(({ waits }) => waits), open = needs.filter(({ creationId }) => !creationId), there = needs.flatMap(need => { const item = items.find(({ id }) => id === need.creationId); return item && !item.waits ? [{ need, item }] : []; }),
    away = there.filter(({ item }) => elsewhere(item)), ready = there.filter(({ item }) => !elsewhere(item)), adds = may && !unsupported;
  const rules = material.cardChecks, custom = rules && Object.keys(rules.overrides).length > 0;
  if (!adds && !items.length && !needs.length && !custom && !built.length) return null;

  const attempt = async <Result,>(work: () => Promise<Result>): Promise<Result | undefined> => {
    setBusy(true); setError(undefined);
    try { return await work(); } catch (reason) { if (live.current) { setError(reason); look(); } } finally { if (live.current) setBusy(false); }
  };
  /** An agent on this computer only gets what lies on it. */
  const lies = ({ by }: Item) => by ? t('Die Datei liegt auf dem Computer von {0}.', by) : t.message('Die Datei liegt auf einem anderen Computer.');
  const change = (input: CardMaterialChange) => attempt(() => ask(input));
  const choose = (input: { kind?: CreationKind; needId?: string; name?: string; creationId?: string }) => attempt(async () => { const added = await window.studio.addCreationFile({ ...scope, cardId, ...input }); if (added) await ask(); return added; });
  const create = ({ id: needId, kind, name }: Pick<CardNeed, 'id' | 'kind' | 'name'>) => onCreate?.({ projectId, cardId, title, needId, kind, name });
  const close = () => { setAdding(false); plus.current?.focus(); };

  return <section className="card-material" aria-label={t('Material')}>
    <header><strong>{t('Material')}</strong>
      {items.length > 0 && <ul className="card-material-items">{items.map(item => <li key={item.id} title={elsewhere(item) ? `${item.name}. ${lies(item)}` : item.name} data-kind={item.kind}><CreationThing scope={scope} item={item} name={item.name} />
        <ListenButton scope={scope} item={item} onOpen={() => void attempt(() => window.studio.creations({ ...scope, action: 'openSound', creationId: item.id }))} onError={setError} />
        {may && <button type="button" className="card-material-off" disabled={busy} aria-label={t('„{0}“ von dieser Karte nehmen', item.name)} title={t('„{0}“ von dieser Karte nehmen', item.name)} onClick={() => void change({ action: 'hangCreation', creationId: item.id, on: false })}><X size={11} aria-hidden /></button>}</li>)}</ul>}
      {rules && (rules.editable || custom) && <button type="button" className="icon-button card-material-policy" aria-label={t('Platzhalter für diese Karte')} title={t('Platzhalter für diese Karte')} aria-expanded={rulesOpen} data-custom={custom || undefined} onClick={() => setRulesOpen(!rulesOpen)}><SlidersHorizontal size={15} aria-hidden /></button>}
      {adds && <button ref={plus} type="button" className="icon-button" aria-expanded={adding} aria-label={t('Material hinzufügen')} title={t('Material hinzufügen')} onClick={() => { setError(undefined); setAdding(!adding); }}><Plus size={16} aria-hidden /></button>}
    </header>
    {built.length > 0 && <div className="card-built"><span>{t('Vom Agenten gebaut')}</span>
      <ul className="card-material-items">{built.map(item => { const opens = t('„{0}“ in „Erstellen“ ansehen', item.name); return <li key={item.id}><button type="button" aria-label={opens} title={opens} onClick={() => onShow!(item.id)}><SuggestionThing scope={scope} icon={item} /></button></li>; })}</ul>
      <button type="button" className="text-button" onClick={() => onShow!(built[0]!.id)}>{t('In „Erstellen“ ansehen')}</button></div>}
    {rulesOpen && rules && <fieldset className="card-material-rules" disabled={busy || !rules.editable}>
      <legend>{t('Platzhalter für diese Karte')}</legend>
      <p>{t('Der Agent lässt die gewählten Arten für dich frei. Freigaben für die Sammlung bleiben bestehen.')}</p>
      {creationKinds.map(kind => {
        const Sign = kindIcons[kind], current = rules.overrides[kind];
        return <label key={kind}><Sign size={15} aria-hidden />{t(kindNames[kind])}
          <select aria-label={t(kindNames[kind])} value={current === undefined ? 'inherit' : current ? 'hold' : 'allow'}
            onChange={event => void change({ action: 'setCardCheck', kind, on: event.target.value === 'inherit' ? null : event.target.value === 'hold' })}>
            <option value="inherit">{t(rules.project.includes(kind) ? 'Projekt · Platzhalter' : 'Projekt · Agent entscheidet')}</option>
            <option value="hold">{t('Nur Platzhalter')}</option>
            <option value="allow">{t('Agent entscheidet')}</option>
          </select>
        </label>;
      })}
    </fieldset>}
    {adding && adds && <NeedForm robloxSounds={!!material.robloxSounds} busy={busy} onClose={close} onAdd={async (kind, name, wait) => { if (await change({ action: 'addNeed', kind, name, wait })) close(); }}
      onFile={async (kind, name) => { if (await choose({ kind, ...(name && { name }) })) close(); }}
      onCreate={onCreate && (async (kind, name, wait) => { const added = await change({ action: 'addNeed', kind, name, wait }); if (added?.needId) { close(); create({ id: added.needId, kind, name }); } })} />}
    {(needs.length > 0 || unseen.length > 0) && <ul className="card-needs">
      {open.map(need => { const Sign = kindIcons[need.kind], canCreate = onCreate && (need.kind !== 'sound' || material.robloxSounds), waits = t(need.wait ? 'Agent mit Platzhalter anfangen lassen' : 'Agent warten lassen, bis es da ist'); return <li key={need.id}>
        <Sign size={16} aria-label={t(kindNames[need.kind])} />
        <span><b>{need.name}</b><small title={need.place}>{need.wait ? t('Der Agent wartet darauf') : need.place ? t('Platzhalter in {0}', need.place) : t('Fehlt noch')}</small></span>
        {adds && <span className="card-need-steps">
          {canCreate && <button type="button" className="text-button" disabled={busy} onClick={() => create(need)}>{t(need.kind === 'sound' ? 'Suchen' : 'Erstellen')}</button>}
          {need.kind !== 'map' && (canCreate
            ? <button type="button" className="icon-button" disabled={busy} aria-label={t('Datei für „{0}“ wählen', need.name)} title={t('Datei wählen')} onClick={() => void choose({ kind: need.kind, needId: need.id })}><Upload size={14} aria-hidden /></button>
            : <button type="button" className="text-button" disabled={busy} onClick={() => void choose({ kind: need.kind, needId: need.id })}>{t('Datei wählen')}</button>)}
          <button type="button" className="icon-button" aria-pressed={need.wait} disabled={busy} aria-label={`${need.name}: ${waits}`} title={waits} onClick={() => void change({ action: 'changeNeed', needId: need.id, wait: !need.wait })}><Hourglass size={14} aria-hidden /></button>
          <button type="button" className="icon-button" disabled={busy} aria-label={t('„{0}“ wird nicht mehr gebraucht', need.name)} title={t('Wird nicht mehr gebraucht')} onClick={() => void change({ action: 'removeNeed', needId: need.id })}><X size={14} aria-hidden /></button></span>}
      </li>; })}
      {unseen.map(item => { const Sign = kindIcons[item.kind]; return <li key={item.id}>
        <Sign size={16} aria-label={t(kindNames[item.kind])} />
        <span><b>{item.name}</b><small title={item.notYet}>{checkSaid(t, item)}</small></span>
        {passes && <button type="button" className="text-button" disabled={busy} aria-label={t('„{0}“ passt', item.name)} onClick={() => void change({ action: 'passCreation', creationId: item.id })}>{t('Passt')}</button>}
      </li>; })}
      {away.map(({ need, item }) => { const Sign = kindIcons[item.kind], label = `${need.name}: ${t('Dieselbe Datei hier wählen')}`; return <li key={need.id}>
        <Sign size={16} aria-label={t(kindNames[item.kind])} />
        <span><b>{need.name}</b><small>{lies(item)}</small></span>
        {adds && item.kind !== 'map' && <button type="button" className="icon-button" disabled={busy} aria-label={label} title={t('Dieselbe Datei hier wählen')} onClick={() => void choose({ creationId: item.id })}><Upload size={14} aria-hidden /></button>}
      </li>; })}
      {ready.length > 0 && <li data-ready>
        <Check size={16} aria-hidden />
        <span><b>{ready.map(({ need }) => need.name).join(', ')}</b><small>{t('{0|Ist|Sind} da und {0|kommt|kommen} beim nächsten Lauf ins Projekt', ready.length)}</small></span>
        {onBuild && <button type="button" className="text-button" onClick={onBuild}>{t('Jetzt einbauen')}</button>}
      </li>}
    </ul>}
    {error !== undefined && <p className="inline-error" role="alert">{t.message(error)}</p>}
  </section>;
}

function NeedForm({ robloxSounds, busy, onAdd, onFile, onCreate, onClose }: { robloxSounds: boolean; busy: boolean; onAdd(kind: CreationKind, name: string, wait: boolean): Promise<void>; onFile(kind: CreationKind, name: string): Promise<void>; onCreate?: (kind: CreationKind, name: string, wait: boolean) => Promise<void>; onClose(): void }) {
  const t = creationPhrases.useText(), [kind, setKind] = useState<CreationKind>('icon'), [name, setName] = useState(''), [wait, setWait] = useState(false), field = useRef<HTMLInputElement>(null), said = name.trim();
  useEffect(() => { field.current?.focus(); }, []);
  return <form className="card-need-form" aria-label={t('Material hinzufügen')} onSubmit={event => { event.preventDefault(); if (said && !busy) void onAdd(kind, said, wait); }}
    onKeyDown={event => { if (event.key !== 'Escape') return; event.stopPropagation(); onClose(); }}>
    <div className="card-need-kinds" role="radiogroup" aria-label={t('Was für Material?')}>{creationKinds.map(each => { const Sign = kindIcons[each]; return <label key={each}><input type="radio" name="card-need-kind" checked={kind === each} onChange={() => setKind(each)} /><Sign size={15} aria-hidden />{t(kindNames[each])}</label>; })}</div>
    <input ref={field} type="text" value={name} maxLength={NEED_NAME} aria-label={t('Was fehlt?')} placeholder={t(examples[kind])} onChange={event => setName(event.target.value)} />
    <label className="card-need-wait"><input type="checkbox" checked={wait} onChange={event => setWait(event.target.checked)} />{t('Agent wartet, bis es da ist')}</label>
    <div className="card-need-ways">
      <button type="submit" className="primary-button" disabled={busy || !said}>{t('Mache ich selbst')}</button>
      {onCreate && (kind !== 'sound' || robloxSounds) && <button type="button" className="secondary-button" disabled={busy || !said} onClick={() => void onCreate(kind, said, wait)}>{t(ways[kind])}</button>}
      {kind !== 'map' && <button type="button" className="secondary-button" disabled={busy} onClick={() => void onFile(kind, said)}>{t('Datei wählen')}</button>}
    </div>
  </form>;
}

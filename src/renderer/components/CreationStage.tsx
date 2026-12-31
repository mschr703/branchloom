import { useState, type CSSProperties, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, Trash2 } from 'lucide-react';
import { isRough } from '../../shared/block-model';
import { canFollow, currentVersion, type CreationOrder, type CreationScope, type CreationsView, type MadeKind, type Suggestion } from '../../shared/creations';
import { basisOf, isBuilt, WANTED, type Work, type WorkStep } from '../creation-works';
import { creationPhrases } from '../creations-language';
import { SuggestionThing } from './CreationThing';
import { ModelStage } from './ModelStage';

/** What the agent is doing, for something new and for a change. */
const makes = {
  icon: ['Der Agent zeichnet.', 'Der Agent bessert nach: {0}'], picture: ['Codex malt.', 'Codex ändert das Bild: {0}'],
  model: ['Der Agent baut.', 'Der Agent baut um: {0}'], map: ['Der Agent entwirft die Spielwelt.', 'Der Agent baut um: {0}'],
} as const satisfies Record<MadeKind, readonly [string, string]>;
/** Why there are several of them, and what becomes of the one that somebody picks. */
const why = { rough: '{0} grobe Entwürfe zur Auswahl. So siehst du früh, welche Richtung passt. Ausgearbeitet wird nur der, den du wählst.', ready: '{0} Vorschläge zur Auswahl. Nimm den, der am besten passt, oder lass ihn noch ändern.' } as const;

export interface StageActions {
  show(stepId: string): void; pick(icon: Suggestion): void; workOut(icon: Suggestion): void; save(icon: Suggestion): void; keep(icon: Suggestion): void; open(creationId: string): void; forget(roundId: string): void;
  cancel(order: CreationOrder): void; /** Clears a failed one away. */ remove(orderId: string): void; again(order: CreationOrder): void; rephrase(order: CreationOrder): void;
  /** The field is about this one now. */ improve(icon: Suggestion): void; openCard?(cardId: string): void;
  /** Only while a card waits for something like this, or for a new version of what was built there. */
  place?(icon: Suggestion): void;
}
interface Props { scope: CreationScope; view: CreationsView; work: Work; step: WorkStep; /** The card on which an agent built it. Without a title it is off the board. */ home?: { cardId: string; title?: string }; picked?: Suggestion; busy: boolean; /** An agent could start now. */ free: boolean; /** Nobody has seen it yet. */ fresh: boolean; actions: StageActions }

/** The suggestions of one piece of work, or how far the agent is with them. */
export function CreationStage(props: Props) {
  const { work, step } = props, t = creationPhrases.useText(), at = work.steps.indexOf(step), show = (to: number) => props.actions.show(work.steps[to]!.id);
  const steps = work.steps.length > 1 && <span className="creation-steps">
    <button type="button" className="icon-button" aria-label={t('Frühere Vorschläge')} title={t('Frühere Vorschläge')} disabled={at === 0} onClick={() => show(at - 1)}><ChevronLeft size={16} aria-hidden /></button>
    <small>{t('{0} von {1}', at + 1, work.steps.length)}</small>
    <button type="button" className="icon-button" aria-label={t('Spätere Vorschläge')} title={t('Spätere Vorschläge')} disabled={at === work.steps.length - 1} onClick={() => show(at + 1)}><ChevronRight size={16} aria-hidden /></button></span>;
  return step.round ? <Suggestions key={step.id} {...props} steps={steps} /> : step.failure !== undefined ? <Failure {...props} steps={steps} /> : <Waiting {...props} steps={steps} />;
}

function Reason({ count, rough }: { count: number; rough: boolean }) {
  const t = creationPhrases.useText();
  return count > 1 ? <p className="creation-note creation-why">{t(rough ? why.rough : why.ready, count)}</p> : null;
}

type PartProps = Props & { steps: ReactNode };
function Waiting({ scope, view, step, steps, actions }: PartProps) {
  const t = creationPhrases.useText(), order = step.order!, { kind, change } = order, basis = basisOf(view, order.basis), several = change === undefined || kind === 'icon', [making, changing] = makes[kind];
  const before = change !== undefined && basis && <SuggestionThing scope={scope} icon={basis} />;
  return <div className="creation-stage">
    {isBuilt(kind) && <div className="creation-model" data-waiting aria-hidden>{before}</div>}
    <ul className="creation-tiles" data-kind={kind} aria-hidden>{Array.from({ length: several ? WANTED[kind] : 1 }, (_, tile) => <li key={tile} className="creation-tile" data-waiting style={{ '--at': tile } as CSSProperties}>{before}</li>)}</ul>
    {several && <Reason count={WANTED[kind]} rough={isBuilt(kind)} />}
    <div className="creation-line">{steps}<span className="creation-wish" role="status">{change === undefined ? t(making) : t(changing, change)}</span>
      <button type="button" className="secondary-button" onClick={() => actions.cancel(order)}>{t('Abbrechen')}</button></div>
    {view.asking?.length === 1 && <p className="creation-note">{t('Das dauert etwas. Du kannst solange etwas anderes anfangen.')}</p>}
  </div>;
}

function Failure({ view, step, steps, busy, free, actions }: PartProps) {
  const t = creationPhrases.useText(), order = step.order!, remove = t('Auftrag entfernen');
  return <div className="creation-stage">
    <p role="alert" className="inline-error">{t.message(step.failure!)}</p>
    <div className="creation-line">{steps}<span className="creation-wish">{order.change && <bdi>{order.change}</bdi>}</span>
      <span className="creation-choose"><button type="button" className="secondary-button" onClick={() => actions.rephrase(order)}>{t('Anders beschreiben')}</button>
        {(!order.basis || basisOf(view, order.basis)) && <button type="button" className="primary-button" disabled={!free} onClick={() => actions.again(order)}>{t('Noch einmal')}</button>}</span>
      <button type="button" className="icon-button" aria-label={remove} title={remove} disabled={busy} onClick={() => actions.remove(order.id)}><Trash2 size={16} aria-hidden /></button></div>
  </div>;
}

function Suggestions({ scope, view, work, step, steps, home, picked, busy, free, fresh, actions }: PartProps) {
  const t = creationPhrases.useText(), [arrives] = useState(fresh), round = step.round!, { collection, past } = view;
  const chosen = round.icons.find(({ id }) => id === picked?.id), shown = chosen ?? round.icons[0]!;
  /** What the buttons are about. A model on the stage has them without being chosen first. */
  const about = chosen ?? (shown.model === undefined ? undefined : shown), kept = about && collection.find(({ id }) => id === about.id), archived = about && past?.some(({ id }) => id === about.id);
  /** What an agent built on a card is no draft. The next step is to have it changed. */
  const built = round.cardId !== undefined && round.change === undefined, alone = about && !chosen && round.icons.length === 1;
  const rough = !built && about?.model !== undefined && isRough(about.model), next = rough || built || kept?.cards.length ? 'secondary-button' : 'primary-button', saves = t(about?.model === undefined ? 'Als PNG speichern' : 'Als GLB speichern');
  // What this round began with may have a newer version by now, or be gone.
  const origin = round.versionOf ?? round.instead, newest = origin && currentVersion(origin, view), before = newest && canFollow(newest) ? newest : undefined, renews = before?.notYet !== undefined, adds = view.may && !view.unsupported;
  return <div className="creation-stage" data-fresh={arrives || undefined} role="group" aria-label={t('Vorschläge')}>
    {shown.model !== undefined && <ModelStage scope={scope} item={shown} />}
    {/* One from a card already stands there in large, and nobody chooses it from several. */}
    {!(built && round.icons.length === 1) && <ul className="creation-tiles" data-kind={work.kind} data-picked={Boolean(chosen) || undefined}>{round.icons.map((icon, tile) => <li key={icon.id} style={{ '--at': tile } as CSSProperties}>
      <button type="button" className="creation-tile" data-tile={icon.id} aria-pressed={icon === chosen} aria-label={icon.name} title={icon.name} onClick={() => actions.pick(icon)}>
        <SuggestionThing scope={scope} icon={icon} />{collection.some(({ id }) => id === icon.id) && <span className="creation-kept" title={t('In der Sammlung')}><Check size={14} aria-label={t('In der Sammlung')} /></span>}</button></li>)}</ul>}
    {built && home && <div className="creation-from"><p className="creation-note creation-why">{home.title === undefined ? t('Gebaut in einer Karte, die nicht mehr auf dem Board ist.') : t('Gebaut in „{0}“.', home.title)} {t('Der Agent hat es aus einfachen Teilen beschrieben. Im Projekt kann es feiner sein.')}</p>
      {home.title !== undefined && actions.openCard && <button type="button" className="text-button" onClick={() => actions.openCard!(home.cardId)}>{t('Zur Karte')}</button>}</div>}
    {home && !built && actions.place && <p className="creation-note">{t('Häng die neue Fassung an die Karte. Dann bekommt sie der Agent beim nächsten Lauf.')}</p>}
    <Reason count={round.icons.length} rough={round.icons.every(icon => icon.model !== undefined && isRough(icon.model))} />
    <div className="creation-line">{steps}<span className="creation-wish">{round.change && <bdi>{round.change}</bdi>}</span>
      {about && <span className="creation-choose">
        <button type="button" className="icon-button" aria-label={saves} title={saves} disabled={busy} onClick={() => actions.save(about)}><Download size={16} aria-hidden /></button>
        {/* With several of them somebody chooses one first. */}
        {alone && <button type="button" className={built ? 'primary-button' : 'secondary-button'} onClick={() => actions.improve(about)}>{t('Nachbessern')}</button>}
        {/* The next step for a rough model. It can also be kept the way it is. */}
        {rough && <button type="button" className="primary-button" disabled={!free} onClick={() => actions.workOut(about)}>{t('Ausarbeiten')}</button>}
        {archived ? <span className="creation-note">{t('Frühere Fassung')}</span>
          : actions.place && adds ? <button type="button" className={next} disabled={busy} onClick={() => actions.place!(about)}>{t('An die Karte hängen')}</button>
          : kept ? <button type="button" className={next} disabled={busy} onClick={() => actions.open(about.id)}>{t('An Karte hängen')}</button>
          : adds && <button type="button" className={next} disabled={busy} onClick={() => actions.keep(about)}>{t(renews ? 'Neue Fassung abgeben' : before ? 'Neue Fassung speichern' : 'In die Sammlung')}</button>}</span>}
      {!chosen && <button type="button" className="icon-button" aria-label={t('Vorschläge verwerfen')} title={t('Vorschläge verwerfen')} disabled={busy} onClick={() => actions.forget(round.id)}><Trash2 size={16} aria-hidden /></button>}
    </div>
    {about && !kept && !archived && !actions.place && !renews && before && before.cards.length > 0 && <p className="creation-note">{t('An den Karten bleibt die bisherige Fassung von „{0}“.', before.name)}</p>}
  </div>;
}

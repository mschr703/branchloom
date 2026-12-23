import type { LanguagePreference } from '../language';
import { jointText } from './joint-phrases-language';
import { workflowLabels } from './workflow-language';
import { boardLabels, boardCount } from '../board-language';
import { useState } from 'react';
import { ArrowDown, ArrowUpRight, Check, Clock3 } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import { TeamReferenceMark } from './TeamCardReferences';
import './team-run-dependencies.css';

type Card = CollaborativeTeamBoard['cards'][number];
type Props = { language?: LanguagePreference; card: Card; cards: Card[]; onOpenCard?: (id: string) => void; offline?: boolean };
const name = (list: Card[], id: string) => list.find(c => c.id === id)?.title || '#' + id.slice(0, 6);

export function TeamRunBlocker({ card, cards, english, language = english ? 'en' : 'de' }: Props & { english?: boolean }) {
  const waiting = card.runGate?.dependencies.filter(dep => dep.status === 'blocked');
  if (!waiting?.length) return <TeamReferenceMark cardId={card.id} />;
  const t = boardLabels(language);
  return <><TeamReferenceMark cardId={card.id} /><span className="team-run-blocker" id={'team-dependency-' + card.id}>
    <Clock3 size={13} aria-hidden="true" />
    <span>{t('wait')}{name(cards, waiting[0]!.prerequisiteCardId)}{waiting.length > 1 && ' +' + (waiting.length - 1)}</span>
  </span></>;
}

export function TeamRunDependencies({ card, cards, offline, onOpenCard, language = 'de' }: Props) {
  const t = boardLabels(language);
  const source = { plan: workflowLabels(language)('workflows'), split: t('subtask'), manual: t('card'), whiteboard: t('whiteboard') };
  if (!card.runGate?.dependencies.length) return null;
  return <section className="team-run-links" aria-label={t('prereqs')}>
    <strong>{offline ? t('lastOrder') : card.runGate.canStart ? t('met') : t('beforeStart')}</strong>
    <ul>{card.runGate.dependencies.map(dep => {
      const id = dep.prerequisiteCardId;
      const Icon = dep.status === 'blocked' ? Clock3 : Check;
      return <li key={id}><Icon size={15} aria-hidden="true" /><div>
        {onOpenCard && cards.some(c => c.id === id) ? <button type="button" onClick={() => onOpenCard(id)}>
          <bdi>{name(cards, id)}</bdi><ArrowUpRight size={14} aria-hidden="true" /></button> : <strong>{name(cards, id)}</strong>}
        <small>{source[dep.source]} · #{id.slice(0, 6)}{dep.runId && t('runId') + dep.runId.slice(0, 8)}</small>
        <p>{jointText.message(language, dep.detail)}</p></div></li>;
    })}</ul>
  </section>;
}

/** Only explicit order links belong here. A manager suggestion is not a dependency. */
export function ManagerRunOrder({ cards, onOpenCard, offline, initiallyOpen, language = 'de' }: Omit<Props, 'card'> & { initiallyOpen?: boolean }) {
  const t = boardLabels(language);
  const [more, setMore] = useState(false);
  const links = cards.filter(c => !c.completedAt && c.runGate?.dependencies.length)
    .sort((a,b) => Number(a.runGate!.canStart) - Number(b.runGate!.canStart));
  if (!links.length) return null;
  const waiting = links.filter(c => !c.runGate!.canStart).length;
  return <details className="team-run-order" open={initiallyOpen}>
    <summary>{t('order')} <span>{offline ? t('last') : waiting ? boardCount(language, 'waiting', waiting) : t('met')}</span></summary>
    {links.slice(0, more ? undefined : 4).map(card => <div key={card.id}>
      <TeamRunDependencies language={language} card={card} cards={cards} onOpenCard={onOpenCard} offline={offline} />
      <div className="team-run-child"><ArrowDown size={14} aria-hidden="true" />
        {onOpenCard ? <button type="button" onClick={() => onOpenCard(card.id)}>{card.title}
          <ArrowUpRight size={14} aria-hidden="true" /></button> : <strong>{card.title}</strong>}</div>
    </div>)}
    {links.length > 4 && <button className="text-button" type="button" onClick={() => setMore(v => !v)}>
      {more ? t('less') : t('showAll', links.length)}</button>}
  </details>;
}

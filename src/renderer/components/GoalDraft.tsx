import { ArrowUpRight, X } from 'lucide-react';
import { useId, useState } from 'react';
import { chosenParts, GOAL_LIMITS, uncoveredSigns, type GoalPart, type GoalProposal, type ProjectGoal } from '../../shared/project-goal';
import type { ProjectSnapshot } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { languageLocale } from '../language';
import { goalText } from './project-goal-language';
import { QuestionChoice } from './QuestionChoice';
import './project-goals.css';

interface Props {
  snapshot: ProjectSnapshot;
  /** Missing until the draft was saved for the first time. */
  goal?: ProjectGoal;
  proposal: GoalProposal;
  disabled: boolean;
  onEdit: (proposal: GoalProposal) => void;
  onCreate: (hold: boolean) => void;
  onDiscard: () => void;
  onOpenCard?: (cardId: string) => void;
}

/** One line of text that grows with its words, so nothing is cut off in a narrow window. */
function Line({ label, value, limit, disabled, className, onChange }: { label: string; value: string; limit: number; disabled: boolean; className?: string; onChange: (value: string) => void }) {
  return <textarea rows={1} className={className} aria-label={label} value={value} maxLength={limit} disabled={disabled} onChange={event => onChange(event.target.value.replace(/\s*\n\s*/g, ' '))}
    onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />;
}

/** Cards the manager would create for a goal. Nothing of it stands on the board before the person says so here. */
export function GoalDraft({ snapshot, goal, proposal, disabled, onEdit, onCreate, onDiscard, onOpenCard }: Props) {
  const t = goalText.useText(), id = useId(), list = new Intl.ListFormat(languageLocale(useUiLanguage()));
  const [hold, setHold] = useState(true);
  const { signs, parts } = proposal, chosen = chosenParts(proposal), fresh = chosen.filter(part => !part.cardId).length;
  // What cards of the goal already point to keeps its wording.
  const fixed = goal?.cards.length ? goal.signs.length : 0, open = new Set(uncoveredSigns(signs, [...chosen, ...goal?.cards ?? []]));
  const queued = snapshot.queue.state === 'running', change = (key: string, next: Partial<GoalPart>) => onEdit({ ...proposal, parts: parts.map(part => part.key === key ? { ...part, ...next } : part) });
  const name = (key: string) => {
    const place = parts.findIndex(part => part.key === key);
    const card = place < 0 && snapshot.cards.find(item => item.id === key);
    return place >= 0 ? String(place + 1) : card ? t('„{0}“', card.title) : undefined;
  };
  const dropSign = (index: number) => onEdit({ ...proposal, signs: signs.filter((_, place) => place !== index),
    parts: parts.map(part => ({ ...part, signs: part.signs.flatMap(sign => sign === index ? [] : [sign > index ? sign - 1 : sign]) })) });
  return <div className="project-chat-draft goal-draft">
    <div className="project-chat-draft-head"><h3>{fixed ? t('Neue Karten für dieses Ziel') : t('Ziel')}</h3><span>{t('Entwurf')}</span></div>
    <div className="goal-draft-words">
      <Line className="goal-draft-title" label={t('Was soll am Ende möglich sein?')} value={proposal.title} limit={GOAL_LIMITS.title} disabled={disabled} onChange={title => onEdit({ ...proposal, title })} />
      <textarea rows={1} aria-label={t('Beschreibung')} value={proposal.text} maxLength={GOAL_LIMITS.text} disabled={disabled} onChange={event => onEdit({ ...proposal, text: event.target.value })} />
    </div>
    <section aria-labelledby={`${id}-cards`}><h4 id={`${id}-cards`}>{t('Karten in ihrer Reihenfolge')}</h4>
      <ol className="goal-draft-cards">{parts.map((part, index) => {
        const first = (chosen.find(item => item.key === part.key)?.after ?? part.after).flatMap(key => name(key) ?? []), number = index + 1;
        return <li key={part.key} data-out={part.out || undefined}>
          <input type="checkbox" checked={!part.out} disabled={disabled} aria-label={t('„{0}“ mitnehmen', part.title || number)} onChange={() => onEdit({ ...proposal, parts: parts.map(item => {
            if (item.key !== part.key) return item;
            const { out, ...rest } = item;
            return out ? rest : { ...rest, out: true as const };
          }) })} />
          <span aria-hidden="true">{number}</span>
          <div>{part.cardId ? <>
            {onOpenCard ? <button type="button" className="goal-card" onClick={() => onOpenCard(part.cardId!)}>{part.title}<ArrowUpRight size={13} aria-hidden="true" /></button> : <strong>{part.title}</strong>}
            <small>{t('Schon am Board, bleibt wie sie ist')}</small>
          </> : <>
            <Line label={t('Titel der Karte {0}', number)} value={part.title} limit={GOAL_LIMITS.partTitle} disabled={disabled || !!part.out} onChange={title => change(part.key, { title })} />
            {!part.out && part.questions?.map((question, place) => <QuestionChoice key={question.text} question={question} disabled={disabled}
              onAnswer={answer => change(part.key, { questions: part.questions!.map((item, index) => index === place ? { ...item, answer } : item) })} />)}
            {!part.out && <><small>{first.length ? t('Wartet auf {0}', list.format(first)) : t('Kann gleich beginnen')}</small>
              <details><summary>{t('Beschreibung und Punkte')}</summary>
                <label>{t('Beschreibung')}<textarea rows={4} value={part.description} maxLength={GOAL_LIMITS.partText} disabled={disabled} onChange={event => change(part.key, { description: event.target.value })} /></label>
                <label>{t('Fertig, wenn … (ein Punkt je Zeile)')}<textarea rows={3} value={part.points.join('\n')} disabled={disabled}
                  onChange={event => change(part.key, { points: event.target.value.split('\n').slice(0, GOAL_LIMITS.points).map(point => point.slice(0, GOAL_LIMITS.point)) })} /></label>
              </details></>}
          </>}</div>
        </li>;
      })}</ol></section>
    {signs.length > 0 && <section aria-labelledby={`${id}-signs`}><h4 id={`${id}-signs`}>{t('Daran merkst du es')}</h4>
      <ul className="goal-draft-signs">{signs.map((sign, index) => <li key={index}>
        {index < fixed ? <p>{sign}</p> : <div><Line label={t('Punkt {0}', index + 1)} value={sign} limit={GOAL_LIMITS.sign} disabled={disabled}
          onChange={text => onEdit({ ...proposal, signs: signs.map((item, place) => place === index ? text : item) })} />
          <button type="button" className="goal-draft-drop" disabled={disabled} title={t('Punkt {0} entfernen', index + 1)} aria-label={t('Punkt {0} entfernen', index + 1)} onClick={() => dropSign(index)}><X size={15} aria-hidden="true" /></button></div>}
        {open.has(index) && <small role="status">{t('Keine der gewählten Karten sorgt dafür.')}</small>}
      </li>)}</ul></section>}
    {queued && fresh > 0 && <label className="goal-draft-hold"><input type="checkbox" checked={hold} disabled={disabled} onChange={event => setHold(event.target.checked)} />
      <span>{t('Erst nach meinem Klick starten')}<small>{t('Die Automatik läuft und nimmt neue Karten sonst der Reihe nach.')}</small></span></label>}
    <p>{t(queued && !hold && fresh ? 'Ändere es hier oder sag dem Manager, was anders sein soll.' : 'Ändere es hier oder sag dem Manager, was anders sein soll. Es startet kein Agent.')}</p>
    <div className="project-chat-idea-actions">
      <button type="button" className="primary-button" disabled={disabled || !proposal.title.trim() || !chosen.length || chosen.some(part => !part.cardId && !part.title.trim())} onClick={() => onCreate(queued && hold)}>
        {fresh ? t('{0} {0|Karte|Karten} anlegen', fresh) : t('Ziel anlegen')}</button>
      <button type="button" className="text-button" disabled={disabled} onClick={onDiscard}>{t('Verwerfen')}</button>
    </div>
  </div>;
}

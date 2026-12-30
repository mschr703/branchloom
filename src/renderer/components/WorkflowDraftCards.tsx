import { ArrowUpRight } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { workflowLabels } from './workflow-language';

interface Props {
  ids: string[];
  names: ReadonlyMap<string, string>;
  waits: ProjectSnapshot['cardWaits'];
  language: LanguagePreference;
  onOpenCard?: (id: string) => void;
  current: boolean;
}

/** A draft has no run yet. Describe only its saved cards and their dependencies.
 * Git, permissions, a free slot and the profile are separate checks at start. */
export function WorkflowDraftCards({ ids, names, waits, language, onOpenCard, current }: Props) {
  const t = workflowLabels(language);
  function dependencies(id: string) {
    if (!waits) return null;
    const pending = (waits[id] ?? []).filter(wait => wait.state !== 'done');
    if (!pending.length) return t('draftNoWait');
    const before = pending.filter(wait => wait.state === 'open');
    const approval = pending.filter(wait => wait.state === 'confirm');
    return [before.length > 0 && t('stepWaitsFor', before.map(wait => names.get(wait.cardId) ?? t('unknown')).join(' · ')),
      approval.length > 0 && t('draftNeedsApproval', approval.map(wait => names.get(wait.cardId) ?? t('unknown')).join(' · '))]
      .filter(Boolean).join(' · ');
  }
  function list(slice: string[]) {
    return <ul>{slice.map(id => <li key={id}>
      {onOpenCard ? <button className="text-button wf-step-title" type="button" data-card-id={id} onClick={() => onOpenCard(id)}>
        <bdi>{names.get(id)}</bdi><ArrowUpRight size={14} aria-hidden />
      </button> : <span className="wf-step-title">{names.get(id)}</span>}
      {waits && <span className="wf-step-state">{dependencies(id)}</span>}
    </li>)}</ul>;
  }
  if (new Set(ids).size !== ids.length || ids.some(id => !names.has(id))) {
    return <p className="inline-note" role="status">{t('checkCards')}</p>;
  }
  const heading = t('draftCards');
  return <section className="wf-step-cards wf-draft-cards" aria-label={heading}>
    {current ? <>
      <strong>{heading}</strong>
      {list(ids.slice(0, 5))}
      {ids.length > 5 && <details><summary>{t('stepMoreCards', ids.length - 5)}</summary>{list(ids.slice(5))}</details>}
    </> : <details><summary>{heading}</summary>{list(ids)}</details>}
  </section>;
}

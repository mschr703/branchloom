import { useId } from 'react';
import { LABEL_NAME_LIMIT, labelKey } from '../../shared/project-labels';
import { sameNamedLabels, type TrelloImportLabel, type TrelloLabelNames } from '../../shared/trello-labels';
import type { TrelloImportPreview } from '../../shared/types';
import { boardCount } from '../board-language';
import { useUiLanguage } from '../ui-language';
import { LabelMark } from './LabelMark';
import { projectLabelText } from './project-label-language';
import './label-manager.css';

type Same = TrelloImportLabel & { cards: number; target: Pick<TrelloImportLabel, 'name' | 'color'> };

/** The labels of the selected cards that share their name, each with the label it would become one with. */
export function sameLabels(preview: TrelloImportPreview, selected: readonly string[]): Same[] {
  const chosen = new Set(selected), cards = new Map<string, number>();
  for (const card of preview.cards) if (chosen.has(card.sourceId)) for (const id of card.labelIds ?? []) cards.set(id, (cards.get(id) ?? 0) + 1);
  const used = (preview.labels ?? []).filter(label => cards.has(label.id));
  return sameNamedLabels(used).map(label => ({ ...label, cards: cards.get(label.id)!,
    target: label.match ?? used.find(other => labelKey(other.name) === labelKey(label.name))! }));
}

/** Without a name of its own, a label merges. */
export const trelloLabelNames = (labels: readonly Same[], own: TrelloLabelNames): TrelloLabelNames =>
  Object.fromEntries(labels.map(label => [label.id, own[label.id] ?? label.target.name]));

function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map(labelKey));
  for (let number = 1; ; number += 1) {
    const end = number === 1 ? ' (Trello)' : ` (Trello ${number})`;
    const free = name.slice(0, LABEL_NAME_LIMIT - end.length).trimEnd() + end;
    if (!used.has(labelKey(free))) return free;
  }
}

export function TrelloSameLabels({ labels, all, own, error, disabled, onChange }: {
  labels: readonly Same[]; all: readonly TrelloImportLabel[]; own: TrelloLabelNames; error: string; disabled: boolean; onChange: (own: TrelloLabelNames) => void;
}) {
  const language = useUiLanguage(), t = projectLabelText(language), title = useId();
  if (!labels.length) return null;
  const choose = (label: Same, apart: boolean) => {
    const { [label.id]: _, ...rest } = own;
    onChange(apart ? { ...rest, [label.id]: freeName(label.name, [...all.map(item => item.name), ...Object.values(rest)]) } : rest);
  };
  return <section className="trello-same-labels" aria-labelledby={title}>
    <h4 id={title}>{t('sameTitle')}</h4>
    <p className="field-help">{t('sameHint')}</p>
    <ul>{labels.map(label => <li key={label.id}>
      <div><LabelMark color={label.color} /><strong>{label.name}</strong><small>{boardCount(language, 'cards', label.cards)}</small></div>
      <div><LabelMark color={own[label.id] === undefined ? label.target.color : label.color} />
        <select aria-label={t('sameChoice', label.name)} value={own[label.id] === undefined ? 'merge' : 'apart'} disabled={disabled} onChange={event => choose(label, event.target.value === 'apart')}>
          <option value="merge">{t('merge', label.target.name)}</option><option value="apart">{t('apart')}</option>
        </select></div>
      {own[label.id] === undefined ? null : <input aria-label={t('ownName', label.name)} value={own[label.id]} maxLength={LABEL_NAME_LIMIT} disabled={disabled}
        onChange={event => onChange({ ...own, [label.id]: event.target.value })} />}
    </li>)}</ul>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </section>;
}

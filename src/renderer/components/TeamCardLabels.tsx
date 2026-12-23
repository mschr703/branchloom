import { useRef, useState } from 'react';
import { labelKey } from '../../shared/project-labels';
import type { TeamLabel, TeamLabelAction, TeamLabelReceipt } from '../../shared/team-labels';
import type { LanguagePreference } from '../language';
import { CardLabelField } from './CardLabelField';
import { labelProblem } from './project-label-language';

/** Assigns shared labels at once. Quick choices are sent one after another, each on top of the revision before. */
export function TeamCardLabels({ card, catalog, language, change, reload }: {
  card: { id: string; revision: number; labels?: string[] }; catalog: readonly TeamLabel[]; language: LanguagePreference;
  change: (action: TeamLabelAction) => Promise<TeamLabelReceipt>; reload: () => Promise<unknown>;
}) {
  const [shown, setShown] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const next = useRef<string[] | null>(null);
  const sending = useRef(false);
  const revision = useRef(card.revision);
  const created = useRef<TeamLabel[]>([]);
  revision.current = Math.max(revision.current, card.revision);
  const known = [...catalog, ...created.current.filter(label => !catalog.some(item => item.id === label.id))];

  async function assign(labels: string[]) {
    next.current = labels;
    setShown(labels);
    setError('');
    if (sending.current) return;
    sending.current = true;
    try {
      while (next.current) {
        const names: string[] = next.current;
        next.current = null;
        const labelIds = names.flatMap(name => [...catalog, ...created.current].find(label => labelKey(label.name) === labelKey(name))?.id ?? []);
        const receipt = await change({ action: 'assign', cardId: card.id, expectedRevision: revision.current, labelIds });
        revision.current = Math.max(revision.current, receipt.revision ?? 0);
      }
    } catch (reason) {
      next.current = null;
      created.current = [];
      setError(labelProblem(reason, language));
    }
    await reload().catch(() => undefined);
    sending.current = false;
    // A choice made while the board was loading has not been sent yet.
    if (next.current) await assign(next.current);
    else setShown(null);
  }
  return <div className="team-card-labels">
    <CardLabelField labels={shown ?? card.labels ?? []} catalog={known} language={language} onChange={labels => void assign(labels)}
      onCreate={async (name, color) => {
        const { label } = await change({ action: 'save', id: null, name, color, revision: null });
        if (label) created.current.push(label);
        return !!label;
      }} />
    {error && <p className="inline-error" role="alert">{error}</p>}
  </div>;
}

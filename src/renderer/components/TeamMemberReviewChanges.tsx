import { useMemo, useState, type Ref } from 'react';
import type { TeamMemberReviewDiff } from '../../main/team-member-review-diff';
import type { CardDiffView, ExpandCardDiff } from '../../shared/diff-review';
import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { reviewDiffText } from './review-diff-language';
import { DiffComparison } from './ReviewDiffPanel';
import { useTeamWorkText } from './team-work-phrases-language';

/** The changes of an imported result in the same view as those of an own card, for reading only. */
export function TeamMemberReviewChanges({ projectId, transferId, hint, onShown, ref }: {
  projectId: string;
  transferId: string;
  hint: string;
  onShown: (diff: TeamMemberReviewDiff | null) => void;
  ref?: Ref<{ showAll: () => void }>;
}) {
  const language = useUiLanguage(), t = reviewDiffText(language), work = useTeamWorkText();
  // Stays known after a failed read, so that the way back to the whole result remains.
  const [commits, setCommits] = useState(1);
  const source = useMemo(() => ({
    read: (view: CardDiffView) => window.studio.previewHostedTeamMemberReviewDiff({ projectId, transferId, view }),
    expand: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.expandHostedTeamMemberReviewDiff({ projectId, transferId, ...input }),
    pictures: (input: Omit<ExpandCardDiff, 'cardId'>) => window.studio.picturesOfHostedTeamMemberReview({ projectId, transferId, ...input }),
  }), [projectId, transferId]);
  return <DiffComparison ref={ref} title={work('Änderungen im isolierten Checkout')} hint={hint} source={source}
    scopes={commits > 1 ? [['base', t('result')], ['commit', t('commit')]] : [['base', t('result')]]}
    describe={({ scope, baseCommit, headCommit, head, commits: count }: TeamMemberReviewDiff) => scope === 'base'
      ? { summary: t('fromResult', count, baseCommit.slice(0, 8), headCommit.slice(0, 8)), warning: null, empty: work('Keine textuellen Änderungen zwischen Basis und Ergebnis.') }
      : { summary: t('fromCommit', headCommit.slice(0, 8), head.subject, new Date(head.at).toLocaleString(languageLocale(language))), warning: t('resultPart'), empty: t('emptyCommit') }}
    explain={reason => work('Diff-Vorschau nicht verfügbar: {0}', work.message(failureText(reason)))}
    onShown={diff => { if (diff) setCommits(diff.commits); onShown(diff); }} />;
}

import { useEffect, useState } from 'react';
import { Images } from 'lucide-react';
import type { ProofScope } from '../../shared/team-design-proofs';
import type { LanguagePreference } from '../language';
import { previewLabels } from './design-preview-language';

/** Leads to the captures of one card. A capture shared from this device exists twice and counts once. */
export function TeamCardProofLink({ workspaceId, projectId, expectedMemberId, cardId, revision, active, language, onOpen }: ProofScope & {
  cardId: string; revision: number; active: boolean; language: LanguagePreference; onOpen: () => void;
}) {
  // Unknown is not zero. If one source does not answer, the way stays open without a number.
  const [found, setFound] = useState<number | 'unknown'>();
  useEffect(() => {
    if (!active) return;
    let current = true;
    const scope = { workspaceId, projectId, expectedMemberId };
    const read = async () => {
      const [shared, local] = await Promise.all([window.studio.sharedProofs(scope), window.studio.teamDesignProofs(scope)]);
      return new Set([...shared.items.filter(item => item.cardId === cardId).map(item => item.runId),
        ...local.filter(item => item.cardId === cardId && item.image).map(item => item.sessionId)]).size;
    };
    void read().catch(() => 'unknown' as const).then(next => { if (current) setFound(next); });
    return () => { current = false; };
  }, [workspaceId, projectId, expectedMemberId, cardId, revision, active]);
  if (!found) return null;
  return <button className="text-button remote-card-proofs" type="button" onClick={onOpen}>
    <Images size={15} aria-hidden="true" /> {previewLabels(language)('cardProofs')}{found !== 'unknown' && ` (${found})`}</button>;
}

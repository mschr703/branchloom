import { useCallback } from 'react';
import { useWorkspaceText } from '../workspace-language';
import { sharedGeometry } from './TeamWhiteboardProjection';
import { useTeamWhiteboardRecipient, type TeamMemberScope } from './TeamWhiteboardRecipient';
import { useSuggestedPlaces, type PlacesBoard } from './WhiteboardPlaces';
import type { DrawAreas } from '../whiteboard-proposal-parts';

/** Draws the areas of a proposal like the ones on the shared Whiteboard. */
export function useSharedAreas(): DrawAreas {
  const tx = useWorkspaceText();
  return useCallback((sections, nodes) => sharedGeometry({ sections, nodes }, { label: tx('Spalte'), selectedId: '', locked: new Set(), disabled: true }), [tx]);
}

export function useTeamWhiteboardPlaces({ workspaceId, projectId, memberId, connected, ...board }: PlacesBoard & TeamMemberScope & { connected: boolean }) {
  const recipient = useTeamWhiteboardRecipient({ workspaceId, projectId, memberId }), { to } = recipient;
  const places = useSuggestedPlaces({ ...board, scope: [workspaceId, projectId, memberId].join('|'), refused: recipient.refused,
    request: connected && to ? (cardIds, wish) => window.studio.suggestTeamCardPlaces({ workspaceId, projectId, expectedMemberId: memberId, cardIds, wish, ...to }) : undefined,
    look: useCallback(({ title, shape, inColumn }, column) => ({ type: 'sharedBox', data: { label: title, description: '', shape, cardColumn: column },
      className: `team-wb-node shape-${shape} state-draft` + (inColumn ? ' team-wb-column-member has-width has-height' : ' has-width') }), []),
    drawAreas: useSharedAreas() });
  return { ...places, recipient };
}

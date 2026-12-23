import { useCallback, useEffect, useRef, useState } from 'react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { ArchiveScope } from '../../shared/team-card-archive';
import type { TeamCardChangeResult, TeamCardChanges } from '../../shared/team-card-change';
import { failureText } from '../failure-text';

export type ChangeBoard = Pick<CollaborativeTeamBoard, 'cards' | 'columns'>;
export interface TeamCardChangesView {
  scope: ArchiveScope;
  list?: TeamCardChanges; failure?: unknown;
  board?: ChangeBoard; boardFailure?: unknown;
  readBoard: () => Promise<void>;
  /** Keeps the board recent while a change is open. Otherwise the server refuses what someone checked against an old card. */ watchBoard: () => () => void;
  reload: () => Promise<void>;
  /** Agents that started, or did not, because of a decision made here. */ launches?: Record<string, TeamCardChangeResult['agentLaunch']>;
  /** Shows a decision before the next reading confirms it. */ keep: (result: TeamCardChangeResult) => void;
}

/** Without this right the wording may no longer be on the screen. */
const ended = (reason: unknown) => /Team access was revoked|Team action is not permitted|Team account changed/.test(failureText(reason));

/** The proposed changes of one team project, as this member may see them. */
export function useTeamCardChanges({ workspaceId, projectId, expectedMemberId }: ArchiveScope, active: boolean): TeamCardChangesView {
  const [state, setState] = useState<Pick<TeamCardChangesView, 'list' | 'failure' | 'board' | 'boardFailure' | 'launches'>>({});
  const reading = useRef(0), readingBoard = useRef(0), watching = useRef(0), arriving = useRef(false);

  const reload = useCallback(async () => {
    const own = ++reading.current;
    try {
      const list = await window.studio.teamCardChanges({ workspaceId, projectId, expectedMemberId });
      if (own === reading.current) setState(now => ({ ...now, list, failure: undefined }));
    } catch (failure) {
      if (own === reading.current) setState(now => ended(failure) ? { failure } : { ...now, failure });
    }
  }, [workspaceId, projectId, expectedMemberId]);
  const readBoard = useCallback(async () => {
    const own = ++readingBoard.current;
    try {
      const board = await window.studio.teamBoard({ workspaceId, projectId, expectedMemberId });
      if (own === readingBoard.current) setState(now => ({ ...now, board, boardFailure: undefined }));
    } catch (boardFailure) {
      if (own === readingBoard.current) setState(now => ({ ...now, boardFailure }));
    }
  }, [workspaceId, projectId, expectedMemberId]);
  const watchBoard = useCallback(() => {
    watching.current++;
    // Several changes can appear at once. One reading is enough for all of them.
    if (!arriving.current) {
      arriving.current = true;
      void readBoard().finally(() => { arriving.current = false; });
    }
    return () => { watching.current--; };
  }, [readBoard]);
  const keep = useCallback(({ item, agentLaunch }: TeamCardChangeResult) => {
    reading.current++;
    setState(now => now.list ? { ...now, launches: { ...now.launches, [item.id]: agentLaunch },
      list: { ...now.list, items: [item, ...now.list.items.filter(({ id }) => id !== item.id)] } } : now);
  }, []);

  useEffect(() => {
    if (!active) return;
    void reload();
    const timer = setInterval(() => {
      if (document.hidden) return;
      void reload();
      if (watching.current) void readBoard();
    }, 10_000);
    return () => { clearInterval(timer); reading.current++; readingBoard.current++; setState({}); };
  }, [active, reload, readBoard]);

  return { scope: { workspaceId, projectId, expectedMemberId }, ...state, readBoard, watchBoard, reload, keep };
}

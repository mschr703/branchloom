import { useMemo, type ReactNode } from 'react';
import { teamCardKey, type TeamBrowserOwner } from '../../shared/browser-space';
import { shownText } from '../marked-text-language';
import { useUiLanguage } from '../ui-language';
import type { MarkTarget } from './CardPageMark';
import { useCardPreview } from './CardPreviewPane';
import { pageMarkCopy } from './page-mark-language';
import { TEAM_MESSAGE_LIMIT } from '../../shared/team-message';
import './card-checks.css';
import './team-card-preview.css';

interface Scope { workspaceId: string; projectId: string; memberId: string | null; card: { id: string; title: string } | undefined }
interface Ways {
  /** Opens the conversation about the card with this text as an unsent draft. Missing without the right to write there. */
  talk?: ((text: string) => void) | undefined;
  /** The same page in the large web preview. */
  full?: (() => void) | undefined;
}

/** The page next to a shared card. It belongs to this member on this device, nobody else in the team sees it. */
export function useTeamCardPreview({ workspaceId, projectId, memberId, card }: Scope, { talk, full }: Ways): { tools: ReactNode; pane: ReactNode; mayLeave: () => boolean } {
  const language = useUiLanguage();
  const team = useMemo<TeamBrowserOwner | undefined>(() => memberId ? { kind: 'team', workspaceId, projectId, memberId } : undefined, [workspaceId, projectId, memberId]);
  const target = (): MarkTarget => talk ? { running: null, next: null, place: 'talk', limit: TEAM_MESSAGE_LIMIT, draft: talk }
    : { running: null, next: null, place: 'copy', draft: text => navigator.clipboard.writeText(text) };
  const shown = team && card, preview = useCardPreview({ id: shown ? teamCardKey(team, card.id) : '', projectId, title: shownText(language, card?.title ?? ''), ...(team && { team }) }, { target, onFull: full });
  return { tools: shown ? <div className="card-header-tools">{preview.button}</div> : null, pane: shown ? preview.pane : null,
    mayLeave: () => !preview.unsent || window.confirm(pageMarkCopy(language)('leave')) };
}

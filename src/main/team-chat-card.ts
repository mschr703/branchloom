import type Database from 'better-sqlite3';
import { readAgentAnswer, readAgentPost } from '../shared/agent-post';
import { readGoalAnswer } from '../shared/goal-post';
import { readManagerPost } from '../shared/manager-post';
import { readDecisionPost } from '../shared/team-decision';
import { validManagerId } from '../shared/team-manager-check-validation';
import { managerReadOnlyMessage } from '../shared/team-project-discussion';

export interface ChatCardSource { memberId: string; messageId: string }

export function checkedChatCardSource(value: unknown): ChatCardSource {
  const { memberId, messageId, ...rest } = (value && typeof value === 'object' && !Array.isArray(value)
    ? value : {}) as Partial<ChatCardSource>;
  if (!validManagerId(memberId) || !validManagerId(messageId) || Object.keys(rest).length)
    throw Error('Invalid team card creation.');
  return { memberId, messageId };
}

/** Only an original, public request by a decision maker. A later promotion cannot upgrade an earlier message. */
export function chatCardRequest(db: Database.Database, workspaceId: string, projectId: string, source: ChatCardSource): boolean {
  const body = db.prepare(`SELECT m.body FROM team_project_messages m
    JOIN team_members author ON author.id = m.author_id AND author.workspace_id = m.workspace_id
    WHERE m.workspace_id = ? AND m.project_id = ? AND m.id = ? AND m.author_id = ?
      AND m.topic_card_id IS NULL AND m.manager_question_id IS NULL AND m.protected_body IS NULL
      AND m.decides = 1 AND author.role IN ('owner', 'admin')`)
    .pluck().get(workspaceId, projectId, source.messageId, source.memberId) as string | undefined;
  return !!body && !managerReadOnlyMessage(body) && !readManagerPost(body) && !readAgentPost(body) &&
    !readAgentAnswer(body) && !readGoalAnswer(body) && !readDecisionPost(body);
}

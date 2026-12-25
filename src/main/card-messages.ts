import { createHash } from 'node:crypto';
import { compact } from './memory-passage';
import type { StudioStore } from './store';

/** About as much as the text of a card may have. The newest message alone always fits. */
const ROOM = 8_000;

/** The text of a card at one moment. Criteria and plans change without making it another task. */
export const cardTextHash = (title: string, description: string): string =>
  createHash('sha256').update(JSON.stringify([title, description])).digest('hex');

export interface SentMessages {
  head: string;
  list: string;
  count: number;
  /** Earlier messages that did not fit. */
  missing: number;
}

/**
 * What the person wrote to the agent on a card and really sent, at most this many. Not what waits, was taken back or perhaps never arrived,
 * not what already stands in the description, and nothing that an agent said. Null when there is nothing.
 */
export function sentMessages(store: StudioStore, cardId: string, most = Infinity): SentMessages | null {
  const { projectId, title, description } = store.card(cardId);
  // A run began anew when it got the card without the messages before it and not to go on with its work.
  const rows = (store.db.prepare(`SELECT t.body, coalesce(s.state = 'stopped', 0) AS stopped, coalesce(t.task_hash <> @text, 0) OR coalesce(t.created_at < (
      SELECT max(run.started_at) FROM sessions run JOIN session_start_packages start ON start.session_id = run.id
      WHERE run.card_id = @cardId AND NOT EXISTS (SELECT 1 FROM card_conversation_turns WHERE session_id = run.id)
        AND NOT EXISTS (SELECT 1 FROM json_each(start.parts_json) WHERE json_extract(value, '$.id') IN ('conversation', 'handoff', 'rework', 'review', 'stage'))), 0) AS older
    FROM card_conversation_turns t LEFT JOIN sessions s ON s.id = t.session_id
    WHERE t.card_id = @cardId AND t.project_id = @projectId AND t.delivery IN ('started', 'submitted') ORDER BY t.rowid DESC`)
    .all({ cardId, projectId, text: cardTextHash(title, description) }) as Array<{ body: string; stopped: 0 | 1; older: 0 | 1 }>)
    .filter(({ body }) => ![title, description].some(text => compact(text) === compact(body)));
  let room = ROOM;
  const over = rows.findIndex(({ body }, index) => index >= most || (room -= body.length) < 0);
  const shown = (over < 0 ? rows : rows.slice(0, over)).reverse(), missing = rows.length - shown.length;
  if (!shown.length) return null;
  return { count: shown.length, missing,
    head: `The user wrote these messages to the agent on this card later, oldest first. They belong to the task and count before it where they differ${
      shown.some(({ older }) => older) ? '. An older one was sent before the task text was last edited or the work began anew. There the task counts:' : ':'}`,
    list: [missing && `(${missing} earlier messages are not listed here.)`, ...shown.map(({ body, stopped, older }) => {
      const marks = [older && 'older', stopped && 'its run was stopped'].filter(Boolean).join(', ');
      return `- ${marks && `(${marks}) `}${body.trim().replace(/\n/g, '\n  ')}`;
    })].filter(Boolean).join('\n') };
}

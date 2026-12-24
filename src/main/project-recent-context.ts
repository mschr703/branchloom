import type { SessionState } from '../shared/types';
import { modelName, runEnd } from './project-agent-context';
import { columnLabel, localDay, modelText } from './project-board-context';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';

/** Cited for a statement about several events, or that nothing was recorded. */
export const HISTORY_SOURCE = 'history';
const DAYS_BACK = 30;
/** Changes made in one go count as one. */
const MAX_EVENTS = 60, MAX_EVENTS_UNASKED = 12;
const MAX_CARDS = 10;
/** One import can bring hundreds of cards. */
const MAX_ROWS = 2_000;

interface RecentEvent {
  at: string;
  what: 'created' | 'moved' | 'finished' | 'reopened' | 'rescheduled' | 'reworded' | 'archived' | 'run' | 'commit';
  /** Numbers of the board. */ cards?: string[];
  /** A card that the board does not list, or a commit. */ titles?: string[];
  /** Only when more cards belong to it than are named. */ count?: number;
  /** Columns, or planned days. */ from?: string; to?: string;
  agent?: string; result?: 'running' | 'finished' | 'failed' | 'stopped';
}
export interface RecentContext { completeFrom: string; /** Nobody asked what happened, so archived cards stay out as everywhere else. */ withoutArchived?: true; events: RecentEvent[] }

const subject = /(?<!\p{L})(?:heut\p{L}*|(?:vor)?gestern|passiert|getan|geschehen|gelaufen|geschafft|geändert|verändert|zuletzt|neulich|kürzlich|seit|letzte[mnrs]?|neue?s|neuigkeit\p{L}*|verlauf|woche\p{L}*|tage[ns]?|wann|today|yesterday|happened|recent\p{L}*|lately|since|last|news?|changed|history|weeks?|days?|when|aujourd['’]hui|hier|passée?|récemment|derni[eè]re?s?|depuis|nouveau\p{L}*|nouvelles?|changé|semaine|jours?|quand|сегодня|вчера|позавчера|случил\p{L}*|произош\p{L}*|недавно|последн\p{L}*|с тех пор|нового|измени\p{L}*|недел\p{L}*|дн(?:я|ей)|когда|commits?|коммит\p{L}*)(?!\p{L})|今天|昨天|前天|发生|最近|上周|本周|这周|变化|历史|什么时候|提交/iu;
export const mentionsHistory = (texts: readonly string[]) => texts.some(text => subject.test(text));

const minute = (at: Date) => `${localDay(at)} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;

/** Only what this device recorded, without a conclusion. `numbers` holds the cards that the board lists. */
export function recentContext(store: StudioStore, projectId: string, numbers: ReadonlyMap<string, string>, asked: boolean, now = new Date()): RecentContext {
  const start = new Date(now);
  start.setDate(start.getDate() - DAYS_BACK);
  start.setHours(0, 0, 0, 0);
  const rows = (store.db.prepare(`SELECT * FROM (
    SELECT 'created' AS what, id AS card, title, created_at AS at, NULL AS a, NULL AS b, NULL AS code FROM cards WHERE project_id=@project AND created_at>=@from
    UNION ALL SELECT 'archived', id, title, archived_at, NULL, NULL, NULL FROM cards WHERE project_id=@project AND archived_at>=@from
    UNION ALL SELECT 'moved', c.id, c.title, e.recorded_at, e.from_column_name, e.to_column_name, NULL FROM card_column_events e JOIN cards c ON c.id=e.card_id
      WHERE c.project_id=@project AND e.recorded_at>=@from AND e.from_column_id<>e.to_column_id
    UNION ALL SELECT CASE WHEN e.kind='planned-date' THEN 'rescheduled' WHEN e.after_value IS NULL THEN 'reopened' ELSE 'finished' END, c.id, c.title, e.recorded_at,
      CASE e.kind WHEN 'planned-date' THEN e.before_value END, CASE e.kind WHEN 'planned-date' THEN e.after_value END, NULL FROM card_schedule_events e JOIN cards c ON c.id=e.card_id
      WHERE c.project_id=@project AND e.recorded_at>=@from
    UNION ALL SELECT 'reworded', c.id, c.title, r.created_at, NULL, NULL, NULL FROM task_revisions r JOIN cards c ON c.id=r.card_id WHERE c.project_id=@project AND r.created_at>=@from
    UNION ALL SELECT 'run', c.id, c.title, COALESCE(s.ended_at, s.started_at), COALESCE(e.agent_name, a.name), s.state, s.exit_code FROM sessions s JOIN cards c ON c.id=s.card_id
      JOIN agents a ON a.id=s.agent_id LEFT JOIN session_run_evidence e ON e.session_id=s.id WHERE s.project_id=@project AND COALESCE(s.ended_at, s.started_at)>=@from
    ) ${asked ? '' : 'WHERE card IN (SELECT id FROM cards WHERE archived_at IS NULL) '}ORDER BY at DESC LIMIT ${MAX_ROWS + 1}`).all({ project: projectId, from: start.toISOString() }) as
    { what: RecentEvent['what']; card: string | null; title: string; at: string; a: string | null; b: string | null; code: number | null }[]);
  // The index reads up to 120 commits of the current branch, each in the time zone of its author.
  const commits = (store.db.prepare("SELECT title, updated_at AS at FROM project_memory_sources WHERE project_id=? AND kind='commit'").all(projectId) as { title: string; at: string }[])
    .map(({ title, at }) => ({ what: 'commit' as const, card: null, title, at: new Date(at).toISOString(), a: null, b: null, code: null })).filter(({ at }) => at >= start.toISOString());

  const events: RecentEvent[] = [], groups = new Map<string, RecentEvent & { all: number }>();
  const all = [...rows.slice(0, MAX_ROWS), ...commits].sort((x, y) => y.at.localeCompare(x.at));
  const limit = asked ? MAX_EVENTS : MAX_EVENTS_UNASKED;
  let complete = rows.length <= MAX_ROWS;
  for (const { what, card, title, at, a, b, code } of all) {
    const words = what === 'moved' ? { from: columnLabel(a!), to: columnLabel(b!) } : what === 'rescheduled' ? { ...(a && { from: a }), ...(b && { to: b }) }
      : what === 'run' ? { ...(modelName(a) && { agent: modelName(a)! }), result: b === 'running' ? 'running' as const : runEnd(b as SessionState, code) } : {};
    const event = { at: minute(new Date(at)), what, ...words }, key = JSON.stringify(event);
    let group = groups.get(key);
    if (!group) {
      if (events.length === limit) { complete = false; break; }
      groups.set(key, group = { ...event, all: 0 });
      events.push(group);
    }
    group.all++;
    const number = card && numbers.get(card), name = number ?? (what === 'commit' ? modelText(title) : sharedTeamTitle(title));
    if (!name || (group.cards?.length ?? 0) + (group.titles?.length ?? 0) >= MAX_CARDS) continue;
    if (number) (group.cards ??= []).push(number);
    else (group.titles ??= []).push(name);
  }
  return { completeFrom: complete ? localDay(start) : events.at(-1)!.at, ...(!asked && { withoutArchived: true as const }),
    events: [...groups.values()].map(({ all: count, at, what, cards, titles, ...more }) => ({ at, what, ...(cards && { cards }), ...(titles && { titles }), ...more, ...(count > MAX_CARDS && { count }) })) };
}

export function recentPrompt(recent: RecentContext): string[] {
  return ['Recent is what this device recorded about the cards, newest first and complete from completeFrom on. at is the local time. created, moved, finished, reopened, rescheduled (planned day), reworded (confirmed new text) and archived happened to the named cards, count says how many when not all are named. ' +
    'run is an agent run on a card, with the time when it ended or, while running, when it began. result finished only means that the program ended normally and says nothing about the quality. commit is a commit of the project. ' +
    `Nobody recorded who moved or changed a card, so name no person. Work outside of Branchloom and on other branches does not appear, and with withoutArchived neither does any archived card. Do not add these limits to an answer that is complete without them. Say “commit”, “branch” or “history” only when the person does. Cite the cards an event belongs to, or "${HISTORY_SOURCE}" for several events at once and for a statement that nothing was recorded in a time.`,
  'When the person asks what happened, tell what matters in a few sentences and begin with results, failures and what now waits for them. Do not read out the list, and say which time you looked at.',
  `Recent: ${JSON.stringify(recent)}`];
}

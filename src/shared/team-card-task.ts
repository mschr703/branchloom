import { AGENT_RULES } from './team-agent-context';
import { DESIGN_RULE_LIMIT } from './design-guide';
import { STYLE_BRIEF_LIMIT } from './project-style';
import { checkedEarlierRun, type TeamEarlierRun } from './team-earlier-run';
import { checkedFinishedCards, type TeamFinishedCard } from './team-finished-card';

/** At most the first entries of a longer list. */
export interface TeamTaskList { entries: string[]; total: number }

/** What a team card says about its task besides title and description. The team server sends it only to people
 * who may start agents in the project, before a start and with it. Never store it in a report or on the board. */
export interface TeamCardTask {
  area: string;
  labels: string[];
  nextStep: string;
  criteria: string[];
  /** The card this one was split from, with the titles of its other parts. */
  larger: { title: string; parts: string[] } | null;
  /** Why the task is not what an earlier run knew, oldest first. */
  reasons: string[];
  /** The approved design rules, ready to use. Older apps find the same words at the end of `cardBrief`. */
  design: string;
  /** The style of the project, ready to use. Missing without one, for a card that works without it, or if the team server is older. */
  style?: string;
  /** What the last run of the card left, null if there is none. Missing where runs pass their notes on in another way:
   * within a team agreement, or if the team server is older. Then nobody asks for them either. */
  previous?: TeamEarlierRun | null;
  /** Rules of the project that are switched on. */
  rules?: TeamTaskList;
  /** Opaque comparison for start previews. Absent for untouched cards and older servers. */
  completionVersion?: string;
  /** Only a direct card outside a protected workflow or agreement may offer this decision. */
  canStartApart?: true;
  /** Files and folders of the project, as paths. A folder ends with a slash. */
  references?: TeamTaskList;
  /** The finished cards this one builds on, newest first. Missing if the team server is older. */
  predecessors?: TeamFinishedCard[];
}

export const TASK_REASONS = 10;
export const TASK_RULES = AGENT_RULES;
export const TASK_REFERENCES = 20;

/** Read only known fields. A newer team server may say more. */
export function checkedCardTask(value: unknown): TeamCardTask {
  const text = (input: unknown, most: number, least = 0): string => {
    if (typeof input !== 'string' || input.length > most || input.trim().length < least || input.includes('\0')) throw Error('Team card task is invalid.');
    return input;
  };
  const list = (input: unknown, count: number, most: number): string[] => {
    if (!Array.isArray(input) || input.length > count) throw Error('Team card task is invalid.');
    return input.map((item) => text(item, most, 1));
  };
  const part = ({ entries, total }: Partial<TeamTaskList>, count: number, most: number): TeamTaskList => {
    const shown = list(entries, count, most);
    if (!Number.isSafeInteger(total) || total! < shown.length) throw Error('Team card task is invalid.');
    return { entries: shown, total: total! };
  };
  if (!value || typeof value !== 'object') throw Error('Team card task is invalid.');
  const { area, labels, nextStep, criteria, larger, reasons, design, style, previous, rules,
    completionVersion, canStartApart, references, predecessors } = value as Partial<TeamCardTask>;
  if (completionVersion !== undefined && (typeof completionVersion !== 'string' || !/^[0-9a-f]{64}$/.test(completionVersion)))
    throw Error('Team card task is invalid.');
  if (canStartApart !== undefined && canStartApart !== true) throw Error('Team card task is invalid.');
  if (larger === undefined) throw Error('Team card task is invalid.');
  return { area: text(area, 80), labels: list(labels, 12, 32), nextStep: text(nextStep, 240), criteria: list(criteria, 30, 500),
    larger: larger && { title: text(larger.title, 200, 1), parts: list(larger.parts, 30, 200) },
    reasons: list(reasons, TASK_REASONS, 1_000), design: text(design, DESIGN_RULE_LIMIT + 1_000),
    ...(style !== undefined && { style: text(style, STYLE_BRIEF_LIMIT, 1) }),
    ...(previous !== undefined && { previous: previous && checkedEarlierRun(previous) }),
    ...(rules !== undefined && { rules: part(rules ?? {}, TASK_RULES, 2_000) }),
    ...(completionVersion !== undefined && { completionVersion }),
    ...(canStartApart && { canStartApart }),
    ...(references !== undefined && { references: part(references ?? {}, TASK_REFERENCES, 1_000) }),
    ...(predecessors !== undefined && { predecessors: checkedFinishedCards(predecessors) }) };
}

/** What a reservation fixes. An earlier card may still get a newer result until the run starts. */
export const fixedTask = ({ predecessors: _predecessors, ...task }: TeamCardTask) => task;

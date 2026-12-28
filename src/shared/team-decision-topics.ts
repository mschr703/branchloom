import { validDeadline, validDelegation, validDetailCommand, type Deadline, type Delegation, type DetailCommand } from './topic-delegation';
import { validStamp, type ConflictRequest } from './team-conflict';
import { validManagerId as uuid } from './team-manager-check-validation';
import { MAX_DISCUSSION_DECISIONS, type TeamProjectMessage } from './team-project-discussion';
import { readDecisionPost } from './team-decision';

/** An empty topic is the project default. An explicit assignment always takes precedence,
 * including when the people it names no longer have permission. */
export interface DecisionRule { id: string; topic: string; members: string[]; delegation?: Delegation }
export interface DecisionQuestion {
  id: string; topic: string; rule: string; question: string; options: [string, string];
  /** A question may be reopened while the previous decision still holds. */
  decision: string | null; replaces: string | null;
  /** Present only for questions tied to the same agreement and both assignments. */
  deadline?: Deadline;
  pair?: 'review' | 'decided' | { impacts: [string, string]; preferred: 0 | 1 | null };
}
export interface DecisionTopics { canDelegate?: true; rules: DecisionRule[]; questions: DecisionQuestion[]; bound: string[] }
export type DecisionTopicChange =
  | DetailCommand
  | { kind: 'assign'; delegation?: Delegation; topic: string; previous: string | null; members: { id: string; roleRevision: number }[] }
  | { kind: 'ask'; conflict?: ConflictRequest; topic: string; rule: string; question: string; options: [string, string];
      previous: { id: string; decision: string | null } | null }
  | { kind: 'answer'; id: string; option: 0 | 1 };

export const TOPIC_LIMIT = 40, QUESTION_LIMIT = 90, CHOICE_LIMIT = 60;
export const MAX_RULES = 32, MAX_OPEN_QUESTIONS = 64;
export const topicKey = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
export const topicDecisionText = (item: DecisionQuestion, option: 0 | 1) =>
  item.topic + ' · ' + item.question + ' — ' + item.options[option];
export const ruleForTopic = (rules: DecisionRule[], topic: string) =>
  rules.find(rule => topicKey(rule.topic) === topicKey(topic)) ?? rules.find(rule => !rule.topic);

function exact(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
const optionalId = (id: unknown) => id === null || uuid(id);
const line = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit &&
  !!value && value === value.trim().replace(/\s+/gu, ' ') && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);
const subject = (topic: unknown) => topic === '' || line(topic, TOPIC_LIMIT);
const question = (item: Record<string, unknown>) => line(item.topic, TOPIC_LIMIT) && uuid(item.rule) && line(item.question, QUESTION_LIMIT)
  && Array.isArray(item.options) && item.options.length === 2 && item.options.every(value => line(value, CHOICE_LIMIT))
  && topicKey(item.options[0]) !== topicKey(item.options[1]);
const ids = (items: unknown, max: number) => Array.isArray(items) && items.length <= max && items.every(uuid) && new Set(items).size === items.length;

export function validTopicChange(input: unknown): input is DecisionTopicChange {
  if (exact(input, 'kind', 'id', 'option') && input.kind === 'answer') return uuid(input.id) && (input.option === 0 || input.option === 1);
  if (validDetailCommand(input)) return true;
  if ((exact(input, 'kind', 'topic', 'previous', 'members') ||
    exact(input, 'kind', 'topic', 'previous', 'members', 'delegation') && validDelegation(input.delegation) && !!input.topic) && input.kind === 'assign')
    return subject(input.topic) && optionalId(input.previous) && Array.isArray(input.members) && input.members.length > 0 && input.members.length <= 2 &&
      input.members.every(m => exact(m, 'id', 'roleRevision') && uuid(m.id) && typeof m.roleRevision === 'number' && Number.isSafeInteger(m.roleRevision) && m.roleRevision >= 0)
      && new Set(input.members.map(m => m.id)).size === input.members.length;
  const fields = ['kind', 'topic', 'rule', 'question', 'options', 'previous'];
  if (!exact(input, ...fields) && !exact(input, ...fields, 'conflict')) return false;
  if (Object.hasOwn(input, 'conflict') && (!exact(input.conflict, 'groupId', 'stamp', 'otherTopic', 'otherRule')
    || !uuid(input.conflict.groupId) || !validStamp(input.conflict.stamp) || !line(input.conflict.otherTopic, TOPIC_LIMIT) || !uuid(input.conflict.otherRule))) return false;
  return input.kind === 'ask' && question(input) &&
    (input.previous === null || exact(input.previous, 'id', 'decision') && uuid(input.previous.id) && optionalId(input.previous.decision));
}

function questionShape(input: unknown): input is Record<string, unknown> {
  const keys = ['id', 'topic', 'rule', 'question', 'options', 'decision', 'replaces'];
  if (exact(input, ...keys)) return true;
  if (exact(input, ...keys, 'deadline')) return validDeadline(input.deadline) && Array.isArray(input.options)
    && input.options[0] === 'Im Entwurf beibehalten' && input.options[1] === 'Anschluss erneut prüfen' &&
    (input.decision !== null) === ['managed', 'answered'].includes(input.deadline.state);
  if (!exact(input, ...keys, 'pair')) return false;
  const pair = input.pair;
  if (input.decision !== null) return pair === 'decided';
  return pair === 'review' || (exact(pair, 'impacts', 'preferred') && Array.isArray(pair.impacts) &&
    pair.impacts.length === 2 && pair.impacts.every(value => line(value, 160)) &&
    (pair.preferred === null || pair.preferred === 0 || pair.preferred === 1));
}

function topicShape(input: unknown): input is DecisionTopics {
  return (exact(input, 'rules', 'questions', 'bound') ||
      exact(input, 'rules', 'questions', 'bound', 'canDelegate') && input.canDelegate === true) && Array.isArray(input.rules) && input.rules.length <= MAX_RULES &&
    input.rules.every(rule => (exact(rule, 'id', 'topic', 'members') ||
      exact(rule, 'id', 'topic', 'members', 'delegation') && validDelegation(rule.delegation) && !!rule.topic) && uuid(rule.id) && subject(rule.topic) && ids(rule.members, 2)) &&
    new Set(input.rules.map(rule => topicKey(rule.topic))).size === input.rules.length &&
    Array.isArray(input.questions) && input.questions.length <= MAX_OPEN_QUESTIONS + MAX_DISCUSSION_DECISIONS && input.questions.every(item =>
      questionShape(item) && uuid(item.id) && question(item) &&
      optionalId(item.decision) && optionalId(item.replaces)) && ids(input.bound, MAX_DISCUSSION_DECISIONS);
}

export function validDecisionTopics(input: unknown, decisions?: readonly TeamProjectMessage[]): input is DecisionTopics {
  if (!topicShape(input)) return false;
  const { rules, questions, bound } = input;
  const distinct = (values: string[]) => new Set(values.map(id => id.toLowerCase())).size === values.length;
  const answered = questions.flatMap(item => item.decision ? [item.decision] : []);
  if (!distinct(rules.map(rule => rule.id)) || !distinct(questions.map(item => item.id)) ||
      !distinct(questions.map(item => topicKey(item.question))) || !distinct(answered) ||
      questions.length - answered.length > MAX_OPEN_QUESTIONS || answered.some(id => !bound.includes(id))) return false;
  if (!decisions) return true;
  const posts = new Map(decisions.map(row => [row.id, row.decides !== false && readDecisionPost(row.body)]));
  if (posts.size !== decisions.length || bound.some(id => { const post = posts.get(id); return !post || post.kind !== 'decided'; })) return false;
  // A rule or an earlier decision may be outside the current page. A current answer may not.
  return questions.every(item => {
    if (!item.decision) return true;
    const post = posts.get(item.decision);
    return !!post && post.kind === 'decided' && (post.what === topicDecisionText(item, 0) || post.what === topicDecisionText(item, 1)) &&
      (item.replaces ? item.replaces !== item.decision && post.replaces.length === 1 && post.replaces[0]!.id === item.replaces.slice(0, 8) : !post.replaces.length);
  });
}

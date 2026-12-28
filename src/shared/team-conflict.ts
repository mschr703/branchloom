import { validManagerId } from './team-manager-check-validation';
import type { DecisionRule } from './team-decision-topics';

/** A counterproposal, never a command. No agent can set a topic, authorization, result or winner. */
export interface TeamConflict {
  stamp: string;
  state: 'compare' | 'open' | 'review' | 'decided' | 'revise';
  questionId: string | null;
  first: string;
  second: string;
  cards: [string, string];
  topics: [string, string];
  /** A comparison of the submitted measurements, never proof of a practical run. */
  measurements: 'missing' | 'match' | 'differ';
}

export interface ConflictRequest { groupId: string; stamp: string; otherTopic: string; otherRule: string }

export function position(text: string) {
  const [header, constraint, proposal, impact, ...more] = text.split(/\r?\n/);
  const marker = /^(CHOICE|COUNTER) (keep|change|unsure)$/.exec(header ?? '');
  if (!marker || more.length || !constraint || !proposal || !impact || proposal.length > 60 || constraint.length > 160 || impact.length > 160
    || [constraint, proposal, impact].some(line => line !== line.trim().replace(/\s+/gu, ' '))) return null;
  return { first: marker[1] === 'CHOICE', scope: marker[2], constraint, proposal, impact };
}

/** Prefer retaining a measured connection only. A shared test concerns the current
 * work, not the two proposed changes, and a failure rules out this preference. */
export function recommendation(item: TeamConflict, tested?: 'passed' | 'failed'): 0 | 1 | null {
  if ((item.state !== 'compare' && item.state !== 'open') || item.measurements !== 'match' || tested === 'failed') return null;
  const a = position(item.first), b = position(item.second);
  if (!a?.first || !b || b.first) return null;
  if (a.scope === 'keep' && b.scope === 'change') return 0;
  if (b.scope === 'keep' && a.scope === 'change') return 1;
  return null;
}

export const sharedResponsibility = (a?: DecisionRule, b?: DecisionRule) => Boolean(a?.members.length && b?.members.length &&
  a.members.length === b.members.length && a.members.every(id => b.members.includes(id)));

export const validStamp = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function validConflict(value: unknown, cards: string[]): value is TeamConflict {
  const item = value as TeamConflict;
  return !!item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length === 8 &&
    ['missing', 'match', 'differ'].includes(item.measurements) &&
    validStamp(item.stamp) && ['compare','open','review','decided','revise'].includes(item.state) &&
    (item.state === 'compare' ? item.questionId === null : validManagerId(item.questionId)) &&
    Array.isArray(item.cards) && cards.length === 2 && item.cards.length === 2 && item.cards[0] !== item.cards[1] &&
    item.cards.every(id => cards.includes(id)) && Array.isArray(item.topics) && item.topics.length === 2 &&
    item.topics.every(topic => typeof topic === 'string' && topic.length <= 40) &&
    typeof item.first === 'string' && typeof item.second === 'string' && position(item.first)?.first === true && position(item.second)?.first === false;
}

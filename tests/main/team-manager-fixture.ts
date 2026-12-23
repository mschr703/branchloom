import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { listTeamManagerReplies, requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import type { TeamCardChange } from '../../src/shared/team-card-change';
import { teamCardFixture } from './team-card-fixture';

export type Actor = Awaited<ReturnType<typeof teamCardFixture>>['admin'];
export type Reply = Record<string, unknown>;
export const machine = 'Der Automat steht am Bahnhof.\nPreis offen.';

/** Runs the real request path. Only the external CLI process is replaced. */
export async function teamManagerFixture() {
  const f = await teamCardFixture();
  f.store.updateCard({ id: f.card.id, title: 'Cola-Maschine', description: machine });
  const agent = f.store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  const { credential } = f.owner, host = { member: f.owner.owner, credential };
  saveTeamManagerSettings(f.store, { credential, agentId: agent.id, model: null, effort: null, initiative: 'attentive',
    memberQuestionsEnabled: true, expectedRevision: 0 });
  const prompts: string[] = [], schemas: { properties: Record<string, unknown>; required: string[] }[] = [];
  /** Each answer in turn. A function sees the prompt before it answers. */
  const ask = async (question: string, answers: (Reply | ((prompt: string) => Reply))[], { actor = host, describes = true } = {}) => {
    const { id } = postTeamProjectMessage(f.store, { credential: actor.credential, projectId: f.projectId, mutationId: randomUUID(), body: question, topicCardId: null }).message;
    const { reply } = await requestTeamManagerReply(f.store, { credential: actor.credential, projectId: f.projectId, sourceMessageId: id, question,
      mutationId: randomUUID(), includeDescriptions: describes }, async call => {
      prompts.push(call.stdin!);
      schemas.push(JSON.parse(readFileSync(call.args[call.args.indexOf('--output-schema') + 1]!, 'utf8')));
      const next = answers.shift()!;
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Ich würde die Karte so ändern.', basis: 'project', organizeGoal: '', citedMessageIds: [id],
        ...(describes ? { citedCards: [] } : { citedCardIds: [] }), ...typeof next === 'function' ? next(call.stdin!) : next }));
    });
    return reply;
  };
  const list = (actor: Actor) => listTeamManagerReplies(f.store, { credential: actor.credential, projectId: f.projectId, topicCardId: null });
  const scope = (actor: Actor) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId, expectedMemberId: actor.member.id });
  const revision = (id = f.card.id) => f.store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(id) as number;
  const submit = (actor: Actor, replyId: string | null, change: TeamCardChange) => f.client(actor).cardChange({ ...scope(actor), action: 'submit', replyId, change,
    reason: 'Aus dem Teamchat', expectedRevision: revision(change.cardId), mutationId: randomUUID() });
  return { ...f, get store() { return f.store; }, agent, host, ask, list, scope, revision, submit, prompts, schemas };
}

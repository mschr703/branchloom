import { createHash, randomUUID } from 'node:crypto';
import type { StudioStore } from './store';
import { readTeamDeputy } from './team-manager-deputy';
import { mayOpenDescriptions } from './team-manager-descriptions';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { MAX_MESSAGES_PER_PROJECT, messageText, projectMessage, validBody, type MessageRow } from './team-project-discussion';
import { isManagerQuestion, managerQuestionPageSize, markedForOwner, questionChanged, questionDenied,
  type ManagerQuestion, type ManagerQuestionPage, type ManagerQuestionPost, type ManagerQuestionScope,
  type TeamProjectMessage, type TeamProjectMessageResult } from '../shared/team-project-discussion';

const uuid = (value: unknown) => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const invalid = () => { throw Error('Invalid request body'); };
type Reader = { credential: string; projectId: string; now: number };
type Select = { before?: string; source?: string };
type Answer = Omit<ManagerQuestionPost, 'workspaceId' | 'projectId' | 'expectedMemberId'>;

export function checkQuestionSelect(value: Select) {
  if ((value.before !== undefined && !uuid(value.before)) || (value.source !== undefined && !uuid(value.source)) ||
    (value.before && value.source)) invalid();
}
export function checkQuestionGrant(value: Pick<ManagerQuestionScope, 'assignmentId' | 'assignmentRevision'>) {
  if (value.assignmentId === undefined && value.assignmentRevision === undefined) return;
  if (!uuid(value.assignmentId) || !Number.isSafeInteger(value.assignmentRevision) || !value.assignmentRevision ||
    value.assignmentRevision < 1) invalid();
}
export function checkQuestionPost(value: unknown): asserts value is Answer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const post = value as Answer;
  checkQuestionGrant(post);
  if (!uuid(post.sourceMessageId) || !uuid(post.mutationId) || (post.topicCardId !== null && !uuid(post.topicCardId)) ||
    typeof post.sourceDigest !== 'string' || !/^[0-9a-f]{64}$/.test(post.sourceDigest) ||
    Object.keys(post).length !== (post.assignmentId ? 7 : 5) ||
    markedForOwner(validBody('protectedBody' in post ? post.protectedBody : post.body))) invalid();
}

export function managerSourceDigest(workspaceId: string, message: TeamProjectMessage, title: string | null) {
  return createHash('sha256').update(JSON.stringify([workspaceId, message.projectId, message.topicCardId, title,
    message.id, message.authorId, message.authorName, message.createdAt, message.mutationId, message.body])).digest('hex');
}

function reader(store: StudioStore, input: Reader) {
  if (!uuid(input.projectId)) invalid();
  const actor = requireTeamProjectCapability(store.db, input.credential, input.projectId, 'edit_draft');
  const scope: ManagerQuestionScope = { workspaceId: actor.workspaceId, expectedMemberId: actor.id, projectId: input.projectId };
  if (actor.role !== 'owner') {
    if (actor.role !== 'admin') throw Error(questionDenied);
    const grant = readTeamDeputy(store.db, input.credential, input.projectId, input.now);
    if (!grant.assignment?.active || grant.assignment.deputyId !== actor.id) throw Error(questionDenied);
    scope.assignmentId = grant.assignment.id;
    scope.assignmentRevision = grant.revision;
  }
  return { actor, scope };
}

function full(store: StudioStore, projectId: string) {
  return Number(store.db.prepare('SELECT COUNT(*) FROM team_project_messages WHERE project_id=?').pluck().get(projectId)) >= MAX_MESSAGES_PER_PROJECT;
}

// Public messages are the source of truth. No private manager answers or activity logs are indexed.
function readQuestions(store: StudioStore, scope: ManagerQuestionScope, query: Select): ManagerQuestionPage {
  const { projectId, workspaceId, expectedMemberId } = scope;
  checkQuestionSelect(query);
  const limit = managerQuestionPageSize;
  const items: ManagerQuestion[] = [];
  const authorized = new Map<string, boolean>();
  const allowed = mayOpenDescriptions(store.db, expectedMemberId, projectId);
  const sql = `SELECT m.*, c.title AS topic_title, a.id AS manager_answer_id
    FROM team_project_messages m
    LEFT JOIN cards c ON c.id=m.topic_card_id AND c.project_id=m.project_id AND c.archived_at IS NULL
    LEFT JOIN team_project_messages a ON a.manager_question_id=m.id AND a.workspace_id=m.workspace_id
      AND a.project_id=m.project_id AND a.topic_card_id IS m.topic_card_id
    WHERE m.workspace_id=@workspaceId AND m.project_id=@projectId AND m.author_id<>@expectedMemberId
      AND m.manager_question_id IS NULL AND substr(m.body,1,8)='@Manager'
      AND (m.topic_card_id IS NULL OR c.id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM team_project_topic_mutes t WHERE t.project_id=m.project_id AND t.member_id=@expectedMemberId
        AND t.topic_key=COALESCE('card:' || m.topic_card_id, 'general'))
      AND CASE WHEN @source IS NULL THEN a.id IS NULL ELSE m.id=@source END
      AND (@before IS NULL OR m.rowid < (SELECT rowid FROM team_project_messages
        WHERE id=@before AND project_id=@projectId AND workspace_id=@workspaceId))
    ORDER BY m.rowid DESC`;
  const rows = store.db.prepare(sql).iterate({ workspaceId, projectId, expectedMemberId,
    source: query.source ?? null, before: query.before ?? null }) as Iterable<MessageRow & { topic_title: string | null }>;
  for (const row of rows) {
    if (!isManagerQuestion(row.body)) continue;
    if (!authorized.has(row.author_id))
      authorized.set(row.author_id, teamMemberHasProjectCapability(store.db, row.author_id, projectId, 'read'));
    if (!authorized.get(row.author_id)) continue;
    const source = projectMessage(row, allowed);
    const answer = row.manager_answer_id ?
      projectMessage(store.db.prepare('SELECT * FROM team_project_messages WHERE id=?').get(row.manager_answer_id) as MessageRow, allowed) : null;
    items.push({ source, topicTitle: row.topic_title, answer, authorMayRead: mayOpenDescriptions(store.db, row.author_id, projectId),
      sourceDigest: managerSourceDigest(workspaceId, source, row.topic_title) });
    if (items.length > limit) break;
  }
  return { ...scope, full: full(store, projectId), hasMore: items.length > limit, items: items.slice(0, limit) };
}

export function listManagerQuestions(store: StudioStore, input: Reader, query: Select): ManagerQuestionPage {
  return store.db.transaction(() => readQuestions(store, reader(store, input).scope, query))();
}

/** One source, one deliberate human answer. The normal message route never consumes this mutation. */
export function answerManagerQuestion(store: StudioStore, input: Reader, value: unknown): TeamProjectMessageResult {
  checkQuestionPost(value);
  return store.db.transaction(() => {
    const { actor, scope } = reader(store, input);
    if (scope.assignmentId !== value.assignmentId || scope.assignmentRevision !== value.assignmentRevision)
      throw Error(questionDenied);
    const page = readQuestions(store, scope, { source: value.sourceMessageId });
    const item = page.items[0];
    if (!item || item.sourceDigest !== value.sourceDigest || item.source.topicCardId !== value.topicCardId)
      throw Error(questionChanged);
    const { body, protectedBody } = messageText(store, { ...input, body: value.body, protectedBody: value.protectedBody });
    const previous = store.db.prepare('SELECT * FROM team_project_messages WHERE workspace_id=? AND mutation_id=?')
      .get(scope.workspaceId, value.mutationId) as MessageRow | undefined;
    if (previous) {
      if (!item.answer || previous.id !== item.answer.id || previous.author_id !== actor.id || previous.body !== body ||
        previous.protected_body !== protectedBody)
        throw Error(questionChanged);
      return { message: item.answer, repeated: true };
    }
    if (item.answer) throw Error(questionChanged);
    if (page.full) throw Error('Team project discussion is full.');
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    store.db.prepare(`INSERT INTO team_project_messages
      (id,workspace_id,project_id,mutation_id,author_id,author_name,body,protected_body,topic_card_id,created_at,manager_question_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, scope.workspaceId, scope.projectId, value.mutationId, actor.id,
      actor.displayName, body, protectedBody, value.topicCardId, createdAt, item.source.id);
    return { message: { id, projectId: scope.projectId, mutationId: value.mutationId, authorId: actor.id,
      authorName: actor.displayName, createdAt, body, topicCardId: value.topicCardId, managerQuestionId: item.source.id,
      ...(protectedBody !== null && { usesDescriptions: true as const, protectedBody }) },
      repeated: false };
  }).immediate();
}

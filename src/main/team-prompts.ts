import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { checkedTeamPromptLibrary, checkedTeamPromptRequest, teamPromptConflict, teamPromptFull, teamPromptLimit,
  teamPromptPendingLimit, type TeamPromptBody, type TeamPromptEntry, type TeamPromptLibrary,
  type TeamPromptRequest } from '../shared/team-prompts';
import { assertShareablePrompt } from './team-prompts-safety';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

type Command = Exclude<TeamPromptRequest['operation'], { action: 'read' }>;
type StoredPrompt = Omit<TeamPromptEntry, 'prompt'> & TeamPromptBody;
const denied = 'Team action is not permitted.';

export function installTeamPrompts(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_prompts (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    name TEXT NOT NULL, icon TEXT NOT NULL, message TEXT NOT NULL,
    state TEXT NOT NULL, revision INTEGER NOT NULL,
    CHECK ((state = 'pending' AND revision = 1) OR (state = 'published' AND revision = 2))
  );
  CREATE INDEX IF NOT EXISTS team_prompts_project ON team_prompts(project_id, state);
  CREATE TABLE IF NOT EXISTS team_prompt_commands (
    workspace_id TEXT NOT NULL REFERENCES team_workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    mutation_id TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY (workspace_id, mutation_id)
  );`);
}

function authorize(db: Database.Database, credential: string, input: TeamPromptRequest): boolean {
  const { projectId, workspaceId, expectedMemberId, operation } = input;
  let actor;
  try { actor = requireTeamProjectCapability(db, credential, projectId, 'read'); }
  catch { throw Error(denied); }
  if (actor.workspaceId !== workspaceId || actor.id !== expectedMemberId) throw Error(denied);
  const canPublish = (actor.role === 'owner' || actor.role === 'admin') &&
    teamMemberHasProjectCapability(db, actor.id, projectId, 'manage_task') &&
    teamMemberHasProjectCapability(db, actor.id, projectId, 'accept_plan');
  if (!canPublish && operation.action !== 'read' && operation.action !== 'propose' && operation.action !== 'withdraw')
    throw Error(denied);
  return canPublish;
}

// A pending copy from someone else must never be detectable by proposing the same text.
function checkSpace(db: Database.Database, input: TeamPromptRequest, prompt: TeamPromptBody, state: TeamPromptEntry['state']) {
  const { projectId, workspaceId, expectedMemberId } = input;
  const proposer = state === 'pending' ? expectedMemberId : null;
  const counts = db.prepare(`SELECT count(*) FILTER (WHERE state = ?) AS total,
      count(*) FILTER (WHERE state = 'pending' AND author_id = ?) AS mine,
      count(*) FILTER (WHERE (state = 'published' OR author_id = ?) AND name = ? AND icon = ? AND message = ?) AS duplicates
    FROM team_prompts WHERE project_id = ? AND workspace_id = ?`)
    .get(state, proposer, proposer, prompt.name, prompt.icon, prompt.message, projectId, workspaceId) as
      { total: number; mine: number; duplicates: number };
  if (counts.duplicates) throw Error(teamPromptConflict);
  if (counts.total >= teamPromptLimit || counts.mine >= teamPromptPendingLimit) throw Error(teamPromptFull);
}

function mutate(db: Database.Database, input: TeamPromptRequest, op: Command) {
  const { workspaceId, projectId, expectedMemberId: memberId } = input;
  if (op.action === 'propose') {
    assertShareablePrompt(op.prompt);
    checkSpace(db, input, op.prompt, 'pending');
    db.prepare(`INSERT INTO team_prompts (id, workspace_id, project_id, author_id, name, icon, message, state, revision)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 1)`)
      .run(randomUUID(), workspaceId, projectId, memberId, op.prompt.name, op.prompt.icon, op.prompt.message);
    return;
  }
  const current = db.prepare(`SELECT author_id AS authorId, name, icon, message FROM team_prompts
    WHERE workspace_id = ? AND project_id = ? AND id = ? AND revision = ? AND state = ?
      AND (? OR author_id = ?)`).get(workspaceId, projectId, op.id, op.revision,
        op.action === 'remove' ? 'published' : 'pending', Number(op.action !== 'withdraw'), memberId) as
          (TeamPromptBody & { authorId: string }) | undefined;
  if (!current) throw Error(teamPromptConflict);
  if (op.action === 'publish') {
    if (!teamMemberHasProjectCapability(db, current.authorId, projectId, 'read')) throw Error(teamPromptConflict);
    checkSpace(db, input, current, 'published');
    db.prepare("UPDATE team_prompts SET state = 'published', revision = revision + 1 WHERE id = ?").run(op.id);
  } else {
    db.prepare('DELETE FROM team_prompts WHERE id = ?').run(op.id);
  }
}

/** Only the digest survives removal. Rebuild the caller's current view even for an exact retry. */
export function teamPrompts(db: Database.Database, credential: string, value: TeamPromptRequest): TeamPromptLibrary {
  const input = checkedTeamPromptRequest(value);
  const { workspaceId, projectId, expectedMemberId: memberId, operation: op } = input;
  const work = db.transaction((): TeamPromptLibrary => {
    const canPublish = authorize(db, credential, input);
    let receipt: TeamPromptLibrary['receipt'] = null;
    if (op.action !== 'read') {
      const target = op.action === 'propose' ? [op.prompt.name, op.prompt.icon, op.prompt.message] : [op.id, op.revision];
      const digest = createHash('sha256').update(JSON.stringify(
        [workspaceId, projectId, memberId, op.mutationId, op.action, ...target])).digest('hex');
      const previous = db.prepare('SELECT digest FROM team_prompt_commands WHERE workspace_id = ? AND mutation_id = ?')
        .pluck().get(workspaceId, op.mutationId);
      receipt = { mutationId: op.mutationId, repeated: previous !== undefined };
      if (previous !== undefined) {
        if (previous !== digest) throw Error(teamPromptConflict);
      } else {
        mutate(db, input, op);
        db.prepare('INSERT INTO team_prompt_commands (workspace_id, project_id, mutation_id, digest) VALUES (?, ?, ?, ?)')
          .run(workspaceId, projectId, op.mutationId, digest);
      }
    }
    const rows = db.prepare(`SELECT id, revision, author_id AS authorId, state, name, icon, message FROM team_prompts
      WHERE workspace_id = ? AND project_id = ? AND (state = 'published' OR author_id = ? OR ?)
      ORDER BY rowid DESC`).all(workspaceId, projectId, memberId, Number(canPublish)) as StoredPrompt[];
    const entries = rows.map(({ name, icon, message, ...entry }) => ({ ...entry, prompt: { name, icon, message } }));
    const result = checkedTeamPromptLibrary({ workspaceId, projectId, memberId, canPublish, entries, receipt }, input);
    for (const entry of result.entries) assertShareablePrompt(entry.prompt);
    return result;
  });
  return op.action === 'read' ? work() : work.immediate();
}

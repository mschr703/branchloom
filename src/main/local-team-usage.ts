import type Database from 'better-sqlite3';
import { codexTokenUsage, USAGE_PAGE_LIMIT, type CodexTokenUsage, type LocalTeamUsagePage,
  type LocalRunLaunch, type LocalTeamUsageRequest, type RunContextCounts } from '../shared/usage';
import type { StartPackageReceipt } from '../shared/start-package';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import type { TeamMemberRun } from './team-workspace';

type Store = Pick<StudioStore, 'db'>;
type Run = Pick<TeamMemberRun, 'id' | 'workspaceId' | 'projectId' | 'actorId' | 'deviceId' | 'cardId'>;
type Access = Pick<TeamRemoteClient, 'workspace' | 'checkoutSession'>;
const uuid = (value: unknown) => typeof value === 'string'
  && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);

/** Member worker runs have no local sessions row. Never join them to a host's copy of the project. */
export function installLocalTeamUsage(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS local_team_usage (
    workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, actor_id TEXT NOT NULL, device_id TEXT NOT NULL,
    run_id TEXT NOT NULL, card_id TEXT NOT NULL, started_at TEXT NOT NULL,
    input_tokens INTEGER, cached_input_tokens INTEGER, output_tokens INTEGER,
    conflicted INTEGER NOT NULL DEFAULT 0, added_characters INTEGER, source_count INTEGER,
    omitted_characters INTEGER, omitted_sources INTEGER, prompt_characters INTEGER,
    PRIMARY KEY (workspace_id, project_id, actor_id, device_id, run_id)
  );
  CREATE INDEX IF NOT EXISTS idx_local_team_usage_recent ON local_team_usage
    (workspace_id, project_id, actor_id, device_id, started_at DESC, run_id DESC);`);
  const columns = db.pragma('table_info(local_team_usage)') as { name: string }[];
  if (!columns.some(column => column.name === 'prompt_characters'))
    db.exec('ALTER TABLE local_team_usage ADD COLUMN prompt_characters INTEGER');
  for (const [name, type] of [['start_json', 'TEXT'], ['launch_json', 'TEXT']])
    if (!columns.some(column => column.name === name)) db.exec(`ALTER TABLE local_team_usage ADD COLUMN ${name} ${type}`);
}

function contextCounts(context: RunContextCounts | undefined): RunContextCounts | null {
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
  if (!context || !count(context.addedCharacters)
    || ![context.promptCharacters, context.sourceCount, context.omittedCharacters, context.omittedSources]
      .every(value => value === undefined || count(value))) return null;
  return context;
}

/** Called on process spawn and close. A retry or late spawn callback cannot count a run twice or erase evidence. */
export function recordLocalTeamUsage({ db }: Store, run: Run, usage: CodexTokenUsage | null, context?: RunContextCounts,
  launch?: LocalRunLaunch): void {
  const key = [run.workspaceId, run.projectId, run.actorId, run.deviceId, run.id, run.cardId];
  if (!key.every(uuid)) throw new Error('Ungültiger lokaler Teamlauf.');
  const counts = contextCounts(context);
  const tokens = usage && codexTokenUsage(usage.inputTokens, usage.cachedInputTokens, usage.outputTokens);
  db.transaction(() => {
    db.prepare(`INSERT INTO local_team_usage
      (workspace_id, project_id, actor_id, device_id, run_id, card_id, started_at, added_characters,
        source_count, omitted_characters, omitted_sources, prompt_characters)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(...key, new Date().toISOString(), counts?.addedCharacters ?? null, counts?.sourceCount ?? null,
        counts?.omittedCharacters ?? null, counts?.omittedSources ?? null, counts?.promptCharacters ?? null);
    // The close knows more than the start: the full model name and what the program reported.
    if (launch) db.prepare(`UPDATE local_team_usage SET launch_json = ? WHERE workspace_id = ? AND project_id = ? AND actor_id = ?
      AND device_id = ? AND run_id = ? AND card_id = ?`).run(JSON.stringify(launch), ...key);
    if (!tokens) return;
    db.prepare(`UPDATE local_team_usage SET
      conflicted = input_tokens IS NOT NULL AND
        (input_tokens IS NOT ? OR cached_input_tokens IS NOT ? OR output_tokens IS NOT ?),
      input_tokens = ?, cached_input_tokens = ?, output_tokens = ?
      WHERE workspace_id = ? AND project_id = ? AND actor_id = ? AND device_id = ?
        AND run_id = ? AND card_id = ? AND conflicted = 0`)
      .run(tokens.inputTokens, tokens.cachedInputTokens, tokens.outputTokens,
        tokens.inputTokens, tokens.cachedInputTokens, tokens.outputTokens, ...key);
  })();
}

/** Which parts went along with the start and how long they were, never their words. Follows the first record of the run. */
export function recordLocalTeamStart({ db }: Store, run: Run, { characters, parts, left }: StartPackageReceipt): void {
  db.prepare(`UPDATE local_team_usage SET start_json = ? WHERE workspace_id = ? AND project_id = ? AND actor_id = ? AND device_id = ?
    AND run_id = ? AND card_id = ? AND start_json IS NULL`)
    .run(JSON.stringify({ characters, parts, left }), run.workspaceId, run.projectId, run.actorId, run.deviceId, run.id, run.cardId);
}

type UsageRow = {
  card_id: string; run_id: string; input_tokens: number | null; cached_input_tokens: number | null;
  output_tokens: number | null; conflicted: number; added_characters: number | null;
  source_count: number | null; omitted_characters: number | null; omitted_sources: number | null; prompt_characters: number | null; start_json: string | null;
  launch_json: string | null;
};

/** Only revalidate access remotely. No local counters, identifiers of runs or context are sent. */
export async function readLocalTeamUsage({ db }: Store, remote: Access, deviceId: string,
  input: LocalTeamUsageRequest): Promise<LocalTeamUsagePage> {
  const { workspaceId, projectId, expectedMemberId, cardId, runId, visibleRuns } = input ?? {};
  if (![workspaceId, projectId, expectedMemberId, deviceId].every(uuid)
    || visibleRuns !== undefined && (!Array.isArray(visibleRuns) || !visibleRuns.length || visibleRuns.length > 250 ||
      cardId !== undefined || runId !== undefined || !Array.from(visibleRuns).every(uuid))
    || cardId !== undefined && !uuid(cardId) || runId !== undefined && (!cardId || !uuid(runId)))
    throw new Error('Ungültige Anfrage für lokale Teamläufe.');
  const actor = await remote.checkoutSession(workspaceId);
  const workspace = await remote.workspace(workspaceId);
  if (actor.memberId !== expectedMemberId || workspace.member.id !== actor.memberId || workspace.member.revokedAt !== null
    || workspace.member.workspaceId !== workspaceId || !workspace.projects.some(project => project.id === projectId && project.canStartAgent))
    throw new Error('Zugriff auf lokale Teamläufe nicht bestätigt.');
  await remote.checkoutSession(workspaceId, actor);
  const rows = db.prepare(`SELECT card_id, run_id, input_tokens, cached_input_tokens, output_tokens, conflicted,
      added_characters, source_count, omitted_characters, omitted_sources, prompt_characters, start_json, launch_json
    FROM local_team_usage WHERE workspace_id = ? AND project_id = ? AND actor_id = ? AND device_id = ?
      ${cardId ? 'AND card_id = ?' : ''} ${runId ? 'AND run_id = ?' : ''}
      ${visibleRuns ? 'AND run_id IN (' + visibleRuns.map(() => '?').join(',') + ')' : ''}
    ORDER BY started_at DESC, run_id DESC LIMIT ?`)
    .all(workspaceId, projectId, actor.memberId, deviceId, ...(cardId ? [cardId] : []),
      ...(runId ? [runId] : []), ...(visibleRuns ?? []), USAGE_PAGE_LIMIT + 1) as UsageRow[];
  return {
    truncated: rows.length > USAGE_PAGE_LIMIT,
    runs: rows.slice(0, USAGE_PAGE_LIMIT).map(row => ({
      cardId: row.card_id, runId: row.run_id,
      ...(row.launch_json && { launch: JSON.parse(row.launch_json) as LocalRunLaunch }),
      tokens: row.conflicted ? null : codexTokenUsage(row.input_tokens, row.cached_input_tokens, row.output_tokens),
      context: visibleRuns || row.added_characters === null ? null : contextCounts({
        addedCharacters: row.added_characters,
        ...(row.prompt_characters === null ? {} : { promptCharacters: row.prompt_characters }),
        ...(row.source_count === null ? {} : { sourceCount: row.source_count }),
        ...(row.omitted_characters === null ? {} : { omittedCharacters: row.omitted_characters }),
        ...(row.omitted_sources === null ? {} : { omittedSources: row.omitted_sources }),
      }),
      ...(runId && row.start_json && { startPackage: JSON.parse(row.start_json) as StartPackageReceipt }),
    })),
  };
}

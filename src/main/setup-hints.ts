import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { runRights } from '../shared/agent-run-rights';
import { setupHintKinds, type MissingSetting, type RobloxProof, type SettleSetupHintInput, type SetupHint, type SetupHintKind, type SetupHintScope } from '../shared/setup-hints';
import type { TeamAgentScope, TeamAgentSetup } from '../shared/team-agent-setup';
import { claudeCommands, claudeCommandsDecided } from './claude-commands';
import { studioPlace } from './roblox-studio';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';

export function installSetupHints(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS setup_hints (
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    noticed_at TEXT,
    announced_at TEXT,
    dismissed_at TEXT,
    PRIMARY KEY (project_id, kind)
  );`);
}

/** Claude Code is signed in on the device, not in a project. */
const placeOf = (projectId: string, kind: SetupHintKind) => kind === 'signin' ? '' : projectId;
type Row = { noticed: string | null; announced: string | null; dismissed: string | null };
const rowOf = (db: Database.Database, projectId: string, kind: SetupHintKind) =>
  db.prepare('SELECT noticed_at AS noticed, announced_at AS announced, dismissed_at AS dismissed FROM setup_hints WHERE project_id = ? AND kind = ?').get(placeOf(projectId, kind), kind) as Row | undefined;

function mark(db: Database.Database, projectId: string, kind: SetupHintKind, column: 'noticed_at' | 'announced_at' | 'dismissed_at'): void {
  db.prepare(`INSERT INTO setup_hints (project_id, kind, ${column}) VALUES (?, ?, ?) ON CONFLICT(project_id, kind) DO UPDATE SET ${column} = COALESCE(${column}, excluded.${column})`)
    .run(placeOf(projectId, kind), kind, new Date().toISOString());
}
const forget = (db: Database.Database, kind: 'signin') => db.prepare('DELETE FROM setup_hints WHERE project_id = ? AND kind = ?').run(placeOf('', kind), kind);

/** What an ended run of Claude Code proves about the settings. `filesOnly`: it could have run commands, but nobody allowed that here. */
export function noteClaudeRun(db: Database.Database, { projectId, signIn, filesOnly }: { projectId: string; signIn: 'missing' | 'works' | null; filesOnly: boolean }): void {
  if (signIn === 'missing') mark(db, projectId, 'signin', 'noticed_at');
  // After a success the next loss is a new case.
  if (signIn === 'works') forget(db, 'signin');
  if (filesOnly) mark(db, projectId, 'commands', 'noticed_at');
}

/** Announced once, a hint does not appear by itself again. Dismissed, it stays away. */
export function settleSetupHint(db: Database.Database, input: SettleSetupHintInput): void {
  if (!input || typeof input.projectId !== 'string' || !input.projectId || input.projectId.length > 100 || !setupHintKinds.includes(input.kind) || input.how !== 'announced' && input.how !== 'dismissed')
    throw new Error('Invalid choice for a hint.');
  mark(db, input.projectId, input.kind, `${input.how}_at`);
}

/** What only the team server knows about a project. */
export interface TeamSetupFacts {
  name: string;
  folder: string | null;
  cards: () => Promise<{ title: string }[]>;
  /** Others start their agents from this state, and the folder of the owner has nowhere to upload it. */
  noRepository: boolean;
}

type Remote = Pick<TeamRemoteClient, 'workspace' | 'projectMembers' | 'board'>;
/** Null for somebody who may not start agents there. Settings of this device do not concern them. */
export async function teamSetupFacts({ workspaceId, projectId, memberId }: Required<SetupHintScope>, remote: Remote,
  folder: (scope: TeamAgentScope & { upload: true }) => Promise<TeamAgentSetup>): Promise<TeamSetupFacts | null> {
  const { member, projects } = await remote.workspace(workspaceId), project = projects.find(item => item.id === projectId);
  if (member.id !== memberId || !project?.canStartAgent) return null;
  const scope = { workspaceId, projectId, expectedMemberId: memberId }, setup = await folder({ ...scope, upload: true });
  const alone = member.role === 'owner' && setup.kind === 'commit' && !setup.repositoryRequired && !setup.repositoryName
    && setup.checkoutPath !== null && setup.localCommit !== null && setup.uploaded === undefined;
  return { name: project.name, folder: setup.checkoutPath, cards: async () => (await remote.board({ ...scope, cards: 'all' })).cards,
    noRepository: alone && (await remote.projectMembers(scope)).some(other => other.id !== memberId && other.canStartAgent) };
}

const roblox = /(?<![\p{L}\p{N}])(?:roblox|luau|rojo)(?![\p{L}\p{N}])/iu;
/** A few cards can also compare games or name an idea. */
const ENOUGH_CARDS = 3;
const MAX_PROJECT_FILE = 1024 * 1024;

/** A place of Roblox Studio, or a project of Rojo that describes a whole game. Only the folder itself counts, nothing below it. */
function robloxFolder(path: string): boolean {
  try {
    return readdirSync(path, { withFileTypes: true }).some(entry => {
      if (!entry.isFile()) return false;
      if (/\.rbxlx?$/i.test(entry.name)) return true;
      if (!/\.project\.json$/i.test(entry.name)) return false;
      const file = join(path, entry.name);
      try { return statSync(file).size <= MAX_PROJECT_FILE && JSON.parse(readFileSync(file, 'utf8'))?.tree?.$className === 'DataModel'; } catch { return false; }
    });
  } catch { return false; }
}

interface Services {
  studioInstalled(): boolean;
  /** Asks Claude Code itself, so nobody calls it without a reason. */
  signedIn(): Promise<boolean>;
  team(scope: Required<SetupHintScope>): Promise<TeamSetupFacts | null>;
}
type Facts = Omit<TeamSetupFacts, 'cards'> & { cards: () => Promise<{ title: string; description?: string }[]> };

/** The manager points these settings out. It never changes one, and it says nothing that this device cannot prove. */
export class SetupHints {
  /** The board of a cloud project comes over the network. What it said once about the game is enough for a while. */
  private readonly counted = new Map<string, { at: number; count: number }>();
  constructor(private readonly store: StudioStore, private readonly services: Services) {}

  /** Those that nobody dismissed, the most urgent first. */
  async open(scope: SetupHintScope): Promise<SetupHint[]> {
    return (await this.missing(scope)).flatMap(missing => {
      const row = rowOf(this.store.db, scope.projectId, missing.kind);
      return row?.dismissed ? [] : [{ ...missing, announced: Boolean(row?.announced) }];
    });
  }

  /** All of them, also what the person does not want to be reminded of. */
  async missing(scope: SetupHintScope): Promise<MissingSetting[]> {
    const { db } = this.store, { projectId } = scope, facts = await this.facts(scope);
    if (!facts) return [];
    const commands = claudeCommands(db, projectId), decided = claudeCommandsDecided(db, projectId);
    const found: MissingSetting[] = [];
    if (await this.signedOut()) found.push({ kind: 'signin' });
    if (facts.noRepository) found.push({ kind: 'repository' });
    if (!studioPlace(db, projectId) && (commands.allowed || !decided) && this.services.studioInstalled()
      && this.store.agents().some(agent => agent.enabled && runRights(agent, true).type === 'commands')) {
      const proof = await this.game(projectId, facts, scope.workspaceId !== undefined);
      if (proof) found.push({ kind: 'studio', proof });
    }
    if (commands.shared && !decided && rowOf(db, projectId, 'commands')?.noticed) found.push({ kind: 'commands' });
    return found;
  }

  /** A project on this device whose work is a Roblox game, by the game chosen for its cards or by what proves one. */
  async robloxProject(projectId: string): Promise<boolean> {
    if (studioPlace(this.store.db, projectId)) return true;
    const facts = await this.facts({ projectId });
    return facts !== null && await this.game(projectId, facts, false) !== null;
  }

  private async facts({ projectId, workspaceId, memberId }: SetupHintScope): Promise<Facts | null> {
    if (workspaceId && memberId) return this.services.team({ projectId, workspaceId, memberId }).catch(() => null);
    const project = this.store.db.prepare('SELECT name, path FROM projects WHERE id = ?').get(projectId) as { name: string; path: string } | undefined;
    return project ? { name: project.name, folder: project.path, noRepository: false,
      cards: async () => this.store.db.prepare('SELECT title, description FROM cards WHERE project_id = ? AND archived_at IS NULL').all(projectId) as { title: string; description: string }[] } : null;
  }

  private async signedOut(): Promise<boolean> {
    const { db } = this.store;
    if (!rowOf(db, '', 'signin')?.noticed) return false;
    // Somebody signed in at the terminal in the meantime.
    if (!await this.services.signedIn().catch(() => false)) return true;
    forget(db, 'signin');
    return false;
  }

  private async game(projectId: string, { name, folder, cards }: Facts, remote: boolean): Promise<RobloxProof | null> {
    if (folder && robloxFolder(folder)) return { source: 'folder' };
    if (roblox.test(name)) return { source: 'name' };
    let known = this.counted.get(projectId);
    if (!known || !remote || Date.now() - known.at > 10 * 60_000) {
      const all = await cards().catch(() => null);
      if (!all) return null;
      known = { at: Date.now(), count: all.filter(card => roblox.test(card.title) || roblox.test(card.description ?? '')).length };
      this.counted.set(projectId, known);
    }
    return known.count >= ENOUGH_CARDS ? { source: 'cards', count: known.count } : null;
  }
}

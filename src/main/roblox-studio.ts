import { createHash } from 'node:crypto';
import { studioDevelopmentFile } from './studio-development-file';
import { reserveStudioWriter } from './studio-writer';
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, extname, isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type Database from 'better-sqlite3';
import { findRepository } from './git-defaults';
import { STUDIO_REPOSITORY_REQUIRED } from '../shared/project-git-setup';
import { canUseStudio } from '../shared/roblox-studio';
import type { CardStudio, OpenStudioPlace, ProjectStudio, SetCardStudioInput, SetProjectStudioInput, StudioCard, StudioPlace, StudioState } from '../shared/roblox-studio';
import type { AgentPreset } from '../shared/types';
import { claudeCommands } from './claude-commands';
import { phaseRules } from './phase-rules';
import type { StudioShot, StudioShots } from './result-pictures';
import { findStudio, StudioClient, type StudioAnswer, type StudioTool } from './roblox-studio-client';
import type { StudioStore } from './store';

export function installRobloxStudio(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS roblox_studio_places (
    project_id TEXT NOT NULL,
    shared INTEGER NOT NULL CHECK (shared IN (0, 1)),
    place_key TEXT NOT NULL,
    place_name TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, shared)
  );
  CREATE TABLE IF NOT EXISTS cards_without_studio (card_id TEXT PRIMARY KEY);`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('roblox_studio_places') WHERE name = 'codex'").get())
    db.exec('ALTER TABLE roblox_studio_places ADD COLUMN codex INTEGER NOT NULL DEFAULT 0 CHECK (codex IN (0, 1))');
}

function codexAllowed(db: Database.Database, projectId: string): boolean {
  return !!db.prepare('SELECT 1 FROM roblox_studio_places WHERE project_id = ? AND shared = ? AND codex = 1')
    .get(projectId, Number(claudeCommands(db, projectId).shared));
}

export function checkStudioTarget(expected: string | null | undefined, target: StudioPlace | null): void {
  if (expected !== undefined && expected !== (target?.key ?? null))
    throw new Error('Das Spiel oder die Studio-Freigabe hat sich geändert. Prüfe das Ziel auf der Karte vor dem Start.');
}

/** The game that cards of this project work in on this computer. In a team everybody chooses it for the own computer. */
export function studioPlace(db: Database.Database, projectId: string, remote = false): StudioPlace | null {
  const { shared } = claudeCommands(db, projectId);
  if (remote && !shared) return null;
  return db.prepare('SELECT place_key AS "key", place_name AS name FROM roblox_studio_places WHERE project_id = ? AND shared = ?')
    .get(projectId, Number(shared)) as StudioPlace | undefined ?? null;
}

const words = (value: unknown, limit: number): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= limit;

export function setProjectStudio(db: Database.Database, input: SetProjectStudioInput): void {
  if (!input || !words(input.projectId, 100) || typeof input.shared !== 'boolean' || input.place === undefined
    || input.codex !== undefined && typeof input.codex !== 'boolean'
    || input.place !== null && (!words(input.place.key, 2_000) || !words(input.place.name, 500))) throw new Error('Invalid choice for Roblox Studio.');
  const { projectId, shared, place } = input;
  db.transaction(() => {
    if (claudeCommands(db, projectId).shared !== shared) throw new Error('Das Projekt gehört inzwischen zu einem Team oder nicht mehr dazu. Bitte neu öffnen und noch einmal wählen.');
    if (!place) db.prepare('DELETE FROM roblox_studio_places WHERE project_id = ? AND shared = ?').run(projectId, Number(shared));
    else db.prepare(`INSERT INTO roblox_studio_places (project_id, shared, place_key, place_name, updated_at, codex) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, shared) DO UPDATE SET place_key = excluded.place_key, place_name = excluded.place_name, updated_at = excluded.updated_at, codex = excluded.codex`)
      .run(projectId, Number(shared), place.key, place.name, new Date().toISOString(), Number(input.codex === true));
  }).immediate();
}

const without = (db: Database.Database, cardId: string) => Boolean(db.prepare('SELECT 1 FROM cards_without_studio WHERE card_id = ?').get(cardId));

export function cardStudio(db: Database.Database, { projectId, cardId }: StudioCard): CardStudio {
  if (!words(projectId, 100) || !words(cardId, 100)) throw new Error('Invalid choice for Roblox Studio.');
  return { projectId, cardId, uses: studioPlace(db, projectId) ? !without(db, cardId) : null };
}

/** A card that does not need Studio runs beside the one that works there. */
export function setCardStudio(db: Database.Database, input: SetCardStudioInput): CardStudio {
  if (!input || !words(input.cardId, 100) || typeof input.uses !== 'boolean') throw new Error('Invalid choice for Roblox Studio.');
  if (input.uses) db.prepare('DELETE FROM cards_without_studio WHERE card_id = ?').run(input.cardId);
  else db.prepare('INSERT OR IGNORE INTO cards_without_studio (card_id) VALUES (?)').run(input.cardId);
  return cardStudio(db, input);
}

type Profile = Pick<AgentPreset, 'args' | 'kind'>;

// The Studio bridge isolates Codex from the personal configuration that may
// otherwise trust this directory. A checkout is enough, even before its first commit.
export function checkStudioRepository(projectPath: string, agent: Profile): void {
  if (agent.kind === 'codex' && !agent.args.includes('--skip-git-repo-check') && !findRepository(projectPath))
    throw new Error(STUDIO_REPOSITORY_REQUIRED);
}

/** Whether an automatic run of this agent on this card works in Studio. It has to be allowed to run commands and to change something. */
export function usesStudio(store: StudioStore, cardId: string, agent: Profile, columnId?: string): boolean {
  const card = store.card(cardId);
  return memberUsesStudio(store.db, { projectId: card.projectId, cardId }, agent, phaseRules(store, columnId ?? card.columnId).access === 'read-only');
}

/** The same for a card that maybe only the team server knows. The start says there whether the column only allows reading. */
export function memberUsesStudio(db: Database.Database, { projectId, cardId }: StudioCard, agent: Profile, readOnly = false): boolean {
  return !readOnly && studioPlace(db, projectId) !== null && !without(db, cardId)
    && canUseStudio(agent, claudeCommands(db, projectId).allowed, codexAllowed(db, projectId));
}

/** What the start tells the agent about it. */
export const studioNote = (place: string) => `The game “${place}” is open in Roblox Studio, and the tools of branchloom_studio work in it directly. Use them for everything that belongs into the game, `
  + 'not files in this folder. Branchloom saves a version before your first change. Read a script before you edit it. Test what you built yourself: start the play test, read the console output, '
  + 'look at the screen where it matters, fix what fails, and stop the play test before you finish. Check scripts that come with inserted models and remove what loads code from outside. '
  + 'Show every 3D model that you build or change there to the user with share_model once it is finished, but no placeholders and nothing the user gave you. '
  + 'Never publish. Say in your final message which scripts and objects you changed in the game and what the test showed. If Studio does not answer, say so and do not describe work as done.';

/** What a run did there, as the last lines of its history. */
export function studioReport({ place, scripts, built, plays, backup, saved, playing, playUnconfirmed }: StudioSummary): string {
  const did = [...(scripts.length ? [`${scripts.length === 1 ? 'ein Skript' : `${scripts.length} Skripte`} geändert (${scripts.slice(0, 12).join(', ')}${scripts.length > 12 ? ', …' : ''})`] : []),
    ...(built ? ['direkt im Spiel gearbeitet'] : []), plays ? `${plays}-mal getestet` : 'nicht im Spiel getestet'];
  return [`Roblox Studio, „${place}“: ${did.join(', ')}.`,
  backup ? `Kopie von vorher: ${backup}` : 'Die Fassung von vorher steht im Versionsverlauf des Spiels.',
  ...(playUnconfirmed ? ['Ob das Testspiel beendet ist, konnte Branchloom nicht prüfen. Sieh in Studio nach.']
    : playing ? ['Das Testspiel läuft noch. Beende es in Studio.'] : []),
  ...(saved ? [] : ['Der Stand danach ist noch nicht gespeichert. Speichere das Spiel in Studio.'])].join('\n');
}

/** The first line of that report, when it is the very end of a history. Its other lines name the place of the copy of the game, which stays here. */
const reportAtEnd = /\n\[(Roblox Studio, „[^\r\n]+)(?:\r?\n[^\r\n]+){1,3}\]\s*$/;
export const studioLine = (output: string): string | null => reportAtEnd.exec(output)?.[1] ?? null;
/** The work of the run is in the game, where Git does not see it. Playing alone changes nothing. */
export const changedTheGame = (output: string): boolean => /“: (?:ein Skript|\d+ Skripte|direkt im Spiel)/.test(studioLine(output) ?? '');

/** Tools that only look at the game. Other names of the same tools come from other versions of Studio. */
const reads = new Set(['script_read', 'script_search', 'script_grep', 'search_game_tree', 'inspect_instance', 'get_studio_state', 'get_console_output', 'screen_capture', 'video_capture',
  'get_best_practices', 'list_roblox_skills', 'get_roblox_skill', 'list_skills', 'skill', 'http_get', 'search_asset', 'wait_job_finished']);
/**
 * Tools that change or play it. Everything else stays closed: opening and closing games, uploads, publishing, permissions of the account,
 * messages to Roblox, and whatever a later version of Studio brings.
 */
const changes = new Set(['multi_edit', 'execute_luau', 'start_stop_play', 'character_navigation', 'user_keyboard_input', 'user_mouse_input', 'subagent',
  'insert_asset', 'generate_mesh', 'generate_material', 'generate_procedural_model', 'generate_texture', 'generate_scene', 'segment_mesh']);
/** Of these the report knows more, or they only play. What the others changed, scripts included, stands only in the message of the agent. */
const told = new Set(['multi_edit', 'start_stop_play', 'character_navigation', 'user_keyboard_input', 'user_mouse_input']);

/** Claude Code loads the rest only when it needs them. These it needs on every card, and Studio itself marks its guides like this. */
const AT_ONCE = 'anthropic/alwaysLoad';
const always = new Set(['script_read', 'multi_edit', 'execute_luau', 'search_game_tree', 'start_stop_play', 'get_console_output', 'screen_capture']);

/** `twice`: two windows show the same game, and nothing tells which one is meant. `view` is what the window shows: the game being built, the player or the server. */
interface FoundPlace extends OpenStudioPlace { id: string; file?: string; cloudTarget: boolean; edits: boolean; twice: boolean; view: string }

/** What the test game wrote. A picture only exists while it runs, because the game being built shows no error. */
export interface PlayTest { place: string; playing: boolean; output: string; picture: Buffer | null }

type Fields = Record<string, unknown>;
const first = (fields: Fields, ...names: string[]) => names.map(name => fields[name]).find(value => typeof value === 'string' && value !== '' || typeof value === 'number' && value !== 0);

/** The fields differ between versions of Studio. What cannot be read is no open game. */
function studioRows(answer: StudioAnswer): Fields[] {
  if (answer.isError) return [];
  let data: unknown;
  try { data = JSON.parse(answer.content.map(part => part.text ?? '').join('')); } catch { return []; }
  const list = Array.isArray(data) ? data : (data as { studios?: unknown } | null)?.studios;
  return Array.isArray(list) && list.every(item => item && typeof item === 'object' && !Array.isArray(item)) ? list : [];
}

function openPlaces(answer: StudioAnswer, requireEdit = false): FoundPlace[] {
  return placesFrom(studioRows(answer), requireEdit);
}

function placesFrom(list: Fields[], requireEdit = false): FoundPlace[] {
  const places = new Map<string, FoundPlace>(), localNames = new Map<string, FoundPlace>();
  for (const item of list) {
    const id = item && first(item, 'id', 'studio_id'), rawPlace = item && first(item, 'placeId', 'place_id'), file = item && first(item, 'filePath', 'file');
    const place = rawPlace === '0' ? undefined : rawPlace;
    const name = item && (first(item, 'name') ?? file ?? place), mode = item && first(item, 'mode');
    if (id === undefined || name === undefined) continue;
    // Some Studio versions disclose only the file name. An older choice must never
    // silently transfer from an editor window to another file of the same name.
    const local = !place && item.persistedToCloud !== true && typeof file === 'string' ? file : undefined;
    const key = place !== undefined ? 'place:' + place : local
      ? 'file:' + createHash('sha256').update(JSON.stringify([String(id), local])).digest('hex') : 'name:' + name;
    const sameName = local && localNames.get(basename(local).toLowerCase());
    if (sameName) sameName.twice = true;
    const next = { id: String(id), key, file: local, name: local ? basename(String(name)) : String(name),
      // A downloaded copy can retain its place ID. Require an explicit cloud flag
      // and no local file even if an older Studio omits some of these fields.
      cloudTarget: item.persistedToCloud === true && item.file == null && item.filePath == null,
      edits: requireEdit ? /^edit$/i.test(String(mode)) && !/Current Studio Mode:\s*(?!Edit\b)\w/i.test(String(item.state)) :
        mode === undefined || /^edit$/i.test(String(mode)), twice: !!sameName || places.has(key),
      view: /Focused DataModel in the viewport: (\w+)/.exec(String(item.state))?.[1] ?? 'Client',
      saved: place !== undefined || item.persistedToCloud === true || !!local };
    if (local) localNames.set(basename(local).toLowerCase(), next);
    places.set(key, next);
  }
  return [...places.values()];
}

/** What a run did in Studio, for its report. Null when it changed nothing. `scripts` are those changed in the editor, `built` means everything else in the game. */
export interface StudioSummary { place: string; scripts: string[]; built: boolean; plays: number; backup: string | null; saved: boolean; playing: boolean; playUnconfirmed?: true }

/** Without a card nothing is kept of what the run saw. `workspaceId`: the card belongs to a team. */
export interface StudioRun { id: string; projectId: string; title: string; cardId?: string; workspaceId?: string; /** Who runs it, in a team. */ memberId?: string }

interface Run extends StudioRun {
  /** The run as the card knows it. */
  runId: string;
  windowId: string;
  localPlay?: { expected: 'Play' | 'Edit'; interrupted?: boolean; replaced?: boolean; confirmed?: boolean };
  localPath?: string;
  stopSent?: boolean;
  releaseWriter?: () => void;
  grant: string;
  place: StudioPlace;
  over: AbortController; before: Promise<void> | null; summary: StudioSummary;
  /** The last picture of each view before the first change and since. */
  seen: Record<'before' | 'after', Map<string, StudioShot>>;
}

const pictureIn = ({ content }: StudioAnswer) => {
  const data = content.find(({ type }) => type === 'image')?.data;
  return typeof data === 'string' && data ? Buffer.from(data, 'base64') : null;
};
/** Both pictures have to show the same view. Without such a pair, the last one still shows the result. */
function shots({ before, after }: Run['seen']): StudioShots | null {
  const taken = [...after.values()].sort((a, b) => b.takenAt.localeCompare(a.takenAt)), last = taken.find(({ view }) => before.has(view)) ?? taken[0];
  return last ? { after: last, before: before.get(last.view) } : null;
}

export type RunLuau = (code: string) => Promise<string>;
export interface OwnStudioTool extends StudioTool { /** It changes nothing, so no version is saved for it. */ reads?: true; /** What the agent reads afterwards. An error tells it what went wrong. */ work: (run: RunLuau, args: Record<string, unknown>) => Promise<string> }

interface Options {
  find?: typeof findStudio;
  /** Studio or its free place changed, so waiting cards should be looked at again. */
  onChange: () => void;
  /** Whether a card still waits for Studio. */
  wanted: () => boolean;
  /** For copies of games that lie in a file. Games at Roblox have their own versions. */
  backups: string;
  /** All profiles on this device use the same local directory. */
  writerDirectory?: string;
  /** Per-profile project copies created from a native file picker. */
  developmentFiles?: string;
  pause?: number;
  /** How long an answer of Studio counts. */
  fresh?: number;
  /** A fresh connection hears of the open windows one by one. Until the list stays the same it asks again, at most this long. */
  settle?: number;
  /** Tools that Branchloom itself offers to this run besides those of Studio. They work in the game as well, so a version is saved first. */
  own?: (run: StudioRun) => readonly OwnStudioTool[];
  /** Receives what the agent of a card saw itself. Branchloom never takes a picture for this. */
  keep?: (run: { projectId: string; workspaceId?: string; cardId: string; runId: string }, shots: StudioShots) => void;
}

const services = new WeakMap<Database.Database, RobloxStudio>();
/** Why a card of this project cannot work in Studio now. Null when it can, or when the project does not use Studio. */
export function studioWait(db: Database.Database, projectId: string): string | null {
  return studioPlace(db, projectId) ? (services.get(db)?.wait(projectId) ?? null) : null;
}

const refuse = (text: string): StudioAnswer => ({ content: [{ type: 'text', text }], isError: true });
const said = (error: unknown) => error instanceof Error ? error.message : String(error);
const KEPT_COPIES = 20, CALL_LIMIT = 10 * 60_000;

/** The one connection of this computer to Roblox Studio. One run at a time works in it, in the game that was chosen for its project. */
export class RobloxStudio {
  private client: StudioClient | null = null;
  private looking: Promise<void> | null = null;
  private seen: { at: number; found: 'missing' | 'unsupported' | null; places: FoundPlace[] } | null = null;
  private run: Run | null = null;
  private watching: NodeJS.Timeout | null = null;
  private idle: NodeJS.Timeout | null = null;
  /** A card was told to wait for the next look. */
  private asked = false;
  private disposed = false;
  private placing = false;

  constructor(private readonly db: Database.Database, private readonly options: Options) { services.set(db, this); }

  /** Asks Studio which games are open, unless it did so within `maxAge` milliseconds. */
  look(maxAge = 0): Promise<void> {
    if (this.seen && Date.now() - this.seen.at < maxAge) return Promise.resolve();
    return this.looking ??= this.ask().finally(() => { this.looking = null; });
  }

  private async ask(): Promise<void> {
    const found = (this.options.find ?? findStudio)(), before = JSON.stringify([this.seen?.found, this.seen?.places]);
    let places: FoundPlace[] = [];
    if (typeof found === 'object') try {
      const until = Date.now() + (this.client?.open ? 0 : this.options.settle ?? 6_000), names = () => places.map(({ id, key }) => id + key).join();
      for (;;) {
        const before = names();
        places = openPlaces(await this.connection(found).call('list_roblox_studios', {}));
        if (places.length && names() === before || Date.now() >= until || this.disposed) break;
        await sleep(500);
      }
    } catch { places = []; }
    if (this.disposed) return;
    // A connection without a Studio starts anew next time. That also helps when Studio was opened later.
    if (!places.length) this.disconnect();
    this.seen = { at: Date.now(), found: typeof found === 'string' ? found : null, places };
    this.rest();
    if (this.asked || JSON.stringify([this.seen.found, places]) !== before) this.options.onChange();
    this.asked = false;
  }

  private connection(command?: ReturnType<typeof findStudio>): StudioClient {
    if (this.client?.open) return this.client;
    const found = command ?? (this.options.find ?? findStudio)();
    if (typeof found === 'string' || this.disposed) throw new Error('Roblox Studio is not available.');
    return this.client = new StudioClient(found);
  }

  private disconnect(): void { this.client?.close(); this.client = null; }

  /** Nobody needs the helper program while no card works or waits. */
  private rest(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (!this.run && !this.watching) this.disconnect(); }, 60_000);
    this.idle.unref();
  }

  private state(place: StudioPlace | null): StudioState {
    // Studio may have been closed since. Only a run that works in it keeps asking.
    if (!this.seen || !this.run && Date.now() - this.seen.at > (this.options.fresh ?? 30_000)) {
      const found = (this.options.find ?? findStudio)();
      return typeof found === 'string' ? found : 'checking';
    }
    if (this.seen.found) return this.seen.found;
    if (this.run || this.placing) return 'busy';
    if (!this.seen.places.length) return 'closed';
    const open = this.seen.places.find(item => item.key === place?.key);
    return !open ? 'elsewhere' : open.twice ? 'twice' : open.edits ? 'ready' : 'playing';
  }

  private developmentFile(projectId: string, file?: string, shared = true): string | null {
    return file && this.options.developmentFiles ? studioDevelopmentFile(this.options.developmentFiles, projectId, file, shared) : null;
  }

  project(projectId: string): ProjectStudio {
    const place = studioPlace(this.db, projectId), shared = claudeCommands(this.db, projectId).shared;
    const open = (this.seen?.places ?? []).filter(item => !shared || !item.file || this.developmentFile(projectId, item.file))
      .map(({ key, name, saved }) => ({ key, name, saved }));
    const state = this.state(place);
    return { projectId, shared, place, open, state: shared && state === 'ready' && !open.some(p => p.key === place?.key) ? 'elsewhere' : state,
      ...(place && codexAllowed(this.db, projectId) && { codex: true }) };
  }

  wait(projectId: string): string | null {
    const place = studioPlace(this.db, projectId);
    if (!place) return null;
    const state = this.state(place);
    if (state === 'ready') return null;
    if (state === 'checking') this.asked = true;
    if (state !== 'busy') this.watch(state === 'checking' ? 0 : this.options.pause ?? 15_000);
    return this.reason(state, place);
  }

  private reason(state: Exclude<StudioState, 'ready'>, place: StudioPlace): string {
    return {
      busy: `In Roblox Studio arbeitet gerade ${this.run?.title ? `„${this.run.title}“` : 'eine andere Karte'}.`,
      checking: 'Die Verbindung zu Roblox Studio wird geprüft.',
      unsupported: 'Roblox Studio gibt es nur für Windows und macOS.',
      missing: 'Roblox Studio ist auf diesem Computer nicht installiert.',
      closed: `Öffne „${place.name}“ in Roblox Studio und schalte dort die MCP-Verbindung ein.`,
      elsewhere: `„${place.name}“ ist in Roblox Studio nicht offen.`,
      twice: `„${place.name}“ ist in Roblox Studio zweimal offen. Schließe eines der Fenster.`,
      playing: 'In Roblox Studio läuft gerade das Spiel. Beende es, damit die Karte starten kann.',
    }[state];
  }

  /** What the test game wrote and how it looks now. It only reads, and only a click of the person may lead here, because a picture is taken. */
  async playTest(projectId: string, check?: () => void): Promise<PlayTest> {
    const chosen = studioPlace(this.db, projectId);
    if (!chosen) throw new Error('Für dieses Projekt ist kein Spiel in Roblox Studio gewählt.');
    await this.look();
    const state = this.state(chosen), open = this.seen?.places.find(({ key }) => key === chosen.key);
    if (state !== 'ready' && state !== 'playing') throw new Error(this.reason(state, chosen));
    check?.();
    const where = { studio_id: open!.id }, console = await this.connection().call('get_console_output', where).catch(() => null);
    if (!console || console.isError) throw new Error('Roblox Studio hat seine Meldungen nicht gegeben. Versuche es noch einmal.');
    check?.();
    const shown = state === 'ready' ? null : await this.connection().call('screen_capture', { ...where, datamodel_type: open!.view, capture_id: 'ScreenCapture_1' }).catch(() => null);
    return { place: chosen.name, playing: state === 'playing', output: console.content.map(part => part.text ?? '').join('\n'), picture: shown && !shown.isError ? pictureIn(shown) : null };
  }

  /** Lets Branchloom itself read in the game that is being built. Only a click of the person may lead here, and never beside a card that works there. */
  async read<T>(projectId: string, work: (run: RunLuau) => Promise<T>): Promise<T> {
    const chosen = studioPlace(this.db, projectId);
    if (!chosen) throw new Error('Für dieses Projekt ist kein Spiel in Roblox Studio gewählt.');
    await this.look();
    const state = this.state(chosen), open = this.seen?.places.find(({ key }) => key === chosen.key);
    if (state !== 'ready') throw new Error(state === 'playing' ? 'In Roblox Studio läuft gerade das Spiel. Beende es und versuche es noch einmal.' : this.reason(state, chosen));
    return work(this.luau(open!.id));
  }

  /** A single live target is only examined on the dedicated adoption path. Card tools
   * keep their separate development file and never inherit this permission. */
  async liveAddition<T>(projectId: string, work: (target: StudioPlace & { revision: string; nameOnly: boolean; game: { gameId: string; placeId: string } },
    run: (code: string, commit?: () => boolean) => Promise<string>) => Promise<T>): Promise<T> {
    const active = () => !this.disposed && !this.run && claudeCommands(this.db, projectId).shared;
    const failure = () => Error('One open team game in Edit mode is required.');
    if (!active() || this.placing || !this.options.writerDirectory) throw failure();
    this.placing = true;
    let release: (() => void) | undefined;
    try {
      const current = async () => {
        const open = openPlaces(await this.connection().call('list_roblox_studios', {}), true)
          .filter(p => /^place:[1-9]\d{0,15}$/.test(p.key));
        const game = open[0];
        if (!active() || !game || !game.cloudTarget || !game.edits || game.twice || open.length !== 1) throw failure();
        return game;
      };
      const window = await current(), placeId = window.key.slice(6);
      release = reserveStudioWriter(this.options.writerDirectory, window.key);
      const gameId = (await this.luau(window.id)(
        'if game.PlaceId ~= ' + placeId + ' or not game:GetService("RunService"):IsEdit() then return "" end return string.format("%.0f", game.GameId)'
      )).trim();
      if (![gameId, placeId].every(value => /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value)))) throw failure();
      return await work({ key: window.key, name: window.name, nameOnly: false,
        revision: JSON.stringify([window.key, window.id, gameId]), game: { gameId, placeId } }, async (code, commit) => {
        const latest = await current();
        if (latest.key !== window.key || latest.id !== window.id || commit && !commit()) throw failure();
        return this.luau(window.id)(code);
      });
    } finally { this.placing = false; release?.(); this.options.onChange(); }
  }

  /** A separate, recorded local development copy only. Never target a published game or a
   * different open window by name. Holding the same device lock as a card prevents a second writer. */
  async placement<T>(projectId: string, shared: boolean, work: (target: StudioPlace & { revision: string; nameOnly: boolean },
    run: (code: string, commit?: () => boolean, authorize?: () => Promise<boolean>) => Promise<string>) => Promise<T>): Promise<T> {
    const grant = this.grant(projectId);
    await this.look();
    const status = this.project(projectId), place = status.place;
    const window = this.seen?.places.find(item => item.key === place?.key);
    const valid = () => !this.disposed && grant === this.grant(projectId) && !!window?.file &&
      !!this.developmentFile(projectId, window.file, shared);
    if (!place || !place.key.startsWith('file:') || status.shared !== shared || status.state !== 'ready'
      || !window?.file || !this.options.writerDirectory || !valid()) throw Error('A local Studio development copy is required.');
    const release = reserveStudioWriter(this.options.writerDirectory, 'file:' + basename(window.file));
    this.placing = true;
    try {
      const sameWindow = (list: FoundPlace[]) => {
        const active = list.find(entry => entry.id === window.id);
        return active && active.key === place.key && active.file === window.file && !active.twice && active.edits;
      };
      return await work({ ...place, name: basename(window.file), revision: grant, nameOnly: !isAbsolute(window.file) }, async (code, commit, authorize) => {
        // Do not reuse the UI cache. The user can switch files while the project
        // checks are in flight, even when Studio keeps the same window ID.
        const client = this.connection();
        const list = openPlaces(await client.call('list_roblox_studios', {}), true);
        if (!sameWindow(list) || !valid()) throw Error('Studio copy changed.');
        // Only a team edit has to ask the coordinator after the window check.
        // Never reconnect to a different Studio instance while that reply is in flight.
        if (shared && commit && (!authorize || !await authorize())) throw Error('Studio copy changed.');
        if (client !== this.client || !client.open) throw Error('Studio copy changed.');
        return this.luau(window.id, undefined, () => client === this.client && client.open && valid() &&
          Boolean(sameWindow(this.seen?.places ?? [])) && (!commit || commit()))(code);
      });
    } finally { this.placing = false; release(); this.options.onChange(); }
  }

  private luau(id: string, signal?: AbortSignal, beforeSend?: () => boolean): RunLuau {
    return async code => {
      const answer = await this.connection().call('execute_luau', { studio_id: id, datamodel_type: 'Edit', code }, 60_000, signal, beforeSend);
      const text = answer.content.map(part => part.text ?? '').join('');
      if (answer.isError) throw new Error(text.slice(0, 300) || 'Roblox Studio is not available.');
      return text;
    };
  }

  /** While a card waits, nothing else tells that Studio was opened. */
  private watch(delay: number): void {
    if (this.watching || this.disposed) return;
    this.watching = setTimeout(() => {
      void this.look().finally(() => {
        this.watching = null;
        if (this.options.wanted()) this.watch(this.options.pause ?? 15_000);
      });
    }, delay);
    this.watching.unref();
  }

  private grant(projectId: string) {
    return JSON.stringify(this.db.prepare('SELECT shared, place_key, updated_at, codex FROM roblox_studio_places WHERE project_id = ? AND shared = ?')
      .get(projectId, Number(claudeCommands(this.db, projectId).shared)));
  }

  /** Takes Studio for one run. Nothing is touched before the run calls a tool. */
  begin(run: StudioRun): void {
    const { projectId } = run;
    const place = studioPlace(this.db, projectId);
    if (!place) throw new Error('Für dieses Projekt ist kein Spiel in Roblox Studio gewählt.');
    const reason = this.wait(projectId);
    if (reason) throw new Error(reason);
    const selected = this.seen?.places.find(item => item.key === place.key);
    if (!selected) throw new Error('Die Verbindung zu Studio muss erneut geprüft werden.');
    if (selected.file && claudeCommands(this.db, projectId).shared && !this.developmentFile(projectId, selected.file))
      throw new Error('Erstelle in den Studio-Freigaben eine eigene Entwicklungskopie für dieses Projekt und wähle sie aus.');
    const grant = this.grant(projectId);
    const releaseWriter = this.options.writerDirectory ? reserveStudioWriter(this.options.writerDirectory, selected.file ? 'file:' + basename(selected.file) : place.key) : undefined;
    this.run = { ...run, runId: run.id, windowId: selected.id, releaseWriter, grant, place, over: new AbortController(), before: null, seen: { before: new Map(), after: new Map() },
      summary: { place: place.name, scripts: [], built: false, plays: 0, backup: null, saved: false, playing: false } };
  }

  /** The title and the run of a team card are only known after the team server answered. */
  named(id: string, title: string, runId: string): void { if (this.run?.id === id) Object.assign(this.run, { title, runId }); }

  private current(id: string): Run {
    if (this.run?.id !== id || this.run.over.signal.aborted) throw new Error('The run has ended.');
    return this.run;
  }

  /** The agent never names a window itself, so it cannot reach another game by mistake. */
  async tools(id: string): Promise<StudioTool[]> {
    const run = this.current(id), own = this.options.own?.(run) ?? [];
    const all = await this.connection().tools();
    return [...own.map(({ work: _work, reads: _reads, ...tool }) => ({ ...tool, _meta: { [AT_ONCE]: true } })), ...all.filter(tool => reads.has(tool.name) || changes.has(tool.name)).map(({ name, description, inputSchema, annotations, _meta }) => {
      const { studio_id: _window, ...properties } = inputSchema.properties ?? {};
      return { name, description, annotations, ...((always.has(name) || _meta?.[AT_ONCE] === true) && { _meta: { [AT_ONCE]: true } }), inputSchema: { ...inputSchema, properties, required: (inputSchema.required ?? []).filter(key => key !== 'studio_id') } };
    })];
  }

  async call(id: string, name: string, args: Record<string, unknown>): Promise<StudioAnswer> {
    const run = this.current(id), own = this.options.own?.(run).find(tool => tool.name === name);
    if (own) return this.workOwn(run, own, args);
    if (!reads.has(name) && !changes.has(name)) return refuse(`${name} is not released for card runs. Say in your final message what you would have needed it for.`);
    try {
      if (changes.has(name)) await (run.before ??= this.saveBefore(run).catch(error => { run.before = null; throw error; }));
      const place = await this.window(run, changes.has(name));
      // Before the answer, because a call can change something and fail afterwards.
      if (changes.has(name) && !told.has(name)) run.summary.built = true;
      const answer = await this.connection().call(name, { ...args, studio_id: place.id }, CALL_LIMIT, run.over.signal, () => {
        this.checkRun(run);
        if (name === 'start_stop_play' && args.is_start === false) {
          if (run.stopSent || (!place.edits && !run.summary.plays)) throw new Error('This run has no play test to stop.');
          run.stopSent = true;
        }
        return true;
      });
      if (!answer.isError) {
        this.note(run, name, args, answer);
        if (name === 'start_stop_play' && typeof args.is_start === 'boolean') {
          if (args.is_start) run.stopSent = false;
          if (place.file) run.localPlay = { expected: args.is_start ? 'Play' : 'Edit' };
        }
      }
      return answer;
    } catch (error) { return refuse(said(error)); }
  }

  private async workOwn(run: Run, tool: OwnStudioTool, args: Record<string, unknown>): Promise<StudioAnswer> {
    try {
      if (!tool.reads) await (run.before ??= this.saveBefore(run).catch(error => { run.before = null; throw error; }));
      // The agent may have started the game a moment ago.
      await this.look();
      const place = await this.window(run);
      if (!place.edits) return refuse('The play test is running. Stop it first, then call this tool again.');
      if (!tool.reads) run.summary.built = true;
      return { content: [{ type: 'text', text: await tool.work(this.luau(place.id, run.over.signal), args) }] };
    } catch (error) { return refuse(said(error)); }
  }

  private checkRun(run: Run, finishing = false): void {
    if (this.run !== run || this.disposed || (!finishing && run.over.signal.aborted)) throw new Error('The run has ended.');
    if (run.grant !== this.grant(run.projectId) || run.cardId && without(this.db, run.cardId))
      throw new Error('The Studio permission changed. Stop and ask for a new start.');
  }

  private async window(run: Run, fresh = false, finishing = false, limit = 6000): Promise<FoundPlace> {
    if (run.localPlay) return this.playWindow(run, run.localPlay, finishing, limit);
    await this.look(fresh ? 0 : 1_000);
    this.checkRun(run, finishing);
    return this.selectedWindow(run, this.seen?.places ?? []);
  }

  private selectedWindow(run: Run, places: FoundPlace[]): FoundPlace {
    const place = places.find(item => item.key === run.place.key);
    if (place && !place.twice && place.id !== run.windowId) throw new Error('The Studio window changed. Check the game and start again.');
    if (!place) throw new Error(`The game „${run.place.name}“ is not open in Roblox Studio any more. Do not wait for it. Say in your final message what is missing.`);
    if (place.twice) throw new Error(`The game „${run.place.name}“ is open twice in Roblox Studio, so nothing was done. Say in your final message that the person has to close one of the windows.`);
    if (place.file && claudeCommands(this.db, run.projectId).shared && !this.developmentFile(run.projectId, place.file))
      throw new Error('The local development copy is no longer available.');
    return place;
  }

  /** While switching modes Studio can return just the ID and title. Only repeat the
   * inventory. A title never grants access, even if the same ID comes back. */
  private async playWindow(run: Run, play: NonNullable<Run['localPlay']>, finishing: boolean, limit: number): Promise<FoundPlace> {
    const end = Date.now() + Math.min(limit, 6000), signal = finishing ? undefined : run.over.signal;
    const changed = new Error('The Studio window or file changed. Check the game and start again.');
    let verified: 'Play' | 'Edit' | undefined;
    while (Date.now() < end) {
      this.checkRun(run, finishing);
      if (play.replaced || play !== run.localPlay) throw changed;
      const answer = await this.connection().call('list_roblox_studios', {}, Math.max(1, end - Date.now()), signal);
      this.checkRun(run, finishing);
      if (Date.now() > end) break;
      if (play !== run.localPlay || play.replaced) throw changed;
      const rows = studioRows(answer);
      const [row, duplicate] = rows.filter(item => String(first(item, 'id', 'studio_id')) === run.windowId);
      const ambiguous = rows.some(item => item !== row && [item.name, item.file, item.filePath].some(value =>
        typeof value === 'string' && basename(value).toLowerCase() === run.place.name.toLowerCase()));
      try {
        if (!row || duplicate || ambiguous || row.name !== run.place.name) throw changed;
        if (row.responsive === false && Object.keys(row).every(key => ['id', 'name', 'responsive'].includes(key))) {
          play.interrupted = true;
          verified = undefined;
        } else {
          const places = placesFrom(rows, true), place = this.selectedWindow(run, places);
          const stateMode = /Current Studio Mode:\s*(\w+)/.exec(String(row.state))?.[1];
          if (row.responsive === false || !place.file || row.persistedToCloud !== false ||
            (row.file != null && row.file !== place.file && row.file !== basename(place.file)) ||
            (row.studio_id != null && row.studio_id !== run.windowId) ||
            (row.mode !== 'Play' && row.mode !== 'Edit') || (stateMode && stateMode !== row.mode)) throw changed;
          // A lost stop reply is not a reason to stop again. Only two new Edit observations
          // can confirm it ended. Do not follow an unsolicited mode change.
          const lostStop = finishing && run.stopSent && play.expected === 'Play' && row.mode === 'Edit';
          if (play.confirmed && row.mode !== play.expected && !lostStop) throw changed;
          if (lostStop || (row.mode === play.expected && (row.mode !== 'Play' || !/Available DataModels:/.test(String(row.state)) ||
            /Available DataModels:[^\n]*\bClient\b/.test(String(row.state))))) {
            if ((!play.interrupted && !lostStop) || verified === row.mode) {
              play.interrupted = false;
              play.confirmed = true;
              this.seen = { at: Date.now(), found: null, places };
              return place;
            }
            verified = row.mode;
          } else verified = undefined;
        }
      } catch (error) {
        play.replaced = true;
        throw error;
      }
      await sleep(Math.min(300, Math.max(0, end - Date.now())), undefined, { signal });
    }
    throw new Error('Studio did not confirm the same file and play mode in time. Check the test in Studio.');
  }

  private note({ summary, seen }: Run, name: string, args: Record<string, unknown>, answer: StudioAnswer): void {
    const picture = name === 'screen_capture' ? pictureIn(answer) : null;
    if (picture) {
      const view = String(args.datamodel_type);
      seen[summary.built || summary.scripts.length ? 'after' : 'before'].set(view, { view, picture, takenAt: new Date().toISOString() });
    }
    if (name === 'multi_edit' && typeof args.file_path === 'string' && !summary.scripts.includes(args.file_path)) summary.scripts.push(args.file_path.slice(0, 300));
    if (name === 'start_stop_play' && Object.values(args).includes(true)) summary.plays += 1;
  }

  /** Saves like Ctrl+S in Studio. A game from a file is written back there, and only this answer tells where the file lies. */
  private async save(place: FoundPlace, notes: string, timeout: number, beforeSend?: () => boolean): Promise<{ file: string | null; local: boolean }> {
    const answer = await this.connection().call('save_place', { studio_id: place.id, notes }, timeout, undefined, beforeSend);
    const parts = answer.content.map(part => part.text ?? ''), text = parts.join(' ');
    const status = /\b(Saved|NotNeeded|NeedsUserAction|Busy|Failed)\b/.exec(text)?.[1];
    if (answer.isError || status !== 'Saved' && status !== 'NotNeeded') throw new Error(parts[0]?.slice(0, 300) || 'unknown');
    const details = parts.map(part => { try { return JSON.parse(part) as Fields | null; } catch { return null; } }).find(value => value && typeof value === 'object') ?? {};
    return { file: typeof details.filePath === 'string' && details.filePath ? details.filePath : null, local: details.location === 'LocalFile' || place.key.startsWith('file:') };
  }

  private async saveBefore(run: Run): Promise<void> {
    const place = await this.window(run, true);
    const shared = claudeCommands(this.db, run.projectId).shared;
    const copy = shared && this.developmentFile(run.projectId, place.file);
    if (shared && !copy)
      throw new Error('No exclusive team write access for this online place. Save and select a separate local development copy in Studio before starting the card.');
    if (!place.saved) throw new Error('This game has never been saved, so nothing was changed. Say in your final message that the person has to save it once in Roblox Studio, at Roblox or as a file.');
    try {
      const { file, local } = await this.save(place, `Branchloom: vor „${run.title}“`, 60_000, () => {
        this.checkRun(run);
        return true;
      });
      // Only a save response carries the absolute location on some Studio versions.
      // Refuse the first agent edit if a same-named file came from another directory.
      if (copy && (!file || !isAbsolute(file) || this.developmentFile(run.projectId, file) !== copy))
        throw new Error('Studio did not confirm the project development copy');
      if (file) {
        run.summary.backup = this.copy(run.projectId, file);
        run.localPath = file;
      }
      else if (local) throw new Error('Studio did not say where the file of the game lies');
    } catch (error) {
      throw new Error(`Branchloom could not save the game before the first change (${said(error)}), so nothing was changed. Try again once. If it fails again, say in your final message that the person has to save the game in Roblox Studio.`);
    }
  }

  private copy(projectId: string, file: string): string {
    const folder = join(this.options.backups, projectId);
    mkdirSync(folder, { recursive: true });
    const path = join(folder, `${new Date().toISOString().replaceAll(/[:.]/g, '-')}${extname(file) || '.rbxl'}`);
    copyFileSync(file, path);
    for (const old of readdirSync(folder).sort().slice(0, -KEPT_COPIES)) rmSync(join(folder, old), { force: true });
    return path;
  }

  /** Ends a forgotten play test and saves what the run did. Studio is free afterwards in any case. */
  async finish(id: string, limit = 60_000): Promise<StudioSummary | null> {
    const run = this.run;
    if (run?.id !== id || run.over.signal.aborted) return null;
    run.over.abort();
    try {
      if (!await run.before?.then(() => true, () => false)) return null;
      try {
        if (run.localPlay) run.summary.playUnconfirmed = true;
        let place = await this.window(run, true, true, limit);
        delete run.summary.playUnconfirmed;
        const beforeSend = () => { this.checkRun(run, true); return true; };
        if (!place.edits) {
          run.summary.playing = true;
          const stop = run.summary.plays > 0 && !run.stopSent && (await this.connection().tools()).find(tool => tool.name === 'start_stop_play');
          if (!stop || !stop.inputSchema.properties || !('is_start' in stop.inputSchema.properties)) throw new Error('Stop unavailable.');
          run.summary.playUnconfirmed = true;
          place = await this.window(run, true, true, limit);
          if (place.edits) throw new Error('Play mode changed.');
          const answer = await this.connection().call('start_stop_play', { studio_id: place.id, is_start: false }, limit, undefined, beforeSend);
          if (answer.isError) throw new Error('Stop failed.');
          if (place.file) run.localPlay = { expected: 'Edit' };
          place = await this.window(run, true, true, limit);
          if (!place.edits) throw new Error('Edit mode unconfirmed.');
          delete run.summary.playUnconfirmed;
          run.summary.playing = false;
        }
        const saved = await this.save(place, `Branchloom: nach „${run.title}“`, limit, beforeSend);
        if (run.localPath && saved.file !== run.localPath) throw new Error('Studio did not confirm the same file.');
        run.summary.saved = true;
      } catch { /* The report says that the last state is not saved. */ }
      const { cardId, projectId, workspaceId, runId } = run, taken = shots(run.seen);
      try { if (cardId && taken) this.options.keep?.({ projectId, workspaceId, cardId, runId }, taken); } catch { /* A picture is an extra. */ }
      return run.summary;
    } finally {
      run.releaseWriter?.();
      this.run = null;
      this.rest();
      if (!this.disposed) this.options.onChange();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.run?.over.abort();
    this.run?.releaseWriter?.();
    for (const timer of [this.watching, this.idle]) if (timer) clearTimeout(timer);
    this.disconnect();
    if (services.get(this.db) === this) services.delete(this.db);
  }
}

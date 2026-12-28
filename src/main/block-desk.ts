import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { blockLimits, type BlockDraft, type BlockDraftCall, type BlockDraftFile, type BlockFileInput, type BlockFileView, type BlockGame, type BlockPlace, type BuildingBlock, type BuildingBlockDetails,
  type CardBlocks, type CardBlocksInput, type ChangeBlockInput, type SaveBlockAnswer, type SaveBlockInput, type UseBlockInput } from '../shared/building-blocks';
import { checkBlockFile } from './block-content';
import { blockFile, blockNamed, buildingBlock, buildingBlocks, cardBlocks, checkedWords, deleteBlock, giveBlock, renameBlock, saveBlock } from './building-blocks';
import { finishedWork, type FinishedWork } from './finished-work';
import { savedGame, takeGame, type DraftBytes } from './game-blocks';
import { createManualTeamCard, requireManualColumn } from './manual-card-column';
import type { RobloxStudio } from './roblox-studio';
import { studioImport, type DeviceExtensions } from './extensions';
import type { StudioStore } from './store';
import { TeamAdoptions } from './team-adoptions';
import type { TeamRemoteClient } from './team-remote-client';

const run = promisify(execFile);
export interface BlockDeskParts {
  store: StudioStore;
  remote: Pick<TeamRemoteClient, 'board' | 'createCard'>;
  studio: Pick<RobloxStudio, 'read'>;
  extensions: Pick<DeviceExtensions, 'studioGame'>;
  /** Asks the person in the window of the operating system. Null when nothing was chosen. */
  choose(kind: 'files' | 'folder', start: string | null): Promise<string[] | null>;
  /** The folder of a team project on this device. */
  checkout(place: Required<BlockPlace>): Promise<string | null>;
  boardChanged(projectId: string): void;
}
interface Draft extends Pick<BlockDraft, 'id' | 'name' | 'about' | 'from' | 'inGame' | 'more'> { place?: BlockPlace; root: string | null; files: Map<string, DraftBytes>; game: BlockGame | null }

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** What a project gets back by itself, and what belongs to one computer. */
const SKIPPED = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.idea', '.vs', '.cache', '.next', '.turbo', 'dist', 'build', 'out', 'target', 'coverage', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
/** Files that are looked at in one go. Everything stays in memory until the person saves or closes. */
const MOST_FILES = 500, MOST_BYTES = 100 * 1024 * 1024, SHOWN_TEXT = 200_000;
const slashes = (path: string) => path.split(sep).join('/');
const exists = (path: string) => lstat(path).then(() => true, () => false);
const words = (text: unknown) => typeof text === 'string' ? text.slice(0, 500) : '';
const git = async (cwd: string, ...args: string[]) => (await run('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'buffer', timeout: 10_000, windowsHide: true, maxBuffer: blockLimits.fileBytes + 1024,
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } })).stdout;
const within = (root: string, path: string) => { const way = relative(root, path); return way !== '' && !way.startsWith('..') && !isAbsolute(way); };

/** “Shop mit Warenkorb bauen” is a task, “Shop mit Warenkorb” is what came out of it. */
export function blockNameFrom(title: string): string {
  const plain = title.replace(/[\x00-\x1f\x7f„“”"]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:build|add|create|make|implement|develop|design)\s+(?:an?\s+|the\s+)?/i, '').replace(/^(?:ein(?:e[nrs]?)?|der|die|das|den)\s+/i, '')
    .replace(/\s+(?:(?:ein|zusammen|an|auf|um|hinzu)?(?:bauen|legen|setzen|fügen|richten)|erstellen|machen|entwickeln|programmieren|gestalten|umsetzen|verbessern|erweitern)[.!]?$/i, '');
  const cut = plain.length > blockLimits.name ? plain.slice(0, blockLimits.name).replace(/\s+\S*$/, '') : plain;
  return cut && cut[0]!.toLocaleUpperCase('de') + cut.slice(1);
}

function placeOf(place: unknown): BlockPlace | undefined {
  if (place === undefined) return undefined;
  const { projectId, team } = place as BlockPlace;
  if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
  return { projectId, ...(team && { team: { workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId } }) };
}

/** Collects the files of a building block, shows them, and saves what the person kept. Nothing leaves this device. */
export class BlockDesk {
  /** One window has one draft. Opening another one forgets it. */
  private draft: Draft | null = null;
  constructor(private readonly parts: BlockDeskParts) {}

  list(): BuildingBlock[] { return buildingBlocks(this.parts.store.db); }
  details(id: string): BuildingBlockDetails { return buildingBlock(this.parts.store.db, String(id)); }
  change(input: ChangeBlockInput): BuildingBlock[] {
    const { store } = this.parts;
    if (input?.action === 'rename') renameBlock(store.db, { id: String(input.id), name: input.name, about: input.about });
    else if (input?.action === 'delete') deleteBlock(store, String(input.id));
    else throw new Error('Diesen Baustein gibt es nicht mehr.');
    return this.list();
  }

  /** Null when the person closed the window of the operating system again. */
  async collect(call: BlockDraftCall): Promise<BlockDraft | null> {
    if (call?.action === 'open') return this.open(placeOf(call.place), call);
    if (call?.action === 'close') { if (this.draft?.id === call.draftId) this.draft = null; return null; }
    const draft = this.current(call?.draftId);
    if (call.action === 'refresh') return this.shown(draft);
    if (call.action === 'studio') {
      if (!draft.place) throw new Error('Für dieses Projekt ist kein Spiel in Roblox Studio gewählt.');
      const check = studioImport(this.parts.extensions, draft.place);
      const { files, game } = await this.parts.studio.read(draft.place.projectId, run => takeGame(code => { check(); return run(code); }));
      check();
      this.current(draft.id);
      // A second look takes the place of the first one, because both would name the same objects.
      for (const [path, { source }] of draft.files) if (source === 'game') draft.files.delete(path);
      for (const file of files) draft.files.set(file.path, file);
      draft.game = game;
      return this.shown(draft);
    }
    if (call.action !== 'files' && call.action !== 'folder') throw new Error('Diese Auswahl ist nicht mehr offen.');
    const chosen = await this.parts.choose(call.action, draft.root);
    if (!chosen?.length || this.draft !== draft) return null;
    await this.pick(draft, chosen);
    return this.shown(this.current(draft.id));
  }

  private current(id: unknown): Draft {
    if (!this.draft || this.draft.id !== id) throw new Error('Diese Auswahl ist nicht mehr offen.');
    return this.draft;
  }

  private shown({ id, name, about, from, files, game, inGame, more, place }: Draft): BlockDraft {
    const listed = [...files.values()].map(({ bytes, ...file }): BlockDraftFile => ({ ...file, size: bytes.length }));
    const studio = place && this.parts.extensions.studioGame(place)?.name || null;
    return { id, name, about, from, game, files: listed, studio, ...(studio && inGame && { inGame }), ...(more && { more }) };
  }

  private async open(place: BlockPlace | undefined, { cardId, title, project }: Extract<BlockDraftCall, { action: 'open' }>): Promise<BlockDraft> {
    const { store, checkout } = this.parts, own = place && !place.team ? store.project(place.projectId) : null;
    const root = own?.path ?? (place?.team ? await checkout(place as Required<BlockPlace>).catch(() => null) : null);
    const draft: Draft = { id: randomUUID(), name: '', about: '', from: own?.name ?? words(project), root, files: new Map(), game: null, ...(place && { place }) };
    this.draft = draft;
    if (cardId !== undefined && own) {
      const card = store.card(cardId);
      if (card.projectId !== own.id) throw new Error('Diese Karte gibt es nicht.');
      draft.name = blockNameFrom(card.title);
      const work = await finishedWork(store, cardId);
      if (!('missing' in work)) await this.takeWork(draft, own.path, work);
    } else if (cardId !== undefined && place?.team) {
      draft.name = blockNameFrom(words(title));
      await this.takeAdopted(draft, { workspaceId: place.team.workspaceId, projectId: place.projectId }, cardId);
    }
    if (cardId !== undefined && place && !draft.files.size) draft.inGame = true;
    return this.shown(draft);
  }

  /** The work as it is now. In the project later cards may have gone on with it, and that is what the person sees and likes. */
  private async takeWork(draft: Draft, project: string, { scope, root, base, head, open, files }: FinishedWork): Promise<void> {
    const joined = scope === 'project' || base !== head && !open && await git(project, 'merge-base', '--is-ancestor', head, 'HEAD').then(() => true, () => false);
    const top = (await git(project, 'rev-parse', '--show-toplevel').catch(() => Buffer.from(project))).toString('utf8').trim();
    const added = files.some(({ status }) => status === 'added');
    for (const { path, gitPath, status } of files) {
      if (status === 'deleted') continue;
      if (this.full(draft)) break;
      // A changed file mostly holds other parts of the project as well.
      const source = status === 'added' || !added ? 'new' : 'changed';
      const there = join(joined ? top : root, ...gitPath.split('/'));
      if (await exists(there)) { await this.take(draft, path, there, source); continue; }
      if (joined) continue;
      const bytes = await git(root, 'cat-file', '--filters', `${head}:${gitPath}`).catch(() => null);
      if (bytes) this.keep(draft, path, source, bytes);
    }
  }

  /** The files that results of this card brought into the folder of a team project here, as they are now. */
  private async takeAdopted(draft: Draft, scope: { workspaceId: string; projectId: string }, cardId: string): Promise<void> {
    const found = new Map<string, { status: string; root: string }>();
    for (const row of new TeamAdoptions(this.parts.store.db).of(scope)) {
      if (row.card_id !== cardId || row.state !== 'in') continue;
      const fields = (await git(row.root, 'diff', '--no-ext-diff', '--no-renames', '--name-status', '-z', row.adopted_before, row.adopted_after, '--').catch(() => Buffer.alloc(0))).toString('utf8').split('\0');
      for (let at = 0; at + 1 < fields.length; at += 2) {
        const path = fields[at + 1]!;
        // A later round of the card only changed what an earlier one had added.
        found.set(path, { root: row.root, status: fields[at] === 'M' && found.get(path)?.status === 'A' ? 'A' : fields[at]! });
      }
    }
    const added = [...found.values()].some(({ status }) => status === 'A');
    for (const [path, { status, root }] of [...found].sort(([a], [b]) => a < b ? -1 : 1)) {
      if (this.full(draft)) return;
      const file = join(root, ...path.split('/'));
      if (status !== 'D' && await exists(file)) await this.take(draft, path, file, status === 'A' || !added ? 'new' : 'changed');
    }
  }

  private full(draft: Draft): boolean {
    let bytes = 0;
    for (const file of draft.files.values()) bytes += file.bytes.length;
    if (draft.files.size < MOST_FILES && bytes < MOST_BYTES) return false;
    return draft.more = true;
  }

  private keep(draft: Draft, path: string, source: BlockDraftFile['source'], bytes: Buffer): void {
    const file: DraftBytes = { path, source, ...checkBlockFile(path, bytes) };
    draft.files.set(path, path.length > blockLimits.path ? { ...file, refused: 'too-large', bytes: Buffer.alloc(0) } : file);
  }
  private async take(draft: Draft, path: string, file: string, source: BlockDraftFile['source']): Promise<void> {
    const refuse = (refused: BlockDraftFile['refused']) => { draft.files.set(path, { path, source, kind: 'binary', refused, bytes: Buffer.alloc(0) }); };
    try {
      const info = await lstat(file);
      if (!info.isFile()) return refuse('link');
      // Its name already says that nobody has to look inside.
      const { refused } = checkBlockFile(path, Buffer.alloc(0));
      if (refused) return refuse(refused);
      if (info.size > blockLimits.fileBytes) return refuse('too-large');
      this.keep(draft, path, source, await readFile(file));
    } catch { refuse('gone'); }
  }

  /** Inside of the project a file keeps its place. From elsewhere it keeps the way below the folder it was chosen in. */
  private async pick(draft: Draft, chosen: string[]): Promise<void> {
    const project = draft.root ? await realpath(draft.root).catch(() => resolve(draft.root!)) : null;
    for (const picked of chosen) {
      const from = await realpath(picked).catch(() => resolve(picked)), info = await stat(from).catch(() => null);
      const inside = project !== null && (within(project, from) || from === project), base = inside ? project : dirname(from);
      if (!info?.isDirectory()) { if (this.full(draft)) return; await this.take(draft, slashes(relative(base, from)), from, 'picked'); continue; }
      for await (const file of filesIn(from)) {
        if (this.full(draft)) return;
        // Git still names files that were deleted.
        if (await exists(file)) await this.take(draft, slashes(relative(base, file)), file, 'picked');
      }
    }
  }

  file(input: BlockFileInput): BlockFileView {
    const path = String(input?.path), found = 'draftId' in input ? this.current(input.draftId).files.get(path) : blockFile(this.parts.store.db, String(input.blockId), path);
    if (!found || 'refused' in found && found.refused) throw new Error('Diese Datei lässt sich nicht zeigen.');
    if (found.kind === 'text') { const text = found.bytes.toString('utf8'); return { text: text.slice(0, SHOWN_TEXT), cut: text.length > SHOWN_TEXT }; }
    const type = found.kind === 'picture' && /\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i.exec(path)?.[1]?.toLowerCase().replace('jpg', 'jpeg').replace('ico', 'x-icon');
    return type ? { picture: `data:image/${type};base64,${found.bytes.toString('base64')}` } : { closed: true };
  }

  /** Exactly what was shown. A name that is already there comes back as a question. */
  save(input: SaveBlockInput): SaveBlockAnswer {
    const { store } = this.parts, draft = this.current(input?.draftId), said = checkedWords(input), paths = new Set(Array.isArray(input.paths) ? input.paths : []);
    const files = [...draft.files.values()].filter(({ path, refused }) => paths.has(path) && !refused);
    if (files.length !== paths.size) throw new Error('Diese Auswahl ist nicht mehr offen.');
    const taken = blockNamed(store.db, said.name);
    if (taken && taken.id !== input.replaces) return { taken };
    const saved = saveBlock(store, { ...said, from: draft.from, files, game: savedGame(draft.game, paths) }, taken?.id);
    this.draft = null;
    return { saved };
  }

  card({ cardId, workspaceId, text, change }: CardBlocksInput): CardBlocks {
    const { store } = this.parts, place = { cardId: String(cardId), ...(workspaceId && { workspaceId: String(workspaceId) }) }, said = typeof text === 'string' ? text.slice(0, 50_000) : '';
    if (!UUID.test(place.cardId)) throw new Error('Diese Karte gibt es nicht.');
    if (change) giveBlock(store, place, String(change.id), change.on);
    return cardBlocks(store, place, said);
  }

  /** A card that asks for this block. Its agent only starts when the person starts it. */
  async use(input: UseBlockInput): Promise<{ cardId: string }> {
    const { store, remote, boardChanged } = this.parts, place = placeOf(input)!, { name } = this.details(input.id), columnId = String(input.columnId);
    const title = String(input.title).trim(), description = String(input.description).trim();
    if (!title || title.length > 200 || !UUID.test(input.mutationId)) throw new Error(`Für „${name}“ ließ sich keine Karte anlegen.`);
    const { projectId, team } = place;
    if (team) {
      const { cardId } = await createManualTeamCard(remote, { ...team, projectId, columnId, title, mutationId: input.mutationId, details: { description, priority: 'none' } });
      giveBlock(store, { cardId, workspaceId: team.workspaceId }, input.id, true);
      return { cardId };
    }
    const cardId = store.db.transaction(() => {
      requireManualColumn(store, projectId, columnId);
      const { id } = store.createCard({ projectId, columnId, title, description });
      giveBlock(store, { cardId: id }, input.id, true);
      return id;
    }).immediate();
    boardChanged(projectId);
    return { cardId };
  }
}

/** Files below a folder as Git sees them. Without Git, everything but what a computer makes by itself. No link is followed. */
async function* filesIn(folder: string): AsyncGenerator<string> {
  const listed = await run('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'], { cwd: folder, encoding: 'utf8', timeout: 10_000, windowsHide: true,
    maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } }).then(({ stdout }) => [...new Set(stdout.split('\0').filter(Boolean))].sort(), () => null);
  if (listed?.length) { for (const path of listed) if (!path.split('/').some(part => part === 'node_modules')) yield join(folder, ...path.split('/')); return; }
  for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
    if (SKIPPED.has(entry.name)) continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) yield* filesIn(path); else yield path;
  }
}

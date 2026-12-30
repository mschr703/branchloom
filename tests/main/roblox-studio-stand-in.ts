import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import type { StudioCommand } from '../../src/main/roblox-studio-client';

/** Studio names a game from a file only by the name of the file. Where it lies (`path`) stands in the answer to saving. */
export interface StandInPlace { id: string; name?: string | null; placeId?: number; file?: string; path?: string; mode?: string; persistedToCloud?: boolean }
/** `shows`: how many games a fresh connection names in its first answers. */
/** `console` and `picture` (Base64) are what the test game shows. */
interface State { studios: StandInPlace[]; gameId?: string; save?: string; raw?: unknown; silent?: string[]; shows?: number[]; console?: string; picture?: string; calls: Array<{ name: string; arguments: Record<string, unknown> }>; starts: number }

/** Speaks like the connection of Roblox Studio, as recorded in December 2026, and writes down every call. No real Studio takes part. */
export function studioStandIn(studios: StandInPlace[] = [{ id: 'studio-1', name: 'Synthetic Garden', placeId: 4711, mode: 'Edit', persistedToCloud: true }]) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-studio-stand-in-'));
  // The stand-in lives in this folder. Under Windows it stays in use until the program has ended, and that needs the event loop.
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = join(root, 'state.json'), turn = join(root, 'turn'), script = join(root, 'studio.cjs');
  // The test and the stand-in both rewrite this file. Without taking turns, one reads it half written or undoes what the other just wrote.
  // The turn belongs to whoever could make the folder. It ends after a while, in case its owner is gone.
  const alone = <T>(work: () => T): T => {
    for (let tries = 0; tries < 20_000; tries++) { try { mkdirSync(turn); break; } catch { /* the other one is at it */ } }
    try { return work(); } finally { rmSync(turn, { recursive: true, force: true, maxRetries: 10 }); }
  };
  const load = () => JSON.parse(readFileSync(file, 'utf8')) as State, read = () => alone(load);
  const change = (next: Partial<State>) => alone(() => writeFileSync(file, JSON.stringify({ ...load(), ...next })));
  writeFileSync(file, JSON.stringify({ studios, calls: [], starts: 0 } satisfies State));
  writeFileSync(script, `const fs = require('node:fs'), file = ${JSON.stringify(file)}, turn = ${JSON.stringify(turn)};
const read = () => JSON.parse(fs.readFileSync(file, 'utf8')), write = state => fs.writeFileSync(file, JSON.stringify(state));
const alone = work => { for (let tries = 0; tries < 20000; tries++) { try { fs.mkdirSync(turn); break; } catch {} }
  try { return work(); } finally { fs.rmSync(turn, { recursive: true, force: true, maxRetries: 10 }); } };
alone(() => { const state = read(); state.starts++; write(state); });
const tool = (name, properties = {}, required = []) => ({ name, description: name + ' of the stand-in', inputSchema: { type: 'object',
  properties: { ...properties, ...(name !== 'list_roblox_studios' && { studio_id: { type: 'string' } }) }, required: [...required, ...(name !== 'list_roblox_studios' ? ['studio_id'] : [])] } });
const tools = [tool('list_roblox_studios'), tool('script_read', { target_file: { type: 'string' } }), tool('multi_edit', { file_path: { type: 'string' }, datamodel_type: { type: 'string' }, edits: { type: 'array' } }, ['file_path']),
  tool('execute_luau', { code: { type: 'string' }, datamodel_type: { type: 'string' } }), tool('start_stop_play', { is_start: { type: 'boolean' } }, ['is_start']), tool('get_console_output'),
  tool('save_place', { notes: { type: 'string' } }), tool('close_place'), tool('open_place'), tool('upload_image'), tool('something_new')];
let asked = 0;
function save(place, status) {
  const local = !place.placeId && !place.persistedToCloud;
  status ??= place.mode === 'Play' ? 'Busy' : local && !place.file ? 'NeedsUserAction' : 'Saved';
  const message = { Saved: local ? 'Saved to the local place file.' : 'Saved to Roblox.', NotNeeded: 'The place has no unsaved changes.', Busy: 'A playtest is running. Stop it before saving.',
    NeedsUserAction: 'This place was never saved. The user has to save it once.', Failed: 'The save failed.' }[status];
  return [status + ': ' + message, JSON.stringify({ message, status, location: local ? 'LocalFile' : 'Roblox', ...(/Saved|NotNeeded/.test(status) && place.path && { filePath: place.path }) })];
}
function call(name, args) {
  const state = read();
  if ((state.silent || []).includes(name)) return null;
  if (name !== 'list_roblox_studios') { state.calls.push({ name, arguments: args }); write(state); }
  if (name === 'list_roblox_studios') return state.raw ?? { studios: state.studios.slice(0, state.shows?.[asked++]).map(({ path, ...place }) => ({ state: place.mode === 'Play'
    ? '- Current Studio Mode: Play\\n- Available DataModels: Client, Server\\n- Focused DataModel in the viewport: Client' : '- Current Studio Mode: Edit\\n- Available DataModels: Edit\\n- Focused DataModel in the viewport: Edit', ...place })) };
  const place = state.studios.find(item => item.id === args.studio_id);
  if (!place) return { error: 'No Studio with this ID.' };
  if (args.fails) return { error: 'It stopped halfway.' };
  if (name === 'save_place') return save(place, state.save);
  if (name === 'start_stop_play') { place.mode = args.is_start ? 'Play' : 'Edit'; write(state); return args.is_start ? 'Game Started' : 'Game Stopped'; }
  if (name === 'get_console_output' && state.console !== undefined) return state.console;
  if (name === 'screen_capture' && (!args.datamodel_type || !args.capture_id)) return { error: 'Missing argument.' };
  if (name === 'screen_capture' && state.picture !== undefined) return [{ type: 'text', text: 'Captured the ' + args.datamodel_type + ' view.' }, { type: 'image', data: state.picture, mimeType: 'image/jpeg' }];
  if (name === 'execute_luau' && state.gameId && args.code.includes('game.GameId')) return state.gameId;
  return name + ' done in ' + place.name;
}
let rest = '';
process.stdin.on('data', data => { rest += data; let end; while ((end = rest.indexOf('\\n')) >= 0) {
  const line = rest.slice(0, end); rest = rest.slice(end + 1); if (!line.trim()) continue;
  const message = JSON.parse(line), say = result => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n');
  if (message.method === 'initialize') { process.stdout.write('Starting up, this line is no message.\\n'); say({ protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Stand-in', version: '1' } }); }
  else if (message.method === 'tools/list') say({ tools });
  else if (message.method === 'tools/call') { const answer = alone(() => call(message.params.name, message.params.arguments ?? {}));
    if (answer !== null) say({ content: (Array.isArray(answer) && ['save_place', 'screen_capture'].includes(message.params.name) ? answer : [answer]).map(part => part.type ? part : ({ type: 'text', text: typeof part === 'string' ? part : JSON.stringify(part) })), isError: Boolean(answer.error) }); }
} });
process.stdin.on('end', () => process.exit(0));
`);
  const command: StudioCommand = { executable: process.execPath, args: [script], cwd: root };
  return { root, command, read, change, calls: () => read().calls.map(({ name }) => name) };
}

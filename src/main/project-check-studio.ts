import { setTimeout as wait } from 'node:timers/promises';
import type { ProjectCheckObservation, ProjectCheckStep, ProjectCheckTarget } from '../shared/project-check';
import { findStudio, StudioClient, type StudioAnswer } from './roblox-studio-client';
import { studioCheckProbe } from './project-check-studio-probe';
import { reserveStudioWriter } from './studio-writer';

type Fields = Record<string, unknown>;
type Window = ProjectCheckTarget & { mode: 'Edit' | 'Play'; client: boolean };
const fields = (item: unknown): item is Fields => !!item && typeof item === 'object' && !Array.isArray(item);
const file = /^BranchloomQA-[\p{L}\p{N}_-]{1,120}\.rbxlx$/u;
const windowId = /^[a-zA-Z0-9_-]{1,128}$/;
const path = /^LocalPlayer\.PlayerGui(?:\.[A-Za-z_][A-Za-z_0-9]{0,79}){2,15}$/;
const changed = 'Das Studio-Fenster, die Testkopie oder der Spielmodus hat sich geändert. Wähle die lokale Testkopie erneut.';
const unknown = 'Die Spielprobe konnte nicht sicher geprüft werden. Prüfe die Verbindung zu Roblox Studio.';
const aborted = 'Die Spielprobe wurde angehalten.';
const untested = (detail: string): ProjectCheckObservation => ({ status: 'untested', detail });
class Unavailable extends Error {}
class ReplacedPlay extends Unavailable {}

function read(answer: StudioAnswer, limit = 4096) {
  if (answer.isError || answer.content.length !== 1) throw new Unavailable(unknown);
  const part = answer.content[0];
  if (part?.type !== 'text' || !part.text || part.text.length > limit) throw new Unavailable(unknown);
  return part.text.trim();
}

/** Require an explicit local file, not just a plausible display name. A duplicate in the same
 * inventory disqualifies both entries, even if the second one is not itself eligible. */
async function inventory(client: StudioClient, signal?: AbortSignal) {
  const data: unknown = JSON.parse(read(await client.call('list_roblox_studios', {}, 4000, signal), 128 * 1024));
  if (!fields(data) || !Array.isArray(data.studios) || data.studios.length > 100 || !data.studios.every(fields))
    throw new Unavailable(unknown);
  const all: Fields[] = data.studios;
  const windows: Window[] = [];
  for (const studio of all) {
    const { id, file: name, mode, state } = studio;
    if (typeof id !== 'string' || !windowId.test(id) || typeof name !== 'string' || !file.test(name) ||
      studio.name !== name || studio.responsive === false || studio.persistedToCloud !== false || (studio.filePath != null && studio.filePath !== name) ||
      ['placeId', 'place_id', 'universeId', 'universe_id', 'gameId', 'game_id'].some(k => studio[k] != null && studio[k] !== 0 && studio[k] !== '0') ||
      ['teamCreate', 'isTeamCreate', 'team_create'].some(k => studio[k] != null && studio[k] !== false) ||
      (mode !== 'Edit' && mode !== 'Play') || typeof state !== 'string' || /team\s*create/i.test(state) ||
      /Current Studio Mode:\s*(\w+)/.exec(state)?.[1] !== mode) continue;
    if (all.some(other => other !== studio && (other.id === id || [other.file, other.filePath, other.name].some(v =>
      typeof v === 'string' && v.split(/[\\/]/).at(-1)?.toLowerCase() === name.toLowerCase())))) continue;
    const available = /Available DataModels:\s*([^\r\n]+)/.exec(state)?.[1];
    if (mode === 'Edit' && available?.trim() !== 'Edit') continue;
    windows.push({ kind: 'studio', id, name, mode, client: !!available && /\bClient\b/.test(available) &&
      /Focused DataModel in the viewport:\s*Client\b/.test(state) });
  }
  return { windows, all };
}

/** StudioMCP discovers open windows asynchronously after connecting. Require the exact pair
 * twice before offering it or starting Play. A cached project selection alone is insufficient. */
async function stable(client: StudioClient, signal: AbortSignal) {
  const deadline = Date.now() + 6000;
  let previous: Window[] = [];
  do {
    const { windows } = await inventory(client, signal);
    const ready = windows.filter(window => window.mode === 'Edit' &&
      previous.some(other => other.mode === 'Edit' && other.id === window.id && other.name === window.name));
    if (ready.length || (windows.length && windows.every(w => w.mode === 'Play'))) return ready;
    previous = windows;
    await wait(350, undefined, { signal });
  } while (Date.now() < deadline);
  return [];
}

/** A successful Play/Stop command can precede the inventory change. Poll only that window,
 * without sending a second command. The exact window can disappear from the inventory
 * while switching. A new ID for the same file or a different file under that ID is not ours. */
async function settled(client: StudioClient, choice: ProjectCheckTarget, mode: Window['mode']) {
  const until = Date.now() + 10000;
  for (;;) {
    const { windows } = await inventory(client);
    if (windows.some(w => w.id === choice.id ? w.name !== choice.name : w.name.toLowerCase() === choice.name.toLowerCase()))
      throw new ReplacedPlay(changed);
    const window = windows.find(w => w.id === choice.id && w.name === choice.name);
    if (window?.mode === mode && (mode === 'Edit' || window.client)) return true;
    if (Date.now() >= until) return false;
    await wait(350);
  }
}

/** StudioMCP may keep the ID in its list but time out fetching the window details. This is
 * not a positive observation. Only a temporary blank row for that ID may be retried. */
function unavailableRow(rows: Fields[], target: ProjectCheckTarget) {
  const [row, duplicate] = rows.filter(r => r.id === target.id);
  if (!row || duplicate || row.responsive !== false || row.name !== target.name ||
    Object.keys(row).some(k => !['id', 'name', 'responsive'].includes(k))) return false;
  return !rows.some(other => other !== row && [other.name, other.file, other.filePath].some(value =>
    typeof value === 'string' && value.split(/[\\/]/).at(-1)?.toLowerCase() === target.name.toLowerCase()));
}

/** Re-establish identity twice after an incomplete inventory, without replaying input or Play. */
async function requirePlay(client: StudioClient, target: ProjectCheckTarget, signal?: AbortSignal) {
  const deadline = Date.now() + 6000;
  let interrupted = false, verified = false;
  do {
    signal?.throwIfAborted();
    const { all, windows } = await inventory(client, signal);
    const current = windows.find(w => w.id === target.id && w.name === target.name);
    if (current?.mode === 'Play') {
      if (!current.client && signal) throw new Unavailable(changed);
      if (!interrupted || verified) return interrupted;
      verified = true;
    } else {
      if (!unavailableRow(all, target)) throw new ReplacedPlay(changed);
      interrupted = true;
      verified = false;
    }
    await wait(300, undefined, { signal });
  } while (Date.now() < deadline);
  throw new Unavailable(unknown);
}

export async function listProjectCheckStudios(signal: AbortSignal): Promise<ProjectCheckTarget[]> {
  signal.throwIfAborted();
  const command = findStudio();
  if (typeof command === 'string') return [];
  const client = new StudioClient(command, 6000);
  try {
    return (await stable(client, signal)).map(({ kind, id, name }) => ({ kind, id, name }));
  } finally { client.close(); }
}

function validSteps(steps: readonly ProjectCheckStep[]) {
  let clicked = false;
  return steps.at(-1)?.action !== 'click' && Array.from(steps).every(step => {
    if (!step || Object.keys(step).some(k => !['action', 'target', 'expected'].includes(k))) return false;
    const { action, target, expected } = step;
    if (![target, expected].every(s => typeof s === 'string' && s === s.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s))
      || target.length > 120 || expected.length > 240) return false;
    if (action === 'text') return !!expected && expected !== '=';
    if (expected) return false;
    switch (action) {
      case 'click': clicked = true; return !!target;
      case 'visible': case 'visiblePart': return !!target;
      case 'camera': return target !== 'changed' || clicked;
      case 'standing': return !target;
      case 'seated': case 'moving': return true;
      default: return false;
    }
  });
}

function pose(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== 10 || !value.every(Number.isFinite) || value[9] < 1 || value[9] > 120 ||
    [value.slice(3, 6), value.slice(6, 9)].some(axis => Math.abs(Math.hypot(...axis) - 1) > 0.01))
    throw new Unavailable(unknown);
  return value;
}

function rotatedOrMoved(before: number[], now: number[]) {
  return now.some((value, i) => Math.abs(value - before[i]!) > (i < 3 ? 0.1 : i === 9 ? 0.5 : 0.02));
}

const outcomes: Record<Exclude<ProjectCheckStep['action'], 'page'>, [string, string]> = {
  click: ['Klick an die eindeutige sichtbare Schaltfläche gesendet.', 'Keine sichtbare, bedienbare Schaltfläche mit dieser Beschriftung oder diesem Namen gefunden.'],
  visible: ['Das Element war im Spiel sichtbar.', 'Das erwartete Element war im Spiel nicht sichtbar.'],
  text: ['Die sichtbare Anzeige enthielt den gesuchten Text.', 'Der gesuchte Text war in der Anzeige nicht sichtbar.'],
  seated: ['Die Figur saß auf dem geprüften Sitz.', 'Die Figur saß nicht wie erwartet.'],
  standing: ['Die Figur stand auf dem Boden.', 'Die Figur stand nicht auf dem Boden.'],
  camera: ['Die Spielkamera war verfügbar.', 'Die Kamera entsprach nicht der erwarteten Ansicht.'],
  moving: ['Bewegung gemessen.', 'Keine Ortsänderung um mindestens 0,1 Studs gemessen.'],
  visiblePart: ['Ein Teil lag mit freier Sichtlinie im Kamerabild.', 'Kein passender Teil mit freier Sichtlinie im Kamerabild gefunden.'],
};

// Only return fixed messages for the action being measured. A truncated search
// never provides a failure that can create a repair card.
function incompleteCheck(action: ProjectCheckStep['action'], reason: unknown): string {
  if (action === 'visiblePart') {
    if (reason === 'occluded') return 'Das Ziel wurde gefunden. Alle geprüften Sichtlinien waren verdeckt. Die Suche blieb unvollständig.';
    if (reason === 'outside') return 'Das Ziel wurde gefunden. Im sichtbaren Bildausschnitt ließ es sich nicht bestätigen. Die Suche blieb unvollständig.';
    if (reason === 'rays') return 'Die Sichtprüfung erreichte ihre Grenze von 64 Strahlen. Die Sichtbarkeit bleibt offen.';
    if (reason === 'layers') return 'Mehrere durchsichtige Flächen verhindern eine eindeutige Sichtprüfung.';
  }
  if (action === 'moving' && reason === 'motion') return 'Die Bewegung ließ sich in der begrenzten Suche nicht bestätigen.';
  if ((action === 'visiblePart' || action === 'moving') && reason === 'incomplete')
    return 'Die Suche endete vorzeitig. Ob das Ziel in der Szene fehlt, ist offen.';
  if ((action === 'text' || action === 'visible' || action === 'click') && reason === 'gui')
    return 'Die Spielanzeige ist für diese Prüfung zu groß.';
  return 'Die Szene oder die Anzeige ist für diese begrenzte Spielprobe zu groß.';
}

/** A click uses only a path resolved inside PlayerGui by the local probe. Never send text,
 * script fragments, input sequences or coordinates supplied by the plan to an input tool. */
async function check(client: StudioClient, target: ProjectCheckTarget, steps: ProjectCheckStep[],
  signal: AbortSignal, results: ProjectCheckObservation[], ensurePlaying: () => Promise<boolean>) {
  let before: number[] | undefined, age = 0;
  for (const step of steps) {
    if (step.action === 'page') throw new Unavailable(unknown);
    const { action } = step, script = studioCheckProbe(step), [pass, fail] = outcomes[action];
    const deadline = Date.now() + (results.length ? 4000 : 14000);
    for (;;) {
      await ensurePlaying();
      const sample: unknown = JSON.parse(read(await client.call('execute_luau', {
        studio_id: target.id, datamodel_type: 'Client', code: script, timeout: 4
      }, 6000, signal)));
      if (fields(sample) && (sample.state === 'foreign' || (typeof sample.age === 'number' && sample.age < age)))
        throw new ReplacedPlay(changed);
      if (!fields(sample) || typeof sample.age !== 'number' || !Number.isFinite(sample.age) ||
        !['hit', 'miss', 'loading', 'ambiguous', 'blocked', 'limit'].includes(String(sample.state))) throw new Unavailable(changed);
      age = sample.age;
      if (sample.state === 'limit') throw new Unavailable(incompleteCheck(action, sample.reason));
      if (sample.state === 'ambiguous' || sample.state === 'blocked')
        throw new Unavailable('Die Schaltfläche ist nicht eindeutig erreichbar. Prüfe ihren Namen und die sichtbaren Schaltflächen.');
      let hit = sample.state === 'hit', detail = pass;
      if (hit && action === 'text' && step.expected.startsWith('='))
        detail = 'Der vollständige sichtbare Text stimmte am angegebenen Ziel exakt überein.';
      if (hit && action === 'camera') {
        const now = pose(sample.camera);
        if (step.target === 'changed') {
          hit = !!before && rotatedOrMoved(before, now);
          detail = 'Die Spielkamera hat sich seit dem Klick messbar geändert.';
        }
      }
      if (hit && action === 'moving') {
        if (typeof sample.distance !== 'number' || !Number.isFinite(sample.distance) || sample.distance < 0.1) throw new Unavailable(unknown);
        detail = 'Bewegung um ' + sample.distance.toFixed(1) + ' Studs gemessen.';
      }
      if (hit && action === 'click') {
        before = pose(sample.camera);
        if (typeof sample.path !== 'string' || !path.test(sample.path)) throw new Unavailable(unknown);
        if (await ensurePlaying()) {
          // A button resolved before a timeout can move or disappear. Sample its path, age and pose again.
          if (Date.now() >= deadline) throw new Unavailable(changed);
          continue;
        }
        const receipt = read(await client.call('user_mouse_input', { studio_id: target.id, datamodel_type: 'Client',
          actions: [{ action: 'mouseButtonClick', mouse_button: 'left', instance_path: sample.path }] }, 6000, signal));
        if (!receipt || /error|fail|cannot|denied|unable|invalid|could not|not found|timeout/i.test(receipt))
          throw new Unavailable('Studio hat den Klick nicht bestätigt.');
        await wait(150, undefined, { signal });
      }
      if (hit) { results.push({ status: 'pass', detail }); break; }
      if (Date.now() >= deadline) {
        if (sample.state === 'loading') throw new Unavailable('Figur oder Kamera war noch nicht bereit.');
        const score = sample.score;
        const expected = step.expected.replace(/^=/, '');
        const unit = action === 'text' && /^\d{1,6} ([A-Za-z.]{1,16})$/.exec(expected)?.[1];
        const count = unit && typeof score === 'number' && Number.isInteger(score) &&
          score >= 0 && score <= 999999 && expected !== score + ' ' + unit;
        const missing = (action === 'visiblePart' || action === 'moving') && sample.state === 'miss' && sample.reason === 'missing';
        const mismatch = missing ? 'In der geladenen Szene wurde kein Teil oder Modell mit diesem Namen gefunden.' : fail;
        results.push({ status: 'fail', detail: count ? 'Erwartet waren ' + expected + ' Sichtbar waren ' + score + ' ' + unit : mismatch });
        return;
      }
      await wait(350, undefined, { signal });
    }
  }
  await ensurePlaying();
}

/** Only an acknowledged start creates a cleanup obligation. Abort may race the start reply,
 * so keep that one request alive and use a separate, bounded cleanup after interruption. */
export async function runStudioProjectCheck(target: ProjectCheckTarget, steps: readonly ProjectCheckStep[],
  signal: AbortSignal, writerDirectory: string): Promise<ProjectCheckObservation[]> {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 48) throw new Unavailable('Wähle 1 bis 48 Prüfschritte.');
  const results: ProjectCheckObservation[] = [];
  if (target?.kind !== 'studio' || typeof target.id !== 'string' || typeof target.name !== 'string' ||
    !windowId.test(target.id) || !file.test(target.name) || !validSteps(steps))
    return Array.from(steps, () => untested('Prüfe die ausgewählte lokale Testkopie und die Prüfschritte.'));
  const choice = { ...target }, plan = steps.map(step => ({ ...step })), active = AbortSignal.any([signal, AbortSignal.timeout(145000)]);
  let release: (() => void) | undefined, client: StudioClient | undefined;
  let started = false, switched = false, stopWarning = false;
  const same = (w: Window) => w.id === choice.id && w.name === choice.name;
  try {
    active.throwIfAborted();
    const command = findStudio();
    if (typeof command === 'string' || !writerDirectory) throw new Unavailable(unknown);
    try { release = reserveStudioWriter(writerDirectory, 'file:' + choice.name); }
    catch { throw new Unavailable('Die Testkopie ist bereits belegt oder konnte nicht reserviert werden.'); }
    const connection = client = new StudioClient(command, 6000);
    if (!(await stable(connection, active)).some(same)) throw new Unavailable(changed);
    active.throwIfAborted();
    const receipt = read(await connection.call('start_stop_play', { studio_id: choice.id, is_start: true }, 60000,
      undefined, () => !active.aborted));
    if (!/^Game Started[.!]?$/i.test(receipt)) throw new Unavailable('Studio hat den Spielstart nicht bestätigt. Prüfe den Spielmodus in Studio.');
    started = true;
    if (!await settled(connection, choice, 'Play')) throw new Unavailable(changed);
    const ensurePlaying = () => requirePlay(connection, choice, active);
    await check(connection, choice, plan, active, results, ensurePlaying);
  } catch (error) {
    if (error instanceof ReplacedPlay) switched = true;
    const detail = signal.aborted ? aborted : active.aborted ? 'Zeit für die Spielprobe abgelaufen.' :
      error instanceof Unavailable ? error.message : unknown;
    if (results.length === plan.length) results.pop();
    results.push(untested(detail));
  } finally {
    if (client && started) {
      try {
        if (switched) throw new Unavailable(changed);
        await requirePlay(client, choice);
        const stopped = read(await client.call('start_stop_play', { studio_id: choice.id, is_start: false }, 12000));
        stopWarning = !/^Game Stopped[.!]?$/i.test(stopped) || !await settled(client, choice, 'Edit');
      } catch { stopWarning = true; }
    }
    client?.close();
    release?.();
  }
  if (stopWarning || signal.aborted) {
    const last = results.at(-1)!;
    // Keep an observed mismatch for diagnosis, but never start repair while a stop is uncertain.
    last.status = 'untested';
    if (stopWarning) last.detail += ' Der Stopp ist unbestätigt. Prüfe die Testkopie in Studio.';
    else if (!last.detail.includes(aborted)) last.detail += ' ' + aborted;
  }
  while (results.length < plan.length) results.push(untested('Nach dem vorherigen Schritt angehalten.'));
  return results;
}

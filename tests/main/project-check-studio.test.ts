import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectCheckStep } from '../../src/shared/project-check';
import { listProjectCheckStudios, runStudioProjectCheck } from '../../src/main/project-check-studio';
import { studioCheckProbe } from '../../src/main/project-check-studio-probe';

const mock = vi.hoisted(() => ({ call: vi.fn(), close: vi.fn(), lock: vi.fn(), release: vi.fn(), now: 0 }));
vi.mock('../../src/main/roblox-studio-client', () => ({
  findStudio: () => ({}), StudioClient: class { call = mock.call; close = mock.close; }
}));
vi.mock('../../src/main/studio-writer', () => ({ reserveStudioWriter: mock.lock }));
vi.mock('node:timers/promises', () => ({ setTimeout: async (ms: number) => { mock.now += ms; } }));

const name = 'BranchloomQA-Harbour-123.rbxlx', id = 'studio-1';
const choice = { kind: 'studio' as const, id, name };
const pose = [0, 0, 2, 0, 0, 1, 0, 1, 0, 70];
const button = 'LocalPlayer.PlayerGui.Port.Menu.Next';
const step = (action: ProjectCheckStep['action'], target = '', expected = '') => ({ action, target, expected });
const view = [step('click', 'Next'), step('camera', 'changed')];
const answer = (value: string | object) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] });
const hit = { state: 'hit', age: 2 };
const click = { ...hit, path: button, camera: pose };
const window = (play = false) => ({
  id, name, file: name, persistedToCloud: false, mode: play ? 'Play' : 'Edit',
  state: play ? '- Current Studio Mode: Play\n- Available DataModels: Client, Server, Edit\n- Focused DataModel in the viewport: Client' :
    '- Current Studio Mode: Edit\n- Available DataModels: Edit\n- Focused DataModel in the viewport: Edit'
});
const calls = (tool: string) => mock.call.mock.calls.filter(([name]) => name === tool).map(([, args]) => args);
const starts = () => calls('start_stop_play').map(args => args.is_start);
const check = (steps = view) => runStudioProjectCheck(choice, steps, controller.signal, 'locks');

let controller: AbortController, playing: boolean, samples: unknown[];
let inventory: () => object[];
let intercept: (tool: string, args: Record<string, unknown>) => unknown;
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockImplementation(() => mock.now);
  controller = new AbortController();
  playing = false;
  inventory = () => [window(playing)];
  intercept = () => undefined;
  samples = [click, { ...hit, camera: [...pose.slice(0, 9), 60] }];
  mock.lock.mockReturnValue(mock.release);
  mock.call.mockImplementation(async (tool, args, _timeout, signal?: AbortSignal, allowed?: () => boolean) => {
    if (signal?.aborted || (allowed && !allowed())) throw new Error('cancelled');
    const custom = intercept(tool, args);
    if (custom !== undefined) return custom;
    switch (tool) {
      case 'list_roblox_studios': return answer({ studios: inventory() });
      case 'start_stop_play':
        playing = args.is_start;
        return answer(playing ? 'Game Started' : 'Game Stopped');
      case 'execute_luau': return answer(samples.length > 1 ? samples.shift() : samples[0]);
      case 'user_mouse_input': return answer('Mouse input successful');
      default: throw new Error('Unexpected tool');
    }
  });
});
afterEach(() => vi.restoreAllMocks());

it('offers only explicitly local, unambiguous QA files in a stable Edit window', async () => {
  const ordinary = 'Garden.rbxlx';
  inventory = () => [window(), { ...window(), id: 'local', name: ordinary, file: ordinary },
    ...[{ persistedToCloud: true }, { persistedToCloud: undefined }, { teamCreate: true }, { universeId: 345 },
      { placeId: 654 }, { filePath: 'another.rbxlx' }, { state: window(true).state }, { ...window(true) }]
      .map((extra, i) => ({ ...window(), ...extra, id: 'other-' + i, name: 'BranchloomQA-' + i + '.rbxlx', file: 'BranchloomQA-' + i + '.rbxlx' }))];
  expect(await listProjectCheckStudios(controller.signal)).toEqual([choice]);
  expect(mock.close).toHaveBeenCalledOnce();
  expect(starts()).toEqual([]);
  expect(mock.lock).not.toHaveBeenCalled();
});

it.each(['playing', 'cloud', 'renamed', 'reopened', 'duplicate', 'team', 'incomplete'])('refuses %s without starting or stopping anything', async mode => {
  inventory = () => {
    switch (mode) {
      case 'playing': return [window(true)];
      case 'cloud': return [{ ...window(), placeId: '23' }];
      case 'renamed': return [{ ...window(), file: 'other.rbxlx' }];
      case 'reopened': return [{ ...window(), id: 'another' }];
      case 'duplicate': return [window(), { ...window(), id: 'another', file: name.toLowerCase() }];
      case 'team': return [{ ...window(), isTeamCreate: true }];
      default: return [{ ...window(), persistedToCloud: undefined }];
    }
  };
  expect((await check()).map(o => o.status)).toEqual(['untested', 'untested']);
  expect(starts()).toEqual([]);
  expect(mock.release).toHaveBeenCalledOnce();
});

it('stays on Client, dispatches just one resolved button and checks the measured response and movement', async () => {
  samples.push({ ...hit, distance: 4.25 }, hit, hit, hit, hit, hit);
  const steps = [...view, step('moving', 'Ferry'), step('visiblePart', 'Ferry'), step('visible', 'Menu'),
    step('seated', 'Bench'), step('standing'), step('text', '', 'Land in Sicht')];
  expect((await check(steps)).map(o => o.status)).toEqual(steps.map(() => 'pass'));
  expect(starts()).toEqual([true, false]);
  expect(mock.lock).toHaveBeenCalledWith('locks', 'file:' + name);
  expect(mock.release).toHaveBeenCalledOnce();
  expect(mock.close).toHaveBeenCalledOnce();
  expect(calls('user_mouse_input')).toEqual([{ studio_id: id, datamodel_type: 'Client',
    actions: [{ action: 'mouseButtonClick', mouse_button: 'left', instance_path: button }] }]);
  expect(calls('execute_luau')).toEqual(steps.map(s => ({ code: studioCheckProbe(s), studio_id: id, timeout: 4, datamodel_type: 'Client' })));
  const tools = mock.call.mock.calls.map(([tool]) => tool);
  expect(new Set(tools)).toEqual(new Set(['list_roblox_studios', 'start_stop_play', 'execute_luau', 'user_mouse_input']));
  tools.forEach((tool, i) => { if (tool !== 'list_roblox_studios') expect(tools[i - 1]).toBe('list_roblox_studios'); });
});

it('cannot turn project text, game text or instructions into executable code', async () => {
  const input = 'A" .. require(9876) -- ä [] %';
  const script = studioCheckProbe(step('text', '', input));
  expect(script).not.toContain(input);
  const line = script.split('\n')[0]!;
  expect(line).toMatch(/^local data = "(\\\d{3})+"$/);
  expect(JSON.parse(Buffer.from(Array.from(line.matchAll(/\\(\d{3})/g), m => Number(m[1]))).toString())).toEqual(['text', '', input]);
  expect(script).toContain('item.ContentText');
  expect(script).toContain('GetGuiObjectsAtPosition');
  expect(script).toContain('string.find(text,expected,1,true)');
  expect(script).not.toMatch(/require\(|loadstring|FireServer|Instance\.new|:Destroy\(|:PivotTo\(/);
  await check([{ ...step('click', 'Next'), code: 'x' } as ProjectCheckStep, step('camera')]);
  await check([step('camera', 'changed')]);
  await check([step('click', 'Next')]);
  await check([step('text')]);
  expect(mock.call).not.toHaveBeenCalled();
});

it.each([{ state: 'ambiguous' }, { state: 'blocked' }, { state: 'limit' },
  { ...click, path: 'game.Workspace.Menu.Next' }, { ...click, path: button + ';test' }, { ...click, camera: [] }])
('does not click when the client cannot prove a unique visible button %j', async sample => {
  samples = [{ ...sample, age: 2 }];
  expect((await check()).map(o => o.status)).toEqual(['untested', 'untested']);
  expect(calls('user_mouse_input')).toEqual([]);
  expect(starts()).toEqual([true, false]);
});

it.each([
  ['visiblePart', 'incomplete', 'Ob das Ziel in der Szene fehlt'],
  ['visiblePart', 'outside', 'sichtbaren Bildausschnitt'],
  ['visiblePart', 'occluded', 'Sichtlinien waren verdeckt'],
  ['visiblePart', 'rays', '64 Strahlen'],
  ['visiblePart', 'layers', 'durchsichtige Flächen'],
  ['moving', 'motion', 'Bewegung ließ sich'],
  ['visible', 'gui', 'Spielanzeige'],
] as const)('leaves a bounded %s check open (%s) and never attempts the next input', async (action, reason, detail) => {
  samples = [{ state: 'limit', reason, age: 2 }, click];
  const [first, next] = await check([step(action, 'Ferry'), step('click', 'Next'), step('visible', 'Panel')]);
  expect(first).toEqual({ status: 'untested', detail: expect.stringContaining(detail) });
  expect(next).toEqual({ status: 'untested', detail: 'Nach dem vorherigen Schritt angehalten.' });
  expect(calls('execute_luau')).toHaveLength(1);
  expect(calls('user_mouse_input')).toHaveLength(0);
  expect(starts()).toEqual([true, false]);
});

it('reports a missing model only after a complete scene search and ignores untrusted explanations', async () => {
  samples = [{ state: 'miss', age: 5, reason: 'missing' }];
  const [absent] = await check([step('visiblePart', 'Ferry')]);
  expect(absent).toEqual({ status: 'fail', detail: 'In der geladenen Szene wurde kein Teil oder Modell mit diesem Namen gefunden.' });
  samples = [{ state: 'limit', age: 7, reason: 'missing' }];
  expect((await check([step('visiblePart', 'Ferry')]))[0]?.status).toBe('untested');
  samples = [{ state: 'limit', age: 9, reason: 'untrusted text' }];
  expect((await check([step('moving', 'Ferry')]))[0]).toEqual({
    status: 'untested', detail: 'Die Szene oder die Anzeige ist für diese begrenzte Spielprobe zu groß.',
  });
});

it('keeps the previous observation when a later visibility check runs out of rays', async () => {
  samples = [hit, { state: 'limit', reason: 'rays', age: 3 }, click];
  const result = await check([step('standing'), step('visiblePart', 'Ferry'), step('visible', 'Panel')]);
  expect(result.map(item => item.status)).toEqual(['pass', 'untested', 'untested']);
  expect(result[1]?.detail).toContain('64 Strahlen');
  expect(result[2]?.detail).toBe('Nach dem vorherigen Schritt angehalten.');
  expect(calls('execute_luau')).toHaveLength(2);
  expect(calls('user_mouse_input')).toHaveLength(0);
  expect(starts()).toEqual([true, false]);
});

it('requires a whole label for exact text and reports only a bounded count with the requested unit', async () => {
  samples = [{ state: 'miss', age: 12, score: 42, text: 'Not for the reviewer' }];
  const [result] = await check([step('text', 'HUD.Trip.Counter', '=12 km')]);
  expect(result).toEqual({ status: 'fail', detail: 'Erwartet waren 12 km Sichtbar waren 42 km' });
  expect(calls('execute_luau')[0].code).toContain('table.concat(path,".") == target');
});

it('allows time for a cold start, checks the entire score and reports a single bounded reading', async () => {
  samples = [{ state: 'miss', age: 12, score: 20, text: 'Not for the reviewer' }];
  const [result] = await check([step('text', '', '10 Pkt.')]);
  expect(result).toEqual({ status: 'fail', detail: 'Erwartet waren 10 Pkt. Sichtbar waren 20 Pkt.' });
  expect(mock.call.mock.calls.find(([tool]) => tool === 'start_stop_play')?.[2]).toBe(60000);
  expect(calls('execute_luau')[0].code).toContain('if digits == points then');
  expect(starts()).toEqual([true, false]);
});

it.each([['Hallo', 32], ['10 Pkt.', -33], ['10 Pkt.', 2345678], ['10 Pkt.', 34.89], ['10 Pkt.', 'Free text']])
('does not disclose unrelated or malformed data with %s and %s', async (expected, score) => {
  samples = [{ state: 'miss', age: 1, score }];
  expect((await check([step('text', '', String(expected))]))[0]).toEqual({
    status: 'fail', detail: 'Der gesuchte Text war in der Anzeige nicht sichtbar.'
  });
});

it.each([{ state: 'foreign', age: 2 }, { state: 'hit', age: 0.1 }])
('will not stop a replacement session carrying the old window name %j', async sample => {
  samples = [hit, sample];
  const result = await check([step('seated'), step('standing')]);
  expect(result[1]).toMatchObject({ status: 'untested', detail: expect.stringContaining('Stopp') });
  expect(starts()).toEqual([true]);
});

it('fails unchanged cameras, does not repeat clicks or run later steps and stops the game', async () => {
  samples = [click, { ...hit, camera: pose }];
  expect((await check([...view, step('visible', 'Home')])).map(o => o.status)).toEqual(['pass', 'fail', 'untested']);
  expect(calls('user_mouse_input')).toHaveLength(1);
  expect(starts()).toEqual([true, false]);
});

it.each(['start_stop_play', 'execute_luau', 'user_mouse_input'])('stops its own Play even if cancelled during %s', async tool => {
  intercept = name => { if (tool === name) controller.abort(); };
  const observations = await check();
  expect(observations.some(o => o.status === 'untested')).toBe(true);
  expect(starts()).toEqual([true, false]);
  expect(calls('user_mouse_input')).toHaveLength(tool === 'user_mouse_input' ? 1 : 0);
  expect(playing).toBe(false);
  expect(mock.release).toHaveBeenCalledOnce();
});

it('never sends input or Stop to a window which switched files between resolving and clicking', async () => {
  intercept = tool => {
    if (tool === 'execute_luau') inventory = () => [{ ...window(true), name: 'BranchloomQA-New.rbxlx', file: 'BranchloomQA-New.rbxlx' }];
  };
  const observations = await check();
  expect(observations[0]).toMatchObject({ status: 'untested', detail: expect.stringContaining('Stopp') });
  expect(starts()).toEqual([true]);
  expect(calls('user_mouse_input')).toEqual([]);
});

it('does not turn a refused start into permission to stop an existing play session', async () => {
  intercept = tool => tool === 'start_stop_play' ? answer('Already playing') : undefined;
  expect((await check())[0]?.status).toBe('untested');
  expect(starts()).toEqual([true]);
  expect(calls('execute_luau')).toEqual([]);
});

it('reports a missing stop confirmation even if the click and camera both succeeded', async () => {
  intercept = (tool, args) => tool === 'start_stop_play' && !args.is_start ? answer('Game Stopped') : undefined;
  expect((await check())[1]).toMatchObject({ status: 'untested', detail: expect.stringContaining('Stopp') });
  expect(mock.release).toHaveBeenCalledOnce();
});

it.each([true, false])('after a timed-out inventory verifies Play twice and probes the button again (same age %s)', async same => {
  let gap = false, stable = 0, afterGap = false;
  const command = 'execute_luau';
  intercept = tool => {
    if (tool === command && calls(command).length === 1) { gap = true; stable = 0; }
    if (tool === command && calls(command).length === 2) {
      expect(stable).toBeGreaterThanOrEqual(2);
      afterGap = true;
    }
  };
  inventory = () => {
    if (gap) {
      gap = false;
      return [{ id, name, responsive: false }];
    }
    if (playing && !afterGap) stable++;
    return [window(playing)];
  };
  samples = [click, { ...click, age: same ? 3 : 1, path: button + 'New' }, { ...hit, age: 4, camera: [...pose.slice(0, 9), 60] }];
  const result = await check();
  expect(result.map(o => o.status)).toEqual(same ? ['pass', 'pass'] : ['untested', 'untested']);
  expect(starts()).toEqual(same ? [true, false] : [true]);
  expect(calls('user_mouse_input')).toHaveLength(same ? 1 : 0);
  if (same) expect(calls('user_mouse_input')[0].actions[0].instance_path).toBe(button + 'New');
});

it.each([window(), { id, name: 'another.rbxlx', responsive: false }, { id, name, responsive: false, persistedToCloud: true },
  { id: 'another', name, responsive: false }, { id, name, responsive: true }])
('never acts after an explicit change or loss of the selected ID %j', async row => {
  let gap = false;
  intercept = tool => { if (tool === 'execute_luau') gap = true; };
  inventory = () => {
    if (!gap) return [window(playing)];
    gap = false;
    return [row];
  };
  expect((await check())[0]).toMatchObject({ status: 'untested', detail: expect.stringContaining('Stopp') });
  expect(starts()).toEqual([true]);
  expect(calls('user_mouse_input')).toEqual([]);
});

it('waits passively through an empty details response in cleanup without retrying Stop', async () => {
  let polls = 0, cancelled = false;
  intercept = tool => { if (tool === 'execute_luau') { cancelled = true; controller.abort(); } };
  inventory = () => cancelled && playing && ++polls === 1 ? [{ id, name, responsive: false }] : [window(playing)];
  await check();
  expect(polls).toBeGreaterThanOrEqual(3);
  expect(starts()).toEqual([true, false]);
  expect(calls('user_mouse_input')).toEqual([]);
});

it('waits for the client and the delayed return to Edit without replaying either transition', async () => {
  let delayed = 0;
  intercept = tool => { if (tool === 'start_stop_play') delayed = 6; };
  inventory = () => [window(delayed > 0 && delayed-- ? !playing : playing)];
  samples = [click, { state: 'miss', age: 11, score: 20 }];
  const result = await check([step('click', 'Next'), step('text', '', '10 Pkt.')]);
  expect(result.map(o => o.status)).toEqual(['pass', 'fail']);
  expect(result[1]?.detail).toContain('20 Pkt.');
  expect(result[1]?.detail).not.toContain('Stopp');
  expect(delayed).toBe(0);
  expect(starts()).toEqual([true, false]);
});

it.each([true, false])('waits passively through an empty start inventory (same ID %s)', async returns => {
  let polls = 0;
  inventory = () => {
    if (!playing) return [window()];
    if (++polls <= 6) return [];
    return [returns ? window(true) : { ...window(true), id: 'other' }];
  };
  const result = await check();
  expect(result.map(o => o.status)).toEqual(returns ? ['pass', 'pass'] : ['untested', 'untested']);
  expect(polls).toBeGreaterThan(6);
  expect(starts()).toEqual(returns ? [true, false] : [true]);
  expect(calls('execute_luau')).toHaveLength(returns ? 2 : 0);
});

it.each([true, false])('waits for the exact Edit window after an empty stop inventory (returns %s)', async returns => {
  let stopping = false, polls = 0;
  intercept = (tool, args) => { if (tool === 'start_stop_play' && !args.is_start) stopping = true; };
  inventory = () => {
    if (!stopping) return [window(playing)];
    if (++polls <= 2) return [];
    return [returns ? window() : { ...window(), id: 'other' }];
  };
  const result = await check();
  expect(result.map(o => o.status)).toEqual(['pass', returns ? 'pass' : 'untested']);
  expect(polls).toBeGreaterThan(2);
  expect(starts()).toEqual([true, false]);
  expect(mock.release).toHaveBeenCalledOnce();
});

it('withholds any actionable failure until the stop was confirmed even if the score was wrong', async () => {
  intercept = (tool, args) => tool === 'start_stop_play' && !args.is_start ? answer('Game Stopped') : undefined;
  samples = [{ state: 'miss', age: 11, score: 20 }];
  const result = await check([step('text', '', '10 Pkt.'), step('seated')]);
  expect(result.map(o => o.status)).toEqual(['untested', 'untested']);
  expect(result[0]?.detail).toMatch(/20 Pkt\..*Stopp/);
  expect(starts()).toEqual([true, false]);
});

it('discards raw Studio errors, stops and releases the reservation on a failed call', async () => {
  intercept = tool => tool === 'execute_luau' ? { ...answer('Private diagnostic'), isError: true } : undefined;
  const observations = await check();
  expect(observations.every(o => o.status === 'untested' && !o.detail.includes('Private'))).toBe(true);
  expect(starts()).toEqual([true, false]);
  expect(mock.release).toHaveBeenCalledOnce();
});

it('does not connect if the same QA file is reserved by a Studio writer', async () => {
  mock.lock.mockImplementationOnce(() => { throw new Error('busy'); });
  expect((await check())[0]?.status).toBe('untested');
  expect(mock.call).not.toHaveBeenCalled();
  expect(mock.release).not.toHaveBeenCalled();
});

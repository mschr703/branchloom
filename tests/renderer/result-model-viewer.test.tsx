// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ResultModelViewer } from '../../src/renderer/components/ResultModelViewer';
import type { ResultModel } from '../../src/shared/result-models';

const create = vi.hoisted(() => vi.fn());
vi.mock('../../src/renderer/components/result-model-scene', () => ({ createModelScene: create }));

const studio: ResultModel = { source: 'studio', id: 'studio:shape', name: 'Shape', revision: 'abc', skipped: 2,
  data: { kind: 'parts', parts: [{ shape: 'Block', cf: [], size: [], color: [], transparency: 0 }] } };
const project: ResultModel = { source: 'project', id: 'project:Folder/Triangle.glb', name: 'Folder/Triangle',
  revision: 'def', skipped: 0, data: { kind: 'glb', bytes: new Uint8Array() } };

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const scene = { select: vi.fn().mockResolvedValue(undefined), update: vi.fn(), dispose: vi.fn() };
  create.mockReset().mockReturnValue(scene);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const render = (active = true, models = [studio, project], draft = false, opener?: HTMLButtonElement) => act(async () => {
    root.render(<ResultModelViewer models={models} draft={draft} active={active} opener={{ current: opener ?? null }} language="de" />);
  });
  const node = (selector: string) => host.querySelector<HTMLElement>('.result-model-' + selector)!;
  const click = (selector: string) => act(async () => node(selector).click());
  const key = (key: string, shiftKey = false) => act(async () => {
    node('canvas').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, shiftKey }));
  });
  return { host, scene, render, click, node, key };
}

it('views block drafts from their negative Z side on open, front and reset, preserving other formats', async () => {
  const { render, scene, key } = setup();
  const figure = { ...studio, source: 'project' as const, draftFile: 'pose.json', id: 'project:pose.json#1' };
  await render(true, [figure], true);
  expect(Math.cos(create.mock.lastCall![2].yaw)).toBeLessThan(0);
  await key('1');
  expect(scene.update.mock.lastCall![0]).toMatchObject({ yaw: Math.PI, pitch: 0 });
  await key('0');
  expect(Math.cos(scene.update.mock.lastCall![0].yaw)).toBeLessThan(0);
  await render(true, [{ ...project, draftFile: 'Triangle.glb' }], true);
  await key('1');
  expect(scene.update.mock.lastCall![0]).toMatchObject({ yaw: 0, pitch: 0 });
});

it.each(['pointer', 'keyboard', 'away'])('reveals the requested draft only if focus stayed on its opener (%s)', async how => {
  const { render, node, scene } = setup();
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  onTestFinished(() => opener.remove());
  opener.focus();
  vi.spyOn(opener, 'matches').mockImplementation(selector => selector === ':focus-visible' && how === 'keyboard');
  const parse = Promise.withResolvers<void>();
  scene.select.mockReturnValueOnce(parse.promise);
  await render(true, [project], true, opener);
  const reveal = vi.fn();
  node('viewer').scrollIntoView = reveal;
  if (how === 'away') opener.blur();
  await act(async () => parse.resolve());
  const calls = how === 'away' ? 0 : 1;
  expect(reveal).toHaveBeenCalledTimes(calls);
  expect(document.activeElement).toBe(how === 'keyboard' ? node('canvas') : how === 'pointer' ? opener : document.body);
  opener.focus();
  await render(true, [{ ...project, revision: 'next' }], true, opener);
  expect(document.activeElement).toBe(opener);
  expect(reveal).toHaveBeenCalledTimes(calls);
});

it('returns focus to the model list when 3D is unavailable', async () => {
  const { render, node, click } = setup();
  create.mockImplementation(() => { throw Error('No WebGL'); });
  await render();
  await click('handle');
  await click('item[title="Folder/Triangle"]');
  expect(document.activeElement).toBe(node('handle'));
  expect(node('status').textContent).toContain('WebGL 2');
});

it('keeps the model list closed and inert by default, labels the source and restores the camera after a tab switch', async () => {
  const { render, node, scene, click, key } = setup();
  await render(false);
  expect(create).not.toHaveBeenCalled();
  await render();
  expect(scene.select).toHaveBeenCalledWith(studio.data);
  expect(node('folder').hasAttribute('inert')).toBe(true);
  expect(node('source').textContent).toContain('1 Teil');
  expect(node('skipped').textContent).toContain('2');
  await click('handle');
  expect(node('folder').hasAttribute('inert')).toBe(false);
  await key('Escape');
  expect(document.activeElement).toBe(node('handle'));
  await click('handle');
  await click('item[title="Folder/Triangle"]');
  expect(node('folder').hasAttribute('inert')).toBe(true);
  expect(node('name').textContent).toBe('Triangle');
  expect(node('source').textContent).toContain('Projekt / Folder');
  expect(scene.select).toHaveBeenLastCalledWith(project.data);
  expect(create).toHaveBeenCalledOnce();
  await key('+');
  await key('w');
  await key('ArrowRight', true);
  expect(scene.update.mock.lastCall![0]).toMatchObject({ wire: true, zoom: 1.2, x: expect.any(Number) });
  expect(scene.update.mock.lastCall![0].x).not.toBe(0);
  await render(false);
  expect(scene.dispose).toHaveBeenCalledOnce();
  await render(true);
  expect(node('name').textContent).toBe('Triangle');
  expect(node('zoom span').textContent).toBe('120 %');
  expect(create.mock.lastCall![2]).toMatchObject({ wire: true, zoom: 1.2 });
  await key('1');
  expect(scene.update.mock.lastCall![0]).toMatchObject({ zoom: 1, yaw: 0, pitch: 0, x: 0, y: 0 });
  await key('0');
  expect(scene.update.mock.lastCall![0].yaw).toBeGreaterThan(0);
  await render(true, []);
  expect(scene.dispose).toHaveBeenCalledTimes(2);
  expect(node('viewer')).toBeNull();
});

it('ignores a stale parse and reloads a changed revision only once', async () => {
  const { render, scene, node } = setup();
  const old = Promise.withResolvers<void>();
  scene.select.mockReturnValueOnce(old.promise);
  await render();
  expect(node('status')).toBeTruthy();
  await render(true, [{ ...studio, revision: 'new' }]);
  await render(true, [{ ...studio, revision: 'new' }]);
  expect(scene.select).toHaveBeenCalledTimes(2);
  await act(async () => old.reject(Error()));
  expect(node('status')).toBeNull();
});

it('shows a WebGL failure, offers retry, and keeps other models accessible when parsing fails', async () => {
  const { render, node, click, scene } = setup();
  create.mockImplementationOnce(() => { throw Error(); });
  await render();
  expect(node('status').textContent).toContain('WebGL 2');
  scene.select.mockRejectedValueOnce(Error());
  await click('status button');
  expect(node('status').textContent).toContain('Modell konnte nicht');
  await click('handle');
  await click('item[title="Folder/Triangle"]');
  expect(node('status')).toBeNull();
});

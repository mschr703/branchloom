// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { StudioAPI } from '../../src/shared/types';

vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
    MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState, NodeChangeset, useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: ({ children, onInit, onPaneClick }: { children: React.ReactNode; onInit: (api: unknown) => void; onPaneClick: (event: unknown) => void }) => {
      React.useEffect(() => { onInit({
        fitView: async () => true, getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: async () => true,
        getInternalNode: () => ({ measured: { width: 220, height: 90 } }), getNode: (id: string) => ({ id }),
        // A zoomed canvas never hits whole numbers.
        screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x: x + .1234567, y: y - .7654321 }) }); }, [onInit]);
      return <div className="react-flow"><button type="button" data-testid="pane" onClick={onPaneClick} />{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => children ?? null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => children, NodeToolbar: ({ children }: { children: React.ReactNode }) => children,
  };
});

import { StudioStore } from '../../src/main/store';
import { whiteboardSnapshot } from '../../src/main/whiteboard';
import { WhiteboardHistory } from '../../src/main/whiteboard-history';
import { createWhiteboardFreeLine, deleteWhiteboardFreeLine, updateWhiteboardFreeLine, whiteboardFreeLines } from '../../src/main/whiteboard-lines';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(Element.prototype, { setPointerCapture: () => undefined, hasPointerCapture: () => false, releasePointerCapture: () => undefined });
});

const setText = (field: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
};

/** The view on a real local database. */
async function open(fill: (store: StudioStore, projectId: string) => void = () => undefined, extra: Partial<StudioAPI> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-whiteboard-line-view-'));
  mkdirSync(join(root, 'project'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Beispielprojekt', path: join(root, 'project') }).id;
  fill(store, projectId);
  const steps = new WhiteboardHistory(store);
  const studio = {
    whiteboard: async (id: string) => ({ ...whiteboardSnapshot(store, id), history: steps.state(id) }),
    whiteboardFreeLines: async (id: string) => whiteboardFreeLines(store, id),
    createWhiteboardFreeLine: vi.fn<StudioAPI['createWhiteboardFreeLine']>(async input => steps.record(projectId, () => createWhiteboardFreeLine(store, input))),
    updateWhiteboardFreeLine: vi.fn<StudioAPI['updateWhiteboardFreeLine']>(async input => steps.record(projectId, () => updateWhiteboardFreeLine(store, input))),
    deleteWhiteboardFreeLine: vi.fn<StudioAPI['deleteWhiteboardFreeLine']>(async input => steps.record(projectId, () => deleteWhiteboardFreeLine(store, input))),
    stepWhiteboard: async (input: Parameters<StudioAPI['stepWhiteboard']>[0]) => steps.step(input),
    ...extra,
  };
  vi.stubGlobal('studio', studio); vi.stubGlobal('confirm', () => true);
  const host = document.createElement('div'); document.body.append(host);
  const view = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { view.unmount(); });
    host.remove(); store.close(); rmSync(root, { recursive: true, force: true }); vi.unstubAllGlobals();
  });
  await act(async () => { view.render(<WhiteboardView snapshot={store.snapshot(projectId)} mutate={async action => action()} onOpenCard={() => undefined} />); });
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => item.textContent?.trim() === name || item.getAttribute('aria-label') === name);
  const press = async (target: Element | null | undefined) => {
    await act(async () => { target!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
  };
  const field = (index = -1) => index < 0 ? host.querySelector<HTMLInputElement>('.wb-inspector [data-wb-field="title"]')!
    : host.querySelectorAll<HTMLInputElement>('.wb-line-coordinates input')[index]!;
  const type = async (target: HTMLInputElement, value: string) => { await act(async () => { target.focus(); setText(target, value); }); };
  const key = async (target: HTMLElement, name: string) => {
    await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
  };
  const draw = async (from: [number, number], to: [number, number]) => {
    await vi.waitFor(() => expect(host.querySelector<HTMLButtonElement>('[data-tool="line"]')!.disabled).toBe(false));
    await press(host.querySelector('[data-tool="line"]'));
    const surface = host.querySelector('.wb-line-draw-surface')!;
    for (const [name, [clientX, clientY]] of [['pointerdown', from], ['pointermove', to], ['pointerup', to]] as const)
      await act(async () => { surface.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX, clientY })); });
  };
  return { host, studio, button, press, field, type, key, draw, lines: () => whiteboardFreeLines(store, projectId),
    settle: (check: () => void) => vi.waitFor(async () => { await act(async () => undefined); check(); }) };
}
const line = (extra: object = {}) => (store: StudioStore, projectId: string) => { createWhiteboardFreeLine(store, { projectId, x1: 10, y1: 20, x2: 210, y2: 20, ...extra }); };

describe('free lines on the local Whiteboard', () => {
  it('keeps a line as soon as it is drawn and takes it back with undo', async () => {
    const { host, button, press, draw, lines, settle } = await open();
    expect(host.querySelector('.wb-welcome')).not.toBeNull();
    await draw([100, 100], [300, 160]);
    await settle(() => expect(host.querySelector('.wb-free-line.is-selected')).not.toBeNull());
    expect(lines()).toMatchObject([{ x1: 100, y1: 99, x2: 300, y2: 159, lineStyle: 'solid', endMarker: 'none' }]);
    expect(host.querySelector('.wb-free-line.is-draft')).toBeNull();
    expect(host.querySelector('.wb-line-draw-surface')).toBeNull();
    // Every other tool is free again.
    expect(host.querySelector<HTMLButtonElement>('[data-tool="note"]')!.disabled).toBe(false);
    expect(host.querySelector('.wb-welcome')).toBeNull();
    await press(button('Rückgängig'));
    await settle(() => expect(host.querySelector('.wb-welcome')).not.toBeNull());
    expect(lines()).toEqual([]);
  });

  it('shows the start of the plan only while nothing is on the canvas', async () => {
    const { host, press, settle } = await open(line());
    await settle(() => expect(host.querySelectorAll('.wb-free-line')).toHaveLength(1));
    expect(host.querySelector('.wb-welcome')).toBeNull();
    await press(host.querySelector('.wb-free-line-hit'));
    expect(host.querySelector('.wb-welcome')).toBeNull();
  });

  it('leaves drawing with Escape', async () => {
    const { host, press, key } = await open();
    await press(host.querySelector('[data-tool="line"]'));
    expect(host.querySelector('.wb-welcome')).toBeNull();
    await key(host.querySelector<HTMLElement>('[data-tool="line"]')!, 'Escape');
    expect(host.querySelector('.wb-line-draw-surface')).toBeNull();
    expect(host.querySelector('.wb-welcome')).not.toBeNull();
  });

  it('keeps a line that could not be saved in sight and offers it again', async () => {
    const { host, studio, button, press, draw, lines, settle } = await open();
    studio.createWhiteboardFreeLine.mockRejectedValueOnce(new Error('Datenbank belegt.'));
    await draw([100, 100], [300, 160]);
    await settle(() => expect(button('Erneut versuchen')).toBeDefined());
    expect(host.textContent).toContain('Datenbank belegt.');
    expect(host.querySelector('.wb-free-line.is-draft')).not.toBeNull();
    await press(button('Erneut versuchen'));
    await settle(() => expect(host.querySelector('.wb-free-line.is-selected')).not.toBeNull());
    expect(lines()).toHaveLength(1);
    expect(host.textContent).not.toContain('Datenbank belegt.');

    studio.createWhiteboardFreeLine.mockRejectedValueOnce(new Error('Datenbank belegt.'));
    await draw([100, 300], [300, 360]);
    await settle(() => expect(button('Entwurf verwerfen')).toBeDefined());
    await press(button('Entwurf verwerfen'));
    expect(host.querySelectorAll('.wb-free-line')).toHaveLength(1);
    expect(lines()).toHaveLength(1);
  });

  it('saves every change at once, also when several follow quickly', async () => {
    const { host, studio, button, press, field, type, key, lines, settle } = await open(line());
    await settle(() => expect(host.querySelector('.wb-free-line-hit')).not.toBeNull());
    await press(host.querySelector('.wb-free-line-hit'));
    let release = () => undefined as void;
    const first = new Promise<void>(resolve => { release = resolve; });
    const update = studio.updateWhiteboardFreeLine.getMockImplementation()!;
    studio.updateWhiteboardFreeLine.mockImplementationOnce(async input => { await first; return update(input); });
    await press(button('Gestrichelt'));
    await press(button('Mit Pfeil'));
    await type(field(), 'Weg'); await key(field(), 'Enter');
    // Visible before the first answer.
    expect(host.querySelector('.wb-free-line-stroke')!.getAttribute('stroke-dasharray')).toBe('6 4');
    expect(host.querySelector('.wb-free-line-arrow')).not.toBeNull();
    expect(host.querySelector('.wb-free-line-label')!.textContent).toBe('Weg');
    expect(studio.updateWhiteboardFreeLine).toHaveBeenCalledTimes(1);
    release();
    await settle(() => expect(lines()).toMatchObject([{ lineStyle: 'dashed', endMarker: 'arrow', label: 'Weg' }]));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(button('Änderung speichern')).toBeUndefined();
  });

  it('saves a text on the way to something else, brings it back with Escape and keeps it when the field goes away', async () => {
    const { host, press, field, type, key, lines, settle } = await open(line({ label: 'Weg' }));
    await settle(() => expect(host.querySelector('.wb-free-line-hit')).not.toBeNull());
    await press(host.querySelector('.wb-free-line-hit'));
    await type(field(), 'Umweg'); await key(field(), 'Escape');
    expect(field().value).toBe('Weg');
    await type(field(), 'Zulauf');
    await act(async () => { field().blur(); });
    await settle(() => expect(lines()[0]!.label).toBe('Zulauf'));
    await type(field(), 'Ablauf');
    await press(host.querySelector('[data-testid="pane"]'));
    expect(field()).toBeNull();
    await settle(() => expect(lines()[0]!.label).toBe('Ablauf'));
  });

  it('refuses an impossible place and shows the saved one again', async () => {
    const { host, studio, press, field, type, key, lines, settle } = await open(line());
    await settle(() => expect(host.querySelector('.wb-free-line-hit')).not.toBeNull());
    await press(host.querySelector('.wb-free-line-hit'));
    expect(host.querySelector<HTMLDetailsElement>('.wb-line-place')!.open).toBe(false);
    await press([...host.querySelectorAll('button')].find(item => item.textContent === 'Punkte'));
    expect(host.querySelector<HTMLDetailsElement>('.wb-line-place')!.open).toBe(true);
    await type(field(2), ''); await key(field(2), 'Enter');
    expect(field(2).value).toBe('210');
    await type(field(2), '99999'); await key(field(2), 'Enter');
    expect(field(2).value).toBe('210');
    expect(host.textContent).toContain('Linie zu kurz oder zu lang.');
    expect(studio.updateWhiteboardFreeLine).not.toHaveBeenCalled();
    await type(field(2), '310'); await key(field(2), 'Enter');
    await settle(() => expect(lines()[0]!.x2).toBe(310));
    expect(host.textContent).not.toContain('Linie zu kurz oder zu lang.');
  });

  it('removes a line right after its text was changed', async () => {
    const { host, button, press, field, type, lines, settle } = await open(line());
    await settle(() => expect(host.querySelector('.wb-free-line-hit')).not.toBeNull());
    await press(host.querySelector('.wb-free-line-hit'));
    await type(field(), 'Weg');
    await act(async () => { const remove = button('Linie entfernen')!; field().blur(); remove.click(); });
    await settle(() => expect(lines()).toEqual([]));
    await settle(() => expect(host.querySelector('.wb-free-line')).toBeNull());
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the saved line again when a change was refused', async () => {
    const { host, studio, button, press, lines, settle } = await open(line());
    await settle(() => expect(host.querySelector('.wb-free-line-hit')).not.toBeNull());
    await press(host.querySelector('.wb-free-line-hit'));
    studio.updateWhiteboardFreeLine.mockRejectedValueOnce(new Error('Die Linie wurde inzwischen geändert.'));
    await press(button('Gestrichelt'));
    await settle(() => expect(host.querySelector('.wb-free-line-stroke')!.getAttribute('stroke-dasharray')).toBeNull());
    expect(host.textContent).toContain('Die Linie wurde inzwischen geändert.');
    expect(lines()[0]!.lineStyle).toBe('solid');
    await press(button('Gestrichelt'));
    await settle(() => expect(lines()[0]!.lineStyle).toBe('dashed'));
  });
});

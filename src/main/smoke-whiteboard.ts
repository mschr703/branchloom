import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import type { StudioStore } from './store';
import { listIdeas } from './ideas';
import { cardRunGate } from './parallel-runs';
import { createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, whiteboardSnapshot } from './whiteboard';
import { createWhiteboardFreeLine, whiteboardFreeLines } from './whiteboard-lines';
import { WHITEBOARD_CHANGES_CONFLICT } from '../shared/whiteboard-changes';

function git(cwd: string, args: string[]): void {
  execFileSync('git', ['-C', cwd, ...args], { windowsHide: true });
}

/** Run with the synthetic library fixture. Use real browser pointer capture at the current canvas zoom. */
async function checkBoxConnection(window: BrowserWindow, sourceId: string, targetId: string, capture: string, width: number, height: number) {
  const contents = window.webContents;
  const checkFit = (action: string, expectedZoom?: number): Promise<number> => contents.executeJavaScript(`(async () => {
    const pane = document.querySelector('.wb-canvas .react-flow');
    const zoom = () => new DOMMatrix(getComputedStyle(pane.querySelector('.react-flow__viewport')).transform).a;
    const expected = ${expectedZoom ?? 'null'};
    let stable = 0;
    for (let i = 0; i < 80; i++) {
      await new Promise(resolve => setTimeout(resolve, 40));
      const bounds = pane.getBoundingClientRect();
      const boxes = [...pane.querySelectorAll('.react-flow__node.wb-node')];
      const fits = (expected === null || Math.abs(zoom() - expected) < .001) && boxes.length === 6 && boxes.every(node => {
        const box = node.getBoundingClientRect();
        return box.width && box.height && box.left >= bounds.left && box.right <= bounds.right &&
          box.top >= bounds.top && box.bottom <= bounds.bottom;
      });
      stable = fits ? stable + 1 : 0;
      if (stable >= 5) return zoom();
    }
    const rect = node => { const r = node.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
    throw new Error('Whiteboard ${action} did not fit all six boxes at ' + innerWidth + '×' + innerHeight +
      JSON.stringify({ pane: rect(pane), zoom: zoom(), boxes: [...pane.querySelectorAll('.react-flow__node')].map(rect) }));
  })()`);
  await contents.executeJavaScript(`(async () => {
    document.querySelector('.language-suggestion .icon-button')?.click();
    const canvas = document.querySelector('.wb-canvas');
    // setContentSize can return before the renderer receives the native resize.
    for (let i = 0; innerWidth !== ${width} || innerHeight !== ${height}; i++) {
      if (i >= 200) throw new Error('Whiteboard renderer did not reach ${width}×${height}: ' + [innerWidth, innerHeight]);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    canvas.scrollIntoView({ block: 'center', behavior: 'instant' });
    canvas.querySelector('.react-flow__controls-fitview').click();
  })()`);
  const buttonZoom = await checkFit('button');
  await contents.executeJavaScript(`(async () => {
    const canvas = document.querySelector('.wb-canvas');
    canvas.querySelector('.react-flow__controls-zoomin').click();
    await new Promise(resolve => setTimeout(resolve, 500));
    if (new DOMMatrix(getComputedStyle(canvas.querySelector('.react-flow__viewport')).transform).a <= ${buttonZoom} + .01)
      throw new Error('Whiteboard could not change zoom before the F shortcut.');
    canvas.focus({ preventScroll: true });
  })()`);
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'F' });
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'F' });
  await checkFit('F', buttonZoom);
  const points = await contents.executeJavaScript(`(async () => {
    const canvas = document.querySelector('.wb-canvas');
    const zoomOut = canvas.querySelector('.react-flow__controls-zoomout');
    const viewport = canvas.querySelector('.react-flow__viewport');
    const readZoom = () => new DOMMatrix(getComputedStyle(viewport).transform).a;
    const rect = id => canvas.querySelector('.react-flow__node[data-id="' + id + '"]').getBoundingClientRect();
    const visible = id => {
      const bounds = canvas.querySelector('.react-flow').getBoundingClientRect();
      const { left, right, top, bottom } = rect(id);
      // Reserve the bottom of the narrow canvas for the keyboard picker.
      return left >= bounds.left && right <= bounds.right && top >= bounds.top && bottom <= bounds.bottom - 140;
    };
    for (let i = 0; i < 15 && (readZoom() >= 1 || !visible(${JSON.stringify(sourceId)}) || !visible(${JSON.stringify(targetId)})); i++) {
      if (!zoomOut || zoomOut.disabled) throw new Error('Whiteboard cannot zoom out to the test boxes.');
      zoomOut.click();
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    const connect = canvas.querySelector('.wb-tool-connect');
    if (!connect || connect.disabled || canvas.scrollWidth > canvas.clientWidth + 1)
      throw new Error('Whiteboard toolbar unavailable or overflowing at ' + innerWidth);
    connect.click();
    await new Promise(resolve => setTimeout(resolve, 150));
    const center = id => {
      const box = canvas.querySelector('.react-flow__node[data-id="' + id + '"]');
      const rect = box.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width / 2), y = Math.round(rect.top + rect.height / 2);
      if (document.elementFromPoint(x, y)?.closest('.react-flow__node') !== box)
        throw new Error('Whiteboard box obscured at ' + [x, y, innerWidth, innerHeight, document.elementFromPoint(x, y)?.className]);
      return { x, y };
    };
    const zoom = readZoom();
    if (!(zoom > 0 && zoom < 1))
      throw new Error('Whiteboard did not fit the fixture at reduced zoom: ' + [innerWidth, canvas.clientWidth, zoom]);
    return { start: center(${JSON.stringify(sourceId)}), end: center(${JSON.stringify(targetId)}) };
  })()`);
  contents.sendInputEvent({ type: 'mouseMove', ...points.start });
  contents.sendInputEvent({ type: 'mouseDown', button: 'left', ...points.start, clickCount: 1 });
  try {
    contents.sendInputEvent({ type: 'mouseMove', modifiers: ['leftButtonDown'], ...points.end });
    await contents.executeJavaScript(`(async () => {
      for (let i = 0; i < 80; i++) {
        const line = document.querySelector('.wb-connection-gesture line');
        if (line && getComputedStyle(line).visibility === 'visible' &&
          document.querySelector('[data-wb-endpoint=source]')?.dataset.id === ${JSON.stringify(sourceId)} &&
          document.querySelector('[data-wb-endpoint=target]')?.dataset.id === ${JSON.stringify(targetId)}) return true;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      throw new Error('Missing pointer line or endpoints on the Whiteboard.');
    })()`);
    await contents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    writeFileSync(capture, (await contents.capturePage()).toPNG());
  } finally {
    contents.sendInputEvent({ type: 'mouseUp', button: 'left', ...points.end, clickCount: 1 });
  }
  await contents.executeJavaScript(`(async () => {
    for (let i = 0; i < 80; i++) {
      if (document.querySelector('.wb-unsaved-edge') && !document.querySelector('[data-wb-endpoint]')) return true;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error('Dropping on a Whiteboard box did not prepare a connection.');
  })()`);
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await contents.executeJavaScript(`(async () => {
    for (let i = 0; i < 80; i++) {
      if (!document.querySelector('.wb-unsaved-edge, .wb-connector-picker, [data-wb-endpoint]')) return true;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error('Escape did not discard the Whiteboard connection.');
  })()`);
}

/** A saved board can inspect current tracked paths without modifying its layout. */
export async function runWhiteboardVisibleSmoke(window: BrowserWindow, store: StudioStore, root: string): Promise<void> {
  let rendererStep = 0;
  const runRenderer = async (script: string): Promise<any> => {
    const step = ++rendererStep;
    try { return await window.webContents.executeJavaScript(script); }
    catch (error) { throw new Error(`Whiteboard renderer step ${step} failed: ${String(error)}`); }
  };
  const repo = join(root, 'whiteboard-repo');
  const libraryCapturePath = process.env.BRANCHLOOM_WHITEBOARD_LIBRARY_CAPTURE;
  const gesture = Boolean(libraryCapturePath && process.env.BRANCHLOOM_WHITEBOARD_CAPTURE_GESTURE === '1');
  mkdirSync(join(repo, 'src', 'ui'), { recursive: true });
  writeFileSync(join(repo, 'README.md'), '# Synthetic project\n');
  writeFileSync(join(repo, 'src', 'ui', 'Button.tsx'), 'export function Button() { return null; }\n');
  if (!gesture) {
    git(repo, ['init', '-q']);
    git(repo, ['add', '--', 'README.md', 'src/ui/Button.tsx']);
    git(repo, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic source structure']);
  }
  const capturePath = libraryCapturePath ?? process.env.BRANCHLOOM_WHITEBOARD_CAPTURE;
  const planningCapture = Boolean(capturePath && !libraryCapturePath);
  const projectName = capturePath ? 'Atlas map' : 'Whiteboard Smoke';
  const project = store.createProject({ name: projectName, path: repo });
  const saved = createWhiteboardNode(store, { projectId: project.id, title: 'My saved architecture', x: 24, y: planningCapture ? 112 : 32 });
  if (capturePath) {
    const section = planningCapture ? createWhiteboardSection(store, { projectId: project.id, title: 'Preview planning', x: 315, y: 80, width: 410, height: 465 }) : null;
    const service = createWhiteboardNode(store, { projectId: project.id, title: 'Preview service', description: 'Synthetic preview data', x: 350, y: planningCapture ? 112 : 32, shape: 'step',
      sectionId: section?.id ?? null, materialUrl: 'https://example.com/preview-reference' });
    const checks = createWhiteboardNode(store, { projectId: project.id, title: 'UI checks', description: 'Keyboard and responsive layout', x: 350, y: planningCapture ? 325 : 245, shape: section ? 'note' : 'decision',
      sectionId: section?.id ?? null, planState: section ? 'draft' : 'accepted' });
    createWhiteboardEdge(store, { projectId: project.id, sourceId: saved.id, targetId: service.id, label: 'renders' });
    createWhiteboardEdge(store, { projectId: project.id, sourceId: service.id, targetId: checks.id, label: 'verify', lineStyle: 'dashed', endMarker: 'arrow',
      planState: section ? 'draft' : 'accepted' });
    if (libraryCapturePath) {
      createWhiteboardNode(store, { projectId: project.id, title: 'Start / Finish', x: 24, y: 245, shape: 'terminator' });
      createWhiteboardNode(store, { projectId: project.id, title: 'Design brief', x: 680, y: 32, shape: 'document' });
      createWhiteboardNode(store, { projectId: project.id, title: 'Input data', x: 680, y: 245, shape: 'data' });
      createWhiteboardFreeLine(store, { projectId: project.id, x1: 610, y1: 425, x2: 840, y2: 425, label: 'handoff', endMarker: 'arrow' });
    }
  }
  // On compact screens the source inspector stacks below the board. Focusing
  // a source must not leave the next selection above the visible viewport.
  const initialContentSize = window.getContentBounds();
  if (!capturePath) window.setContentSize(1008, 655);
  const before = whiteboardSnapshot(store, project.id);
  if (!before.nodes.some((node) => node.id === saved.id) || before.nodes.length !== (libraryCapturePath ? 6 : capturePath ? 3 : 1)) throw new Error('Saved board fixture is missing.');

  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  const initialUiResult = await runRenderer(`(async () => { try {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Whiteboard UI timeout: ' + label + ' / ' + document.body.textContent?.slice(-500));
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    let pickerAttempt = 0;
    const choice = await wait(() => {
      const item = [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
        .find((button) => button.getAttribute('aria-label') === ${JSON.stringify(`${projectName} auswählen`)});
      // A late Electron resize intentionally closes the project popover. Reopen
      // it only after its collapsed state is observable, not while React renders.
      if (!item && ++pickerAttempt % 20 === 0 && picker.getAttribute('aria-expanded') === 'false') picker.click();
      return item;
    }, 'project choice');
    choice.click();
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Whiteboard'), 'whiteboard navigation');
    nav.click();
    await wait(() => document.querySelector('.wb-node')?.textContent?.includes('My saved architecture'), 'saved board node');
    // The open project menu reaches over the canvas. The tools there stay behind it.
    const projectMenu = document.querySelector('.project-actions summary');
    projectMenu.click();
    const menu = document.querySelector('.project-actions-menu').getBoundingClientRect();
    for (let y = menu.top + 8; y < menu.bottom; y += 16) if (!document.elementFromPoint(menu.right - 4, y)?.closest('.project-actions-menu'))
      throw new Error('Whiteboard tools cover the open project menu at ' + [menu.right - 4, y]);
    projectMenu.click();
    if (${gesture}) return true;
    const open = await wait(() => [...document.querySelectorAll('.wb-heading-actions button')]
      .find((item) => item.textContent?.includes('Git-Struktur ansehen')), 'source mode control');
    open.click();
    await wait(() => document.querySelector('.wb-proposal-node') && document.querySelector('.wb-source-list button'), 'tracked source map');
    if (document.querySelector('.wb-node')?.textContent?.includes('My saved architecture')) throw new Error('Saved board leaked into the source preview.');
    const source = [...document.querySelectorAll('.wb-source-list button')].find((item) => item.textContent?.includes('src'));
    if (!source) throw new Error('Tracked path is absent from the source list.');
    if (!${Boolean(capturePath)}) source.scrollIntoView({ block: 'center', behavior: 'instant' });
    source.focus();
    if (document.activeElement !== source) throw new Error('Source list is not keyboard focusable.');
    source.click();
    await wait(() => document.querySelector('.wb-source-detail')?.textContent?.includes('src'), 'source evidence');
    const back = [...document.querySelectorAll('.wb-heading-actions button')].find((item) => item.textContent?.includes('Arbeitsfläche ansehen'));
    back?.click();
    await wait(() => document.querySelector('.wb-node')?.textContent?.includes('My saved architecture'), 'return to saved board');
    if (document.querySelector('.wb-proposal-node')) throw new Error('Source preview remained in the saved board.');
    if (![...document.querySelectorAll('.wb-heading-actions button')].some((button) => button.textContent?.includes('Bereich wählen'))) throw new Error('Area selection control is missing.');
    return true;
  } catch (error) { return 'INITIAL_UI_ERROR: ' + String(error); } })()`);
  if (typeof initialUiResult === 'string') throw new Error(initialUiResult);
  if (capturePath) {
    await runRenderer(`(async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (document.querySelectorAll('.wb-node').length === ${libraryCapturePath ? 6 : 3} && !document.querySelector('.wb-loading')) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Synthetic Whiteboard did not settle for screenshot.');
    })()`);
    if (process.env.BRANCHLOOM_WHITEBOARD_CAPTURE_INSPECTOR === '1') {
      await runRenderer(`(async () => {
        const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(saved.id)}]');
        if (!node) throw new Error('Whiteboard inspector capture node is missing.');
        node.click();
        for (let attempt = 0; attempt < 80; attempt++) {
          if (document.querySelector('.wb-inspector [data-wb-field="title"]')) return true;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Whiteboard inspector did not open for capture.');
      })()`);
    }
    if (libraryCapturePath) {
      window.setSize(1440, 900);
    }
    const captureWidth = Number(process.env.BRANCHLOOM_WHITEBOARD_CAPTURE_WIDTH ?? (libraryCapturePath ? 1440 : 1600));
    const captureHeight = Number(process.env.BRANCHLOOM_WHITEBOARD_CAPTURE_HEIGHT ?? 900);
    if (Number.isInteger(captureWidth) && captureWidth >= 430 && captureWidth <= 2200 &&
      Number.isInteger(captureHeight) && captureHeight >= 650 && captureHeight <= 1400) {
      if (gesture) window.setContentSize(captureWidth, captureHeight);
      else window.setSize(captureWidth, captureHeight);
      if (!gesture) await runRenderer(`(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        document.querySelector('.react-flow__controls-fitview')?.click();
        await new Promise((resolve) => setTimeout(resolve, 600));
      })()`);
    }
    if (process.env.BRANCHLOOM_WHITEBOARD_CAPTURE_DARK === '1') {
      await runRenderer(`(async () => {
        const toggle = document.querySelector('.theme-toggle');
        if (!toggle) throw new Error('Theme toggle is missing from the Whiteboard capture.');
        if (document.documentElement.dataset.theme !== 'dark') toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== 'dark'; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        if (document.documentElement.dataset.theme !== 'dark') throw new Error('Dark Whiteboard theme did not activate.');
      })()`);
    }
    if (process.env.BRANCHLOOM_WHITEBOARD_CAPTURE_FIND === '1') {
      await runRenderer(`(async () => {
        const index = document.querySelector('.wb-node-index');
        const input = index?.querySelector('input[type="search"]');
        if (!(index instanceof HTMLDetailsElement) || !(input instanceof HTMLInputElement))
          throw new Error('Whiteboard box finder is missing.');
        index.open = true;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Preview');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        for (let attempt = 0; attempt < 60; attempt++) {
          const names = [...index.querySelectorAll('.wb-node-index-results button')].map((button) => button.textContent);
          if (names.some((name) => name.includes('Preview service'))) return true;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Whiteboard box finder did not show the matching saved box.');
      })()`);
    }
    if (process.env.BRANCHLOOM_WHITEBOARD_CAPTURE_TOOLS === '1') {
      await runRenderer(`(async () => {
        const open = document.querySelector('.wb-tool-add');
        if (!(open instanceof HTMLButtonElement)) throw new Error('Compact Whiteboard tools are missing.');
        open.click();
        for (let attempt = 0; attempt < 60; attempt++) {
          if (document.querySelector('#wb-tool-palette button')) return true;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Whiteboard tool palette did not open.');
      })()`);
    }
    if (libraryCapturePath && gesture) {
      const target = before.nodes.find(node => node.title === 'Start / Finish');
      if (!target) throw new Error('Missing Whiteboard target fixture.');
      await checkBoxConnection(window, saved.id, target.id, libraryCapturePath, captureWidth, captureHeight);
      const current = whiteboardSnapshot(store, project.id);
      if (JSON.stringify(current) !== JSON.stringify(before)) throw new Error('A Whiteboard gesture changed the saved plan.');
      return;
    }
    window.showInactive();
    try {
      await new Promise((resolve) => setTimeout(resolve, 750));
      writeFileSync(capturePath, (await window.webContents.capturePage()).toPNG());
    } finally { window.hide(); }
    const captured = whiteboardSnapshot(store, project.id);
    if (captured.nodes.length !== before.nodes.length || captured.edges.length !== before.edges.length) throw new Error('Synthetic capture changed the Whiteboard.');
    return;
  }
  const after = whiteboardSnapshot(store, project.id);
  if (after.nodes.length !== before.nodes.length || !after.nodes.some((node) => node.id === saved.id) || after.edges.length !== before.edges.length || store.snapshot(project.id).sessions.length)
    throw new Error('Inspecting tracked sources changed saved architecture or started an agent.');
  await runRenderer(`(async () => {
    const findButton = (label) => [...document.querySelectorAll('.wb-heading-actions button, .wb-shape-rail button, .wb-inspector button')].find((item) => item.textContent?.includes(label));
    findButton('Bereich wählen')?.click();
    for (let attempt = 0; attempt < 100 && (!document.querySelector('.wb-discussion') || !findButton('Auswahl beenden')); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    if (!document.querySelector('.wb-discussion') || !findButton('Auswahl beenden')) throw new Error('Area discussion is not reachable.');
    return true;
  })()`);
  const rectangle = await runRenderer(`(async () => {
    document.querySelector('.react-flow__controls-fitview')?.click();
    const started = Date.now();
    let previous = '';
    let stableSince = started;
    for (let attempt = 0; attempt < 140; attempt++) {
      const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(saved.id)}]');
      const pane = document.querySelector('.react-flow__pane');
      if (!node || !pane) throw new Error('Selection fixture is missing.');
      const box = node.getBoundingClientRect();
      const canvas = pane.getBoundingClientRect();
      // The inspector changes the Flow pane width after returning from the
      // repository view. A stable node at the pane edge may still jump when
      // Flow's deferred fitView runs, so wait for the single fixture node to
      // settle near the center before using screen coordinates for the drag.
      const centered = Math.abs(box.left + box.width / 2 - (canvas.left + canvas.width / 2)) < 32
        && Math.abs(box.top + box.height / 2 - (canvas.top + canvas.height / 2)) < 32;
      if (!centered && attempt > 0 && attempt % 25 === 0) document.querySelector('.react-flow__controls-fitview')?.click();
      const rect = { x1: Math.round(Math.max(canvas.left + 8, box.left - 24)), y1: Math.round(Math.max(canvas.top + 8, box.top - 24)),
        x2: Math.round(Math.min(canvas.right - 8, box.right + 24)), y2: Math.round(Math.min(canvas.bottom - 8, box.bottom + 24)) };
      const hit = document.elementFromPoint(rect.x1, rect.y1);
      const valid = centered && hit?.closest('.react-flow__pane') === pane
        && rect.x2 < innerWidth && rect.y2 < innerHeight && rect.x1 < box.left - 2 && rect.y1 < box.top - 2 && rect.x2 > box.right + 2 && rect.y2 > box.bottom + 2
        && rect.x1 < rect.x2 && rect.y1 < rect.y2;
      const key = JSON.stringify({ rect, viewport: document.querySelector('.react-flow__viewport')?.getAttribute('style') });
      if (key !== previous || !valid) stableSince = Date.now();
      if (valid && Date.now() - started >= 1_200 && Date.now() - stableSince >= 700) return { ...rect, box: { x: box.x, y: box.y, width: box.width, height: box.height },
        pane: { x: canvas.x, y: canvas.y, width: canvas.width, height: canvas.height } };
      previous = key;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Saved box never settled inside the visible selection pane.');
  })()`);
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', x: rectangle.x1, y: rectangle.y1, clickCount: 1 });
  await pause(70);
  let previousX = rectangle.x1;
  let previousY = rectangle.y1;
  for (let step = 1; step <= 8; step++) {
    const x = Math.round(rectangle.x1 + (rectangle.x2 - rectangle.x1) * step / 8);
    const y = Math.round(rectangle.y1 + (rectangle.y2 - rectangle.y1) * step / 8);
    window.webContents.sendInputEvent({ type: 'mouseMove', x, y, movementX: x - previousX, movementY: y - previousY });
    previousX = x; previousY = y;
    await pause(40);
  }
  window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: rectangle.x2, y: rectangle.y2, clickCount: 1 });
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (/Ausgewählte Quellen · [1-9]/.test(document.querySelector('.wb-discussion h4')?.textContent ?? '')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(saved.id)}]')?.getBoundingClientRect();
    const pane = document.querySelector('.react-flow__pane')?.getBoundingClientRect();
    throw new Error('Drag rectangle did not select a saved box: ' + JSON.stringify({ requested: ${JSON.stringify(rectangle)},
      currentNode: node && { x: node.x, y: node.y, width: node.width, height: node.height },
      currentPane: pane && { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
      hit: document.elementFromPoint(${rectangle.x1}, ${rectangle.y1})?.className?.baseVal ?? document.elementFromPoint(${rectangle.x1}, ${rectangle.y1})?.className,
      selection: document.querySelector('.react-flow__selection')?.getBoundingClientRect().toJSON(),
      count: document.querySelector('.wb-discussion h4')?.textContent, viewport: document.querySelector('.react-flow__viewport')?.getAttribute('style'),
      size: [innerWidth, innerHeight] }));
  })()`);
  await runRenderer(`(async () => {
    document.querySelector('.wb-area-list summary')?.click();
    const box = document.querySelector('.wb-area-list input[type=checkbox]');
    if (!box?.checked) throw new Error('Keyboard selection list does not reflect the drag selection.');
    box.click();
    for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-discussion h4')?.textContent?.endsWith('0'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    if (!document.querySelector('.wb-discussion h4')?.textContent?.endsWith('0')) throw new Error('Keyboard list did not remove selection.');
    document.querySelector('.wb-area-list input[type=checkbox]')?.click();
    for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-discussion h4')?.textContent?.endsWith('1'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    if (!document.querySelector('.wb-discussion h4')?.textContent?.endsWith('1')) throw new Error('Keyboard list did not restore selection.');
    return true;
  })()`);
  window.setContentSize(initialContentSize.width, initialContentSize.height);
  await runRenderer(`(async () => {
    const findButton = (label) => [...document.querySelectorAll('.wb-heading-actions button, .wb-shape-rail button, .wb-inspector button')].find((item) => item.textContent?.includes(label));
    findButton('Auswahl beenden')?.click();
    for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-tool-add:not(:disabled)'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    document.querySelector('.wb-tool-add')?.click();
    for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-tool-palette [data-wb-shape="decision"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    document.querySelector('.wb-tool-palette [data-wb-shape="decision"]')?.click();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (document.querySelector('.wb-unsaved-node .wb-inline-draft-input')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Unsaved node draft is not visible.');
  })()`);
  if (whiteboardSnapshot(store, project.id).nodes.length !== before.nodes.length) throw new Error('An empty node wrote to the database.');
  const draftZoom = await runRenderer(`(async () => {
    const zoomOut = document.querySelector('.react-flow__controls-zoomout');
    if (!zoomOut) throw new Error('Whiteboard zoom control is missing.');
    const viewport = document.querySelector('.react-flow__viewport');
    if (!viewport) throw new Error('Whiteboard viewport is missing.');
    const readZoom = () => new DOMMatrix(getComputedStyle(viewport).transform).a;
    const settledZoom = async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      let previous = NaN; let stable = 0;
      for (let attempt = 0; attempt < 40; attempt++) {
        const zoom = readZoom();
        stable = Number.isFinite(zoom) && Math.abs(zoom - previous) < 0.001 ? stable + 1 : 0;
        if (stable >= 3) return zoom;
        previous = zoom;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('Whiteboard zoom animation did not settle.');
    };
    // Controls starts an asynchronous animation; finish each step before requesting another.
    let zoom = await settledZoom();
    for (let step = 0; step < 16 && zoom >= 0.85; step++) {
      zoomOut.click();
      // A quiet viewport can precede the first animation frame on loaded CI workers.
      let changed = false;
      for (let attempt = 0; attempt < 60; attempt++) {
        if (readZoom() < zoom - 0.01) { changed = true; break; }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!changed) throw new Error('Whiteboard zoom-out control did not start: ' + readZoom());
      const next = await settledZoom();
      if (next >= zoom - 0.01) throw new Error('Whiteboard zoom-out control did not change the viewport: ' + next);
      zoom = next;
    }
    if (!Number.isFinite(zoom) || zoom >= 0.9) throw new Error('Whiteboard did not zoom out before accepting the draft: ' + zoom);
    return zoom;
  })()`);
  await runRenderer(`(async () => {
    const input = document.querySelector('.wb-unsaved-node .wb-inline-draft-input');
    if (!(input instanceof HTMLInputElement)) throw new Error('Decision draft has no inline editor.');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Neue Entscheidung');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!document.querySelector('.wb-unsaved-node') && [...document.querySelectorAll('.wb-node')].some((node) => node.textContent?.includes('Neue Entscheidung'))) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Accepted node did not appear on the canvas.');
  })()`);
  await runRenderer(`(async () => {
    const viewport = document.querySelector('.react-flow__viewport');
    if (!viewport) throw new Error('Whiteboard viewport disappeared after accepting the draft.');
    let previous = NaN; let stable = 0;
    for (let attempt = 0; attempt < 30; attempt++) {
      const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a;
      stable = Number.isFinite(zoom) && Math.abs(zoom - previous) < 0.001 ? stable + 1 : 0;
      if (stable >= 3) {
        if (Math.abs(zoom - ${JSON.stringify(draftZoom)}) > 0.03)
          throw new Error('Accepting a Whiteboard box changed the chosen zoom from ${draftZoom} to ' + zoom);
        return true;
      }
      previous = zoom;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Whiteboard zoom did not settle after accepting the draft.');
  })()`);
  const accepted = whiteboardSnapshot(store, project.id);
  if (accepted.nodes.length !== before.nodes.length + 1) throw new Error('Accepted node was not persisted.');
  const newNode = accepted.nodes.find((node) => !before.nodes.some((earlier) => earlier.id === node.id));
  if (!newNode) throw new Error('Accepted node cannot be identified.');
  if (newNode.shape !== 'decision') throw new Error('The chosen node shape was not persisted.');
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-connect-from-node select'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const select = document.querySelector('.wb-connect-from-node select');
    if (!select) throw new Error('Keyboard connection control is missing.');
    if (![...select.options].some((option) => option.value === ${JSON.stringify(saved.id)})) throw new Error('Original node is not a connection target.');
    select.focus();
    return true;
  })()`);
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Down' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Down' });
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const button = [...document.querySelectorAll('.wb-connect-from-node button')].find((item) => item.textContent?.includes('Verbindung entwerfen'));
      if (button && !button.disabled) { button.click(); break; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    for (let attempt = 0; attempt < 100; attempt++) {
      if (document.querySelector('.wb-unsaved-edge') && [...document.querySelectorAll('.wb-inspector button')].some((item) => item.textContent?.includes('Verbindung übernehmen'))) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Connection draft did not appear: ' + document.querySelector('.wb-inspector')?.textContent?.slice(0, 420)
      + ' / target=' + document.querySelector('.wb-connect-from-node select')?.value + ' / disabled=' + document.querySelector('.wb-connect-from-node button')?.disabled);
  })()`);
  if (whiteboardSnapshot(store, project.id).edges.length !== before.edges.length) throw new Error('A connection draft wrote before explicit acceptance.');
  await runRenderer(`(async () => {
    const group = (name) => document.querySelector('.wb-inspector [role="group"][aria-label="' + name + '"]');
    [...group('Linienstil').querySelectorAll('button')].find((item) => item.textContent?.includes('Gestrichelt'))?.click();
    [...group('Pfeilende').querySelectorAll('button')].find((item) => item.textContent?.includes('Mit Pfeil'))?.click();
    for (let attempt = 0; attempt < 100; attempt++) {
      const path = document.querySelector('.wb-unsaved-edge .react-flow__edge-path');
      if (/^6[, ]+4$/.test(path?.style.strokeDasharray ?? '') && path?.getAttribute('marker-end')) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const draftPath = document.querySelector('.wb-unsaved-edge .react-flow__edge-path');
    if (!/^6[, ]+4$/.test(draftPath?.style.strokeDasharray ?? '') || !draftPath?.getAttribute('marker-end')) throw new Error('Dashed arrow draft is not visible: ' + draftPath?.outerHTML);
    const segment = draftPath?.getAttribute('d') ?? '';
    if (!/^M[^MLCQZ]+L[^MLCQZ]+$/i.test(segment)) throw new Error('Whiteboard connection should render as a straight segment: ' + segment);
    [...document.querySelectorAll('.wb-inspector button')].find((item) => item.textContent?.includes('Verbindung übernehmen'))?.click();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!document.querySelector('.wb-unsaved-edge') && document.querySelectorAll('.wb-edge').length > 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Accepted connection did not appear.');
  })()`);
  const styled = whiteboardSnapshot(store, project.id);
  if (styled.edges.length !== before.edges.length + 1 || styled.edges.find((item) => item.sourceId === newNode.id)?.lineStyle !== 'dashed'
    || styled.edges.find((item) => item.sourceId === newNode.id)?.endMarker !== 'arrow') throw new Error('Accepted dashed arrow connection was not persisted.');
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 100 && !document.querySelector('.wb-inspector [role="group"][aria-label="Linienstil"]'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const group = (name) => document.querySelector('.wb-inspector [role="group"][aria-label="' + name + '"]');
    [...group('Linienstil').querySelectorAll('button')].find((item) => item.textContent?.includes('Durchgezogen'))?.click();
    [...group('Pfeilende').querySelectorAll('button')].find((item) => item.textContent?.includes('Ohne Pfeil'))?.click();
    let save;
    for (let attempt = 0; attempt < 100; attempt++) {
      save = [...document.querySelectorAll('.wb-inspector button')].find((item) => item.textContent?.includes('Verbindung speichern'));
      if (save && !save.disabled && [...group('Linienstil').querySelectorAll('button')].find((item) => item.textContent?.includes('Durchgezogen'))?.getAttribute('aria-pressed') === 'true'
        && [...group('Pfeilende').querySelectorAll('button')].find((item) => item.textContent?.includes('Ohne Pfeil'))?.getAttribute('aria-pressed') === 'true') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!save || save.disabled) throw new Error('Appearance changes did not become saveable.');
    save.click();
    for (let attempt = 0; attempt < 100; attempt++) {
      const path = document.querySelector('.wb-edge .react-flow__edge-path');
      if (path?.style.strokeDasharray === 'none' && !path.getAttribute('marker-end')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Updated solid connection is not visible: ' + document.querySelector('.wb-edge .react-flow__edge-path')?.outerHTML + ' / ' + document.querySelector('.wb-inspector')?.textContent?.slice(0, 300));
  })()`);
  const revised = whiteboardSnapshot(store, project.id).edges.find((item) => item.sourceId === newNode.id);
  if (revised?.lineStyle !== 'solid' || revised.endMarker !== 'none' || revised.updatedAt === styled.edges.find((item) => item.id === revised.id)?.updatedAt)
    throw new Error('Saved connection appearance did not survive the UI update.');
  window.setSize(860, 780);
  await new Promise((resolve) => setTimeout(resolve, 120));
  const narrow = await runRenderer(`(() => {
    const view = document.querySelector('.wb-view');
    const canvas = document.querySelector('.wb-canvas');
    const inspector = document.querySelector('.wb-inspector');
    if (!view || !canvas || !inspector) throw new Error('Narrow Whiteboard fixture is incomplete.');
    return { overflow: view.scrollWidth - view.clientWidth, canvasBottom: canvas.getBoundingClientRect().bottom,
      inspectorTop: inspector.getBoundingClientRect().top };
  })()`);
  if (narrow.overflow > 2 || narrow.inspectorTop < narrow.canvasBottom - 2) throw new Error('Whiteboard does not fit the narrow desktop layout.');
  const libraryCount = whiteboardSnapshot(store, project.id).nodes.length;
  await runRenderer(`(async () => {
    window.confirm = () => true;
    document.querySelector('.wb-selection-clear')?.click();
    for (let attempt = 0; attempt < 60 && document.querySelector('.wb-selection-bar'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const library = document.querySelector('.wb-shape-rail');
    if (!library) throw new Error('Shape library is missing.');
    library.querySelector('.wb-tool-add')?.click();
    for (let attempt = 0; attempt < 60 && !document.querySelector('.wb-tool-palette [data-wb-shape="document"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    const documentButton = document.querySelector('.wb-tool-palette [data-wb-shape="document"]');
    if (!documentButton || documentButton.disabled || documentButton.tabIndex < 0) throw new Error('Document shape has no keyboard route: ' + JSON.stringify({
      found: Boolean(documentButton), disabled: documentButton?.disabled, tabIndex: documentButton?.tabIndex,
      paletteOpen: library.querySelector('.wb-tool-add')?.getAttribute('aria-expanded'), context: library.className,
      inspector: document.querySelector('.wb-inspector')?.textContent?.slice(0, 180) }));
    documentButton.focus();
    if (document.activeElement !== documentButton) throw new Error('Document shape cannot receive keyboard focus.');
    documentButton.click();
  })()`);
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (document.querySelector('.wb-unsaved-node.wb-shape-document')) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Keyboard activation did not create the document draft.');
  })()`);
  if (whiteboardSnapshot(store, project.id).nodes.length !== libraryCount) throw new Error('Empty document draft was persisted.');
  await runRenderer(`(() => {
    const input = document.querySelector('.wb-unsaved-node .wb-inline-draft-input');
    if (!(input instanceof HTMLInputElement)) throw new Error('Document draft has no inline editor.');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Neues Dokument');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (!document.querySelector('.wb-unsaved-node')) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Document draft did not complete its save.');
  })()`);
  const savedDocument = whiteboardSnapshot(store, project.id).nodes.find((item) => item.title === 'Neues Dokument');
  if (savedDocument?.shape !== 'document') throw new Error('Document shape did not survive the UI save.');
  await runRenderer(`(async () => {
    // Saving a node schedules fitView on the next frame. Wait for the resulting
    // viewport before converting the synthetic drop's screen coordinates.
    let previous = '';
    let stableSince = Date.now();
    for (let attempt = 0; attempt < 80; attempt++) {
      const pane = document.querySelector('.wb-canvas .react-flow__pane');
      const viewport = document.querySelector('.wb-canvas .react-flow__viewport');
      if (!pane || !viewport) throw new Error('Drag-to-place viewport is missing.');
      const rect = pane.getBoundingClientRect();
      const key = JSON.stringify({ x: rect.x, y: rect.y, width: rect.width, height: rect.height, transform: viewport.style.transform });
      if (key !== previous) stableSince = Date.now();
      if (Date.now() - stableSince >= 400) return;
      previous = key;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Drag-to-place viewport did not settle after saving a node.');
  })()`);
  await runRenderer(`(async () => {
    window.confirm = () => true;
    document.querySelector('.wb-selection-clear')?.click();
    for (let attempt = 0; attempt < 60 && document.querySelector('.wb-selection-bar'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const library = document.querySelector('.wb-shape-rail');
    library.querySelector('.wb-tool-add')?.click();
    for (let attempt = 0; attempt < 60 && !document.querySelector('.wb-tool-palette [data-wb-shape="data"]'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    const dataButton = document.querySelector('.wb-tool-palette [data-wb-shape="data"]');
    const canvas = document.querySelector('.wb-canvas');
    const pane = canvas?.querySelector('.react-flow__pane');
    if (!dataButton || !canvas || !pane) throw new Error('Drag-to-place fixture is incomplete.');
    const transfer = new DataTransfer();
    dataButton.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
    if (transfer.getData('application/x-branchloom-whiteboard-shape') !== 'data') throw new Error('Palette drag did not expose the selected shape.');
    const rect = pane.getBoundingClientRect();
    canvas.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 120, clientY: rect.top + 120 }));
    canvas.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 120, clientY: rect.top + 120 }));
  })()`);
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (document.querySelector('.wb-unsaved-node.wb-shape-data')) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Drag-to-place did not create the data draft.');
  })()`);
  const dropped = await runRenderer(`(async () => {
    let distance = { x: Infinity, y: Infinity };
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const canvas = document.querySelector('.wb-canvas .react-flow__pane').getBoundingClientRect();
      const dataShape = document.querySelector('.wb-unsaved-node.wb-shape-data');
      if (getComputedStyle(dataShape).position !== 'absolute') throw new Error('Data shape participates in document flow.');
      const shape = dataShape.getBoundingClientRect();
      distance = { x: Math.abs(shape.left + shape.width / 2 - canvas.left - 120),
        y: Math.abs(shape.top + shape.height / 2 - canvas.top - 120) };
      if (distance.x <= 40 && distance.y <= 40) return distance;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return distance;
  })()`);
  if (dropped.x > 40 || dropped.y > 40) throw new Error('Dragged shape did not appear near its drop point after layout settled: ' + JSON.stringify(dropped));
  if (whiteboardSnapshot(store, project.id).nodes.length !== libraryCount + 1) throw new Error('Dragged data draft wrote before acceptance.');
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Whiteboard resize timeout: ' + label);
    };
    [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.trim() === 'Verwerfen')?.click();
    const savedNode = await wait(() => document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]'), 'saved document');
    savedNode.click();
    await wait(() => document.querySelectorAll('.wb-resize-handle').length >= 4, 'direct resize handles');
    const fields = [...document.querySelectorAll('.wb-inspector [role="group"][aria-label="Boxgröße"] input')];
    if (fields.length !== 2 || fields.some((input) => input.tabIndex < 0)) throw new Error('Keyboard geometry fields are missing.');
    const setNumber = (input, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setNumber(fields[0], '320');
    setNumber(fields[1], '160');
    await wait(() => !document.querySelector('.wb-move-draft') && document.querySelector('.wb-inspector')?.textContent?.includes('Alle Änderungen gespeichert'), 'automatic size save');
    return true;
  })()`);
  const resized = whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id);
  if (resized?.width !== 320 || resized.height !== 160) throw new Error('Automatic geometry save was not persisted.');
  window.setSize(1280, 900);
  const resizeHandle = await runRenderer(`(async () => {
    document.querySelector('.react-flow__controls-fitview')?.click();
    let previous = '';
    let stableSince = Date.now();
    let lastGeometry = null;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (attempt > 0 && attempt % 20 === 0) document.querySelector('.react-flow__controls-fitview')?.click();
      // The inspector narrows the canvas on CI; use the actual bottom-left
      // control and drag into the open space instead of moving off-canvas.
      const handle = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}] .wb-resize-handle.bottom.left');
      const corner = handle?.getBoundingClientRect();
      const canvas = document.querySelector('.react-flow__pane')?.getBoundingClientRect();
      const visible = Boolean(handle && getComputedStyle(handle).visibility === 'visible');
      if (!visible && attempt % 20 === 0) {
        // Fit view can clear selection while the inspector remains open. Select the
        // document again before attempting the same direct resize a user would.
        document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]')?.click();
      }
      const key = corner && canvas ? JSON.stringify({ x: Math.round(corner.x), y: Math.round(corner.y), cx: Math.round(canvas.x), cy: Math.round(canvas.y) }) : '';
      if (key !== previous) stableSince = Date.now();
      previous = key;
      const x = corner && Math.round(corner.left + corner.width / 2);
      const y = corner && Math.round(corner.top + corner.height / 2);
      const reachable = x != null && y != null && document.elementFromPoint(x, y)?.closest('.wb-resize-handle');
      lastGeometry = { corner: corner && { x: corner.x, y: corner.y }, canvas: canvas && { x: canvas.x, y: canvas.y, right: canvas.right, bottom: canvas.bottom }, visible, reachable: Boolean(reachable), stableMs: Date.now() - stableSince };
      if (visible && reachable && Date.now() - stableSince > 600 && corner && canvas && x > canvas.left && y > canvas.top && x < canvas.right && y < canvas.bottom) {
        const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
        const size = node && getComputedStyle(node);
        // React Flow may finish a fit-view zoom after this handle settles.
        // Compare layout dimensions, not zoomed screen coordinates.
        return { x, y, width: size && parseFloat(size.width), height: size && parseFloat(size.height) };
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Direct resize handle never settled inside the canvas: ' + JSON.stringify(lastGeometry));
  })()`);
  const dragResizeHandle = async (point: { x: number; y: number }) => {
    window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y, movementX: 0, movementY: 0 });
    await pause(120);
    window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', x: point.x, y: point.y, clickCount: 1 });
    await pause(120);
    for (let step = 1; step <= 8; step++) {
      const x = point.x - step * 6;
      const y = point.y + step * 4;
      window.webContents.sendInputEvent({ type: 'mouseMove', x, y, movementX: -6, movementY: 4 });
      await pause(70);
    }
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: point.x - 48, y: point.y + 32, clickCount: 1 });
    await pause(250);
  };
  await dragResizeHandle(resizeHandle);
  const renderedSize = async () => runRenderer(`(() => {
    const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
    const style = node && getComputedStyle(node);
    return { width: style && parseFloat(style.width), height: style && parseFloat(style.height) };
  })()`);
  const firstRender = await renderedSize();
  if (firstRender.width === resizeHandle.width && firstRender.height === resizeHandle.height) {
    // On a busy Windows runner the first synthetic pointer sequence can miss the
    // handle. Retry only when the renderer itself did not resize the node.
    const secondHandle = await runRenderer(`(async () => {
      const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
      node?.click();
      for (let attempt = 0; attempt < 80; attempt++) {
        const handle = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}] .wb-resize-handle.bottom.left');
        const rect = handle?.getBoundingClientRect();
        const x = rect && Math.round(rect.left + rect.width / 2);
        const y = rect && Math.round(rect.top + rect.height / 2);
        if (x != null && y != null && document.elementFromPoint(x, y)?.closest('.wb-resize-handle')) return { x, y };
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Direct resize retry handle is not reachable.');
    })()`);
    await dragResizeHandle(secondHandle);
  }
  let handleSaved = whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id);
  for (let attempt = 0; attempt < 160 && handleSaved?.width === 320 && handleSaved?.height === 160; attempt++) {
    await pause(50);
    handleSaved = whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id);
  }
  if (!handleSaved || !handleSaved.width || !handleSaved.height || (handleSaved.width === 320 && handleSaved.height === 160))
    throw new Error('Direct resize was not automatically persisted: ' + JSON.stringify(await runRenderer(`(() => ({
      node: (() => { const element = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
        return element ? { width: element.style.width, height: element.style.height, selected: element.classList.contains('selected') } : null; })(),
      size: [...document.querySelectorAll('.wb-size-fields input')].map((input) => input.value),
      status: document.querySelector('.wb-move-draft')?.textContent?.slice(0, 180),
      error: document.querySelector('.wb-view [role="alert"]')?.textContent?.slice(0, 180)
    }))()`)));
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Whiteboard reload timeout: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === ${JSON.stringify(`${projectName} auswählen`)}), 'project choice');
    choice.click();
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Whiteboard'), 'whiteboard navigation');
    nav.click();
    const resized = await wait(() => document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]'), 'persisted resized node');
    if (Math.round(parseFloat(resized.style.width)) !== ${handleSaved.width} || Math.round(parseFloat(resized.style.height)) !== ${handleSaved.height})
      throw new Error('Direct resize dimensions were not rendered after app reload.');
    return true;
  })()`);

  // Draw a free annotation on the real Flow canvas. It must remain local until accepted.
  const freeLineDrag = await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Free-line UI timeout: ' + label);
    };
    const tool = await wait(() => [...document.querySelectorAll('.wb-shape-rail button')].find((button) => button.textContent?.trim() === 'Linie'), 'line tool');
    if (tool.disabled || tool.tabIndex < 0) throw new Error('Line tool has no keyboard route.');
    tool.click();
    const overlay = await wait(() => document.querySelector('.wb-line-draw-surface'), 'drawing surface');
    overlay.scrollIntoView({ block: 'center', inline: 'nearest' });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const box = overlay.getBoundingClientRect();
    const left = Math.max(0, box.left);
    const top = Math.max(0, box.top);
    const width = Math.min(window.innerWidth, box.right) - left;
    const height = Math.min(window.innerHeight, box.bottom) - top;
    if (width < 180 || height < 130) throw new Error('Drawing surface is not sufficiently visible for pointer input.');
    return { x1: Math.round(left + width * .25), y1: Math.round(top + height * .28),
      x2: Math.round(left + width * .60), y2: Math.round(top + height * .58) };
  })()`);
  if (whiteboardFreeLines(store, project.id).length) throw new Error('Entering line mode wrote to the database.');
  await runRenderer(`(() => {
    window.__whiteboardPointerTrace = [];
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture', 'mouseup']) {
      document.addEventListener(type, (event) => {
        const trace = window.__whiteboardPointerTrace;
        if (trace.length >= 30) return;
        trace.push({ type, pointerId: event.pointerId ?? null, buttons: event.buttons,
          target: event.target?.className?.baseVal ?? event.target?.className ?? null });
      }, true);
    }
    return true;
  })()`);
  window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', x: freeLineDrag.x1, y: freeLineDrag.y1, clickCount: 1 });
  await pause(70);
  for (let step = 1; step <= 6; step++) {
    const x = Math.round(freeLineDrag.x1 + (freeLineDrag.x2 - freeLineDrag.x1) * step / 6);
    const y = Math.round(freeLineDrag.y1 + (freeLineDrag.y2 - freeLineDrag.y1) * step / 6);
    window.webContents.sendInputEvent({ type: 'mouseMove', x, y, movementX: x - freeLineDrag.x1, movementY: y - freeLineDrag.y1,
      modifiers: ['leftbuttondown'] });
    await pause(35);
  }
  window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: freeLineDrag.x2, y: freeLineDrag.y2, clickCount: 1 });
  const draftBounds = await runRenderer(`(async () => {
    let lastBounds = null;
    for (let attempt = 0; attempt < 80; attempt++) {
      const draft = document.querySelector('.wb-free-line.is-draft .wb-free-line-stroke');
      const save = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Linie übernehmen'));
      if (draft) {
        if (!/^M[^MLCQZ]+L[^MLCQZ]+$/i.test(draft.getAttribute('d') ?? '')) throw new Error('Free line is not straight.');
        const box = draft.getBoundingClientRect();
        lastBounds = { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
      }
      if (draft && save && !save.disabled) {
        if (Math.abs(lastBounds.left - ${freeLineDrag.x1}) <= 18 && Math.abs(lastBounds.top - ${freeLineDrag.y1}) <= 18
          && Math.abs(lastBounds.right - ${freeLineDrag.x2}) <= 18 && Math.abs(lastBounds.bottom - ${freeLineDrag.y2}) <= 18) return lastBounds;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Pointer drag did not produce an aligned free-line draft: ' + JSON.stringify({ expected: ${JSON.stringify(freeLineDrag)}, lastBounds,
      path: document.querySelector('.wb-free-line.is-draft .wb-free-line-stroke')?.getAttribute('d'),
      inspector: document.querySelector('.wb-inspector')?.textContent?.slice(0, 300),
      pointerTrace: window.__whiteboardPointerTrace }));
  })()`);
  if (Math.abs(draftBounds.left - freeLineDrag.x1) > 18 || Math.abs(draftBounds.top - freeLineDrag.y1) > 18
    || Math.abs(draftBounds.right - freeLineDrag.x2) > 18 || Math.abs(draftBounds.bottom - freeLineDrag.y2) > 18)
    throw new Error('Free-line draft is not aligned with the pointer path: ' + JSON.stringify({ draftBounds, freeLineDrag }));
  const pointerTrace = await runRenderer('window.__whiteboardPointerTrace');
  if (!pointerTrace.some((event: { type: string; buttons: number }) => event.type === 'pointermove' && event.buttons === 1)
    || !pointerTrace.some((event: { type: string }) => event.type === 'pointerup'))
    throw new Error('Pointer drag was not completed with the left button held: ' + JSON.stringify(pointerTrace));
  if (whiteboardFreeLines(store, project.id).length) throw new Error('Free-line drag wrote before acceptance.');
  await runRenderer(`(async () => {
    const group = (name) => document.querySelector('.wb-inspector [role="group"][aria-label="' + name + '"]');
    [...group('Linienstil').querySelectorAll('button')].find((button) => button.textContent?.includes('Gestrichelt'))?.click();
    [...group('Pfeilende').querySelectorAll('button')].find((button) => button.textContent?.includes('Mit Pfeil'))?.click();
    for (let attempt = 0; attempt < 80; attempt++) {
      const dashed = [...group('Linienstil').querySelectorAll('button')].find((button) => button.textContent?.includes('Gestrichelt'));
      const arrow = [...group('Pfeilende').querySelectorAll('button')].find((button) => button.textContent?.includes('Mit Pfeil'));
      if (dashed?.getAttribute('aria-pressed') === 'true' && arrow?.getAttribute('aria-pressed') === 'true') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const save = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Linie übernehmen'));
    save?.click();
    for (let attempt = 0; attempt < 80; attempt++) {
      if (!document.querySelector('.wb-free-line.is-draft') && document.querySelector('.wb-free-line-hit')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Free-line save did not finish.');
  })()`);
  const savedFreeLines = whiteboardFreeLines(store, project.id);
  if (savedFreeLines.length !== 1 || savedFreeLines[0]?.lineStyle !== 'dashed' || savedFreeLines[0]?.endMarker !== 'arrow')
    throw new Error('Free line style did not persist.');
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Free-line reload timeout: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((item) => item.getAttribute('aria-label') === ${JSON.stringify(`${projectName} auswählen`)}), 'project choice');
    choice.click();
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((item) => item.querySelector('.nav-label')?.textContent?.trim() === 'Whiteboard'), 'whiteboard navigation');
    nav.click();
    const hit = await wait(() => document.querySelector('.wb-free-line-hit'), 'persisted line');
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await wait(() => document.querySelector('.wb-inspector h3')?.textContent === 'Freie Linie', 'line inspector');
    const group = document.querySelector('.wb-inspector [role="group"][aria-label="Linienstil"]');
    [...group.querySelectorAll('button')].find((button) => button.textContent?.includes('Durchgezogen'))?.click();
    await wait(() => [...group.querySelectorAll('button')].find((button) => button.textContent?.includes('Durchgezogen'))?.getAttribute('aria-pressed') === 'true', 'solid line selection');
    const update = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Änderung speichern'));
    update?.click();
    await wait(() => document.querySelector('.wb-free-line-stroke')?.getAttribute('stroke-dasharray') !== '6 4', 'updated line style');
    return true;
  })()`);
  for (let attempt = 0; attempt < 80 && whiteboardFreeLines(store, project.id)[0]?.lineStyle !== 'solid'; attempt++) await pause(50);
  if (whiteboardFreeLines(store, project.id)[0]?.lineStyle !== 'solid') throw new Error('Free-line update did not persist.');
  await runRenderer(`(async () => {
    window.confirm = () => true;
    const remove = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Linie entfernen'));
    if (!remove) throw new Error('Free-line deletion action missing.');
    remove.click();
    for (let attempt = 0; attempt < 80; attempt++) {
      if (!document.querySelector('.wb-free-line-hit')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Free-line deletion did not update the canvas.');
  })()`);
  if (whiteboardFreeLines(store, project.id).length) throw new Error('Free-line deletion did not persist.');

  const standaloneRepo = join(root, 'standalone-line-repo');
  mkdirSync(standaloneRepo, { recursive: true });
  git(standaloneRepo, ['init', '-q']);
  const standaloneProject = store.createProject({ name: 'Standalone line board', path: standaloneRepo });
  createWhiteboardFreeLine(store, { projectId: standaloneProject.id, x1: 20, y1: 30, x2: 200, y2: 30 });
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await runRenderer(`(async () => {
    let picker;
    for (let attempt = 0; attempt < 80; attempt++) {
      picker = document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)');
      if (picker) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!picker) throw new Error('Standalone project picker is missing.');
    picker.click();
    for (let attempt = 0; attempt < 80; attempt++) {
      const choice = [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
        .find((button) => button.getAttribute('aria-label') === 'Standalone line board auswählen');
      if (choice) { choice.click(); break; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    for (let attempt = 0; attempt < 80 && !document.querySelector('.sidebar-projects .project-switcher-trigger')?.textContent?.includes('Standalone line board'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    for (let attempt = 0; attempt < 80; attempt++) {
      const nav = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
        .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Whiteboard');
      if (nav) { nav.click(); break; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    for (let attempt = 0; attempt < 80; attempt++) {
      if (document.querySelector('.wb-free-line-hit') && document.querySelector('.wb-shape-rail') && !document.querySelector('.wb-proposal-node')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('A board containing only a free line fell back to the repository preview: ' + JSON.stringify({
      project: document.querySelector('.sidebar-projects .project-switcher-trigger')?.textContent?.trim(),
      view: document.querySelector('.wb-view')?.textContent?.slice(0, 260),
      line: Boolean(document.querySelector('.wb-free-line-hit')),
      rail: Boolean(document.querySelector('.wb-shape-rail')),
      repo: Boolean(document.querySelector('.wb-proposal-node')) }));
  })()`);

  // Several edits are saved as one step, taken back as one step, and refused as a whole once the board moved on.
  const [coin, price, dispense] = ['Coin slot', 'Price', 'Dispense'].map((title, index) =>
    createWhiteboardNode(store, { projectId: standaloneProject.id, title, x: 900 + index * 300, y: 900, planState: 'draft' }));
  createWhiteboardEdge(store, { projectId: standaloneProject.id, sourceId: coin!.id, targetId: dispense!.id, planState: 'draft' });
  const places = () => { const board = whiteboardSnapshot(store, standaloneProject.id);
    return JSON.stringify([board.nodes.map((item) => [item.title, item.x, item.y]).sort(), board.edges.map((item) => [item.sourceId, item.targetId]).sort()]); };
  const placed = places();
  const lineToDispense = whiteboardSnapshot(store, standaloneProject.id).edges.find((item) => item.targetId === dispense!.id)!;
  const added = randomUUID();
  const editSet = [
    { kind: 'update-node', id: price!.id, base: { x: price!.x, y: price!.y }, x: 900, y: 1100 },
    { kind: 'create-node', id: added, title: 'Return change', x: 1200, y: 1100 },
    { kind: 'create-edge', id: randomUUID(), sourceId: price!.id, targetId: added },
    { kind: 'delete-edge', id: lineToDispense.id, expectedUpdatedAt: lineToDispense.updatedAt },
    { kind: 'delete-node', id: dispense!.id, expectedUpdatedAt: dispense!.updatedAt },
  ];
  const applyEdits = () => runRenderer(`window.studio.applyWhiteboardChanges(${JSON.stringify({ projectId: standaloneProject.id, changes: editSet })}).then(() => 'saved', String)`);
  if (await applyEdits() !== 'saved') throw new Error('The edit set was not saved.');
  const edited = places();
  if (!edited.includes('Return change') || edited.includes('Dispense')) throw new Error('The edit set was saved incompletely.');
  if (!String(await applyEdits()).includes(WHITEBOARD_CHANGES_CONFLICT) || places() !== edited) throw new Error('An outdated edit set left something behind.');
  await runRenderer(`window.studio.stepWhiteboard(${JSON.stringify({ projectId: standaloneProject.id, direction: 'undo' })})`);
  if (places() !== placed) throw new Error('One undo did not take back the whole edit set.');

  // A sub-board is a level of its own: made, named, opened, filled, left at the same place, and still there after a reload.
  await runRenderer(`(async () => {
    const wait = async (check, label) => { for (let attempt = 0; attempt < 100; attempt++) { const found = check(); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error('Sub-board: ' + label); };
    // The project picker hands its focus back one frame after it closed. A window in the background draws about one frame a second.
    for (let frame = 0; frame < 2; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
    (await wait(() => document.querySelector('.wb-tool-add'), 'palette button missing')).click();
    (await wait(() => document.querySelector('[data-wb-tool="board"]:not(:disabled)'), 'palette entry missing')).click();
    await wait(() => document.activeElement?.closest('.wb-node-board') && document.activeElement.selectionEnd > 0, 'name is not ready to be overwritten');
    return true;
  })()`);
  await window.webContents.insertText('Ticket machine');
  const subBoard = () => whiteboardSnapshot(store, standaloneProject.id).nodes.find((item) => item.subBoard);
  for (let attempt = 0; attempt < 80 && subBoard()?.title !== 'Ticket machine'; attempt++) await pause(50);
  if (subBoard()?.title !== 'Ticket machine') throw new Error('The sub-board or its name was not saved: ' + JSON.stringify(subBoard()));
  const camera = () => runRenderer(`document.querySelector('.react-flow__viewport')?.style.transform`);
  const openLevel = (selector: string, heading: string) => runRenderer(`(async () => {
    const wait = async (check, label) => { for (let attempt = 0; attempt < 100; attempt++) { const found = check(); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error('Sub-board: ' + label); };
    (await wait(() => document.querySelector(${JSON.stringify(selector)}), 'way to ${heading} missing')).click();
    await wait(() => document.querySelector('.wb-heading h2')?.textContent === ${JSON.stringify(heading)} && !document.querySelector('[data-level-change]'), '${heading} did not open');
    await new Promise((resolve) => setTimeout(resolve, 400));
    return true;
  })()`);
  const cameraBefore = await camera();
  await openLevel('.wb-sub-board-open', 'Ticket machine');
  if (await runRenderer(`document.querySelectorAll('.react-flow__node').length`) !== 0) throw new Error('A new sub-board shows boxes of the main board.');
  await runRenderer(`document.querySelector('.wb-welcome button')?.click()`);
  await runRenderer(`(async () => { for (let attempt = 0; attempt < 100; attempt++) { if (document.activeElement?.matches('.wb-node textarea')) return true; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error('Sub-board: note editor did not open'); })()`);
  await window.webContents.insertText('Check the coin slot');
  const inner = () => whiteboardSnapshot(store, standaloneProject.id).nodes.find((item) => item.title === 'Check the coin slot');
  for (let attempt = 0; attempt < 80 && !inner(); attempt++) await pause(50);
  if (!inner() || inner()!.boardId !== subBoard()!.id) throw new Error('The note was not saved on the open level.');
  await openLevel('.wb-path-back', 'Whiteboard');
  if (await camera() !== cameraBefore) throw new Error(`Leaving the sub-board moved the main board: ${cameraBefore} / ${await camera()}`);
  if (await runRenderer(`document.querySelector('.wb-canvas, .react-flow')?.textContent?.includes('Check the coin slot')`)) throw new Error('The main board shows a box of the sub-board.');
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await runRenderer(`(async () => {
    const wait = async (check, label) => { for (let attempt = 0; attempt < 100; attempt++) { const found = check(); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error('Sub-board after reload: ' + label); };
    (await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker')).click();
    (await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((button) => button.getAttribute('aria-label') === 'Standalone line board auswählen'), 'project choice')).click();
    (await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Whiteboard'), 'navigation')).click();
    const box = await wait(() => document.querySelector('.wb-node-board'), 'box missing');
    if (!box.textContent.includes('Ticket machine') || !box.textContent.includes('1 Element')) throw new Error('Sub-board after reload: ' + box.textContent);
    return true;
  })()`);
  // The note goes one level up through its own bar and preview, and one undo puts it back.
  const levelBefore = JSON.stringify([inner()!.boardId, inner()!.x, inner()!.y]);
  await openLevel('.wb-sub-board-open', 'Ticket machine');
  await runRenderer(`(async () => {
    const wait = async (check, label) => { for (let attempt = 0; attempt < 100; attempt++) { const found = check(); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 50)); } throw new Error('Moving a box up: ' + label); };
    (await wait(() => document.querySelector('.react-flow__node.wb-node'), 'note missing')).click();
    (await wait(() => document.querySelector('[data-wb-move="open"]:not(:disabled)'), 'button missing')).click();
    const form = await wait(() => document.querySelector('.wb-move'), 'preview missing');
    [...form.querySelectorAll('input[type=radio]')].at(-1).click();
    (await wait(() => document.querySelector('.wb-move .primary-button:not(:disabled)'), 'confirmation missing')).click();
    return true;
  })()`);
  for (let attempt = 0; attempt < 80 && inner()!.boardId; attempt++) await pause(50);
  if (inner()!.boardId) throw new Error('The note did not move to the main board.');
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 100 && document.querySelector('.wb-move'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    await window.studio.stepWhiteboard(${JSON.stringify({ projectId: standaloneProject.id, direction: 'undo' })});
    return true;
  })()`);
  if (JSON.stringify([inner()!.boardId, inner()!.x, inner()!.y]) !== levelBefore) throw new Error('One undo did not put the note back.');

  // Exercise the new free-planning path against the real preload and IPC using
  // a separate synthetic repository. No existing project data is touched.
  const planningRepo = join(root, 'free-planning-repo');
  mkdirSync(planningRepo, { recursive: true });
  writeFileSync(join(planningRepo, 'README.md'), '# Synthetic free planning project\n');
  git(planningRepo, ['init', '-q']);
  git(planningRepo, ['add', '--', 'README.md']);
  git(planningRepo, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic planning source']);
  const planningProject = store.createProject({ name: 'Atlas planning', path: planningRepo });
  await new Promise<void>((resolve) => { window.webContents.once('did-finish-load', () => resolve()); window.webContents.reload(); });
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Free-planning UI timeout: ' + label);
    };
    const picker = await wait(() => document.querySelector('.sidebar-projects .project-switcher-trigger:not(.is-compact)'), 'project picker');
    picker.click();
    const choice = await wait(() => [...document.querySelectorAll('.project-switcher-panel .project-switcher-project > button:first-child')]
      .find((button) => button.getAttribute('aria-label') === 'Atlas planning auswählen'), 'project choice');
    choice.click();
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Whiteboard'), 'whiteboard navigation');
    nav.click();
    await wait(() => document.querySelector('.wb-welcome')?.textContent?.includes('Hier beginnt der Plan'), 'empty planning canvas');
    if (document.querySelector('.wb-proposal-node, .wb-source-inspector') || !document.querySelector('.wb-shape-rail'))
      throw new Error('An empty Whiteboard opened in repository mode instead of free planning.');
    const note = [...document.querySelectorAll('.wb-welcome button')].find((button) => button.textContent?.includes('Notiz beginnen'));
    if (!note) throw new Error('Free-planning note action is missing.');
    note.click();
    const editor = await wait(() => document.querySelector('.wb-inspector textarea[maxlength="2121"]'), 'note editor');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter.call(editor, 'Release outline\\nReview visual changes before shipping');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(() => document.querySelector('.wb-node-draft')?.textContent?.includes('Release outline'), 'automatic draft save');
    return true;
  })()`);
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Free-planning UI timeout: ' + label);
    };
    const button = (label) => [...document.querySelectorAll('.wb-inspector button')].find((item) => item.textContent?.includes(label));
    await wait(() => document.querySelector('.wb-node-draft')?.textContent?.includes('Release outline') && button('In Plan übernehmen'), 'persisted planning draft');
    if (getComputedStyle(document.querySelector('.wb-node-draft')).position !== 'absolute')
      throw new Error('A note can offset the next node from its connection handles.');
    if (button('Als Aufgabe ins Board')) throw new Error('An unaccepted planning draft became promotable.');
    return true;
  })()`);
  const planningDraft = whiteboardSnapshot(store, planningProject.id).nodes;
  if (planningDraft.length !== 1 || planningDraft[0]?.planState !== 'draft' || planningDraft[0]?.title !== 'Release outline')
    throw new Error('Free-planning note was not persisted as a draft.');
  await runRenderer(`(async () => {
    const button = (label) => [...document.querySelectorAll('.wb-inspector button, .wb-shape-rail button')].find((item) => item.textContent?.trim() === label);
    button('In Plan übernehmen')?.click();
    for (let attempt = 0; attempt < 80; attempt++) {
      if (!document.querySelector('.wb-node-draft') && document.querySelector('.wb-node')?.textContent?.includes('Release outline')) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (document.querySelector('.wb-node-draft')) throw new Error('Planning note remained a draft after explicit approval.');
    window.confirm = () => true;
    document.querySelector('.wb-selection-clear')?.click();
    for (let attempt = 0; attempt < 60 && document.querySelector('.wb-selection-bar'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    document.querySelector('.wb-tool-add')?.click();
    for (let attempt = 0; attempt < 80 && !document.querySelector('.wb-tool-palette [data-wb-tool="section"]'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const sectionTool = document.querySelector('.wb-tool-palette [data-wb-tool="section"]');
    if (!sectionTool) throw new Error('Planning section tool did not open.');
    sectionTool.click();
    for (let attempt = 0; attempt < 80; attempt++) {
      if (document.querySelector('.react-flow__node[data-id^="whiteboard-section:"]') && document.querySelector('.wb-inspector h3')?.textContent === 'Bereich') return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Planning section was not created or shown through the UI.');
  })()`);
  const planningResult = whiteboardSnapshot(store, planningProject.id);
  if (planningResult.nodes.length !== 1 || planningResult.nodes[0]?.planState !== 'accepted' || planningResult.sections?.length !== 1)
    throw new Error('Free-planning note approval or section creation did not persist.');

  // A checklist is edited on the canvas while its contextual tools replace
  // the generic shape library. It remains a draft until explicitly accepted.
  const checklistUiResult = await runRenderer(`(async () => { try {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Checklist UI timeout: ' + label);
    };
    const rail = await wait(() => document.querySelector('.wb-selection-bar'), 'section tools');
    const list = [...rail.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Liste');
    if (!list) throw new Error('Selected section has no checklist action.');
    list.click();
    const title = await wait(() => document.querySelector('.wb-unsaved-node .wb-checklist-title'), 'inline checklist title');
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    inputSetter.call(title, 'Release checklist');
    title.dispatchEvent(new Event('input', { bubbles: true }));
    const add = [...document.querySelectorAll('.wb-selection-bar button')].find((item) => item.textContent?.trim() === 'Aufgabe');
    add?.click();
    const task = await wait(() => document.querySelector('.wb-unsaved-node input[aria-label="Aufgabe 1"]'), 'first checklist task');
    inputSetter.call(task, 'Review the draft with the team');
    task.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(() => document.querySelector('.wb-node-checklist:not(.wb-unsaved-node) .wb-checklist-title')?.value === 'Release checklist', 'saved checklist');
    return true;
  } catch (error) { return 'CHECKLIST_UI_ERROR: ' + String(error) + ' / ' + JSON.stringify({
    inspector: document.querySelector('.wb-inspector')?.textContent?.slice(0, 400),
    node: document.querySelector('.wb-node-checklist')?.textContent?.slice(0, 250),
    unsaved: Boolean(document.querySelector('.wb-unsaved-node')),
    alert: document.querySelector('[role="alert"]')?.textContent?.slice(0, 200) }); } })()`);
  if (typeof checklistUiResult === 'string') throw new Error(checklistUiResult);
  const checklistDraft = whiteboardSnapshot(store, planningProject.id).nodes.find((item) => item.contentKind === 'checklist');
  if (!checklistDraft || checklistDraft.planState !== 'draft' || checklistDraft.checklistItems?.[0]?.text !== 'Review the draft with the team')
    throw new Error('Inline checklist did not persist as a planning draft.');
  // Undo and redo go through the real buttons, IPC and database.
  const stepChecklist = (index: 0 | 1, present: boolean) => runRenderer(`(async () => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (Boolean(document.querySelector('.wb-node-checklist')) === ${present} && (!${present} || document.querySelectorAll('.wb-step')[1]?.disabled)) return;
      const button = document.querySelectorAll('.wb-step')[${index}];
      if (button && !button.disabled) button.click();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Whiteboard step ${index} did not reach the expected board.');
  })()`);
  await stepChecklist(0, false);
  const undone = whiteboardSnapshot(store, planningProject.id);
  if (undone.nodes.some((item) => item.id === checklistDraft.id) || !undone.sections?.length)
    throw new Error('Undo did not remove exactly the new checklist.');
  await stepChecklist(1, true);
  const redone = whiteboardSnapshot(store, planningProject.id).nodes.find((item) => item.id === checklistDraft.id);
  if (redone?.planState !== 'draft' || JSON.stringify(redone.checklistItems) !== JSON.stringify(checklistDraft.checklistItems))
    throw new Error('Redo did not restore the same checklist draft.');
  const checklistCapturePath = process.env.BRANCHLOOM_WHITEBOARD_CHECKLIST_CAPTURE;
  if (checklistCapturePath) {
    window.setSize(1440, 900);
    await runRenderer(`(async () => {
      await new Promise((resolve) => setTimeout(resolve, 220));
      document.querySelector('.react-flow__controls-fitview')?.click();
      await new Promise((resolve) => setTimeout(resolve, 650));
      document.querySelector('.wb-node-checklist')?.click();
      for (let attempt = 0; attempt < 60 && !document.querySelector('.wb-selection-bar'); attempt++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (!document.querySelector('.wb-selection-bar')) throw new Error('Checklist contextual tools are missing from the capture.');
    })()`);
    if (process.env.BRANCHLOOM_WHITEBOARD_CHECKLIST_CAPTURE_DARK === '1') {
      await runRenderer(`(async () => {
        const toggle = document.querySelector('.theme-toggle');
        if (!toggle) throw new Error('Checklist theme toggle is missing.');
        if (document.documentElement.dataset.theme !== 'dark') toggle.click();
        for (let attempt = 0; attempt < 60 && document.documentElement.dataset.theme !== 'dark'; attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        if (document.documentElement.dataset.theme !== 'dark') throw new Error('Checklist dark theme did not activate.');
      })()`);
    }
    window.showInactive();
    await new Promise((resolve) => setTimeout(resolve, 350));
    writeFileSync(checklistCapturePath, (await window.webContents.capturePage()).toPNG());
    window.hide();
  }
  await runRenderer(`(async () => {
    const button = () => [...document.querySelectorAll('.wb-inspector button')].find((item) => item.textContent?.includes('In Plan übernehmen'));
    for (let attempt = 0; attempt < 120 && (!button() || button().disabled); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!button() || button().disabled) throw new Error('Saved checklist has no ready explicit plan action.');
    button().click();
    return true;
  })()`);
  for (let attempt = 0; attempt < 120 && whiteboardSnapshot(store, planningProject.id).nodes.find((item) => item.id === checklistDraft.id)?.planState !== 'accepted'; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  if (whiteboardSnapshot(store, planningProject.id).nodes.find((item) => item.id === checklistDraft.id)?.planState !== 'accepted')
    throw new Error('Checklist approval did not persist.');

  // Follow one idea through the actual renderer, preload, and IPC. The note
  // remains a sketch until the user accepts it and explicitly creates a card.
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Idea-to-Whiteboard UI timeout: ' + label);
    };
    await wait(() => {
      const savedChecklist = document.querySelector('.wb-node-checklist:not(.wb-node-draft)');
      return savedChecklist && document.querySelector('.wb-inspector')?.textContent?.includes('Alle Änderungen gespeichert');
    }, 'checklist approval settled');
    const nav = await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Ideenraum'), 'ideas navigation');
    nav.click();
    const input = await wait(() => document.querySelector('.ideas-note-field textarea'), 'idea editor');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter.call(input, 'Smoke idea: reviewed onboarding');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const save = await wait(() => [...document.querySelectorAll('.ideas-editor-foot button')]
      .find((button) => button.textContent?.includes('Notiz festhalten') && !button.disabled), 'idea save');
    save.click();
    const placed = await wait(() => [...document.querySelectorAll('.ideas-note')]
      .find((note) => note.textContent?.includes('Smoke idea: reviewed onboarding')), 'saved idea');
    const place = [...placed.querySelectorAll('button')].find((button) => button.textContent?.includes('Auf Whiteboard'));
    if (!place) throw new Error('Saved idea has no Whiteboard action.');
    place.click();
    await wait(() => document.querySelector('.wb-inspector')?.textContent?.includes('Ursprung: Idee aus dem Ideenraum')
      && document.querySelector('.wb-node-draft')?.textContent?.includes('Smoke idea: reviewed onboarding'), 'linked draft');
    return true;
  })()`);
  const [idea] = listIdeas(store, planningProject.id);
  const ideaDraft = whiteboardSnapshot(store, planningProject.id).nodes.find((item) => item.sourceIdeaId === idea?.id);
  if (!idea || !ideaDraft || ideaDraft.planState !== 'draft' || ideaDraft.reference?.kind !== 'idea'
    || store.snapshot(planningProject.id).cards.length || store.snapshot(planningProject.id).sessions.length)
    throw new Error('An idea draft created a task or agent run before acceptance.');
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Idea promotion UI timeout: ' + label + ' / ' + document.querySelector('.wb-inspector')?.textContent?.slice(-700));
    };
    const inspectorButton = (label) => [...document.querySelectorAll('.wb-inspector button')]
      .find((button) => button.textContent?.trim() === label);
    if (inspectorButton('Als Aufgabe ins Board')) throw new Error('Unaccepted idea is already promotable.');
    inspectorButton('In Plan übernehmen')?.click();
    const promote = await wait(() => { const action = inspectorButton('Als Aufgabe ins Board'); return action && !action.disabled ? action : null; }, 'accepted idea promotion');
    promote.click();
    const previewAction = await wait(() => inspectorButton('Übernahmevorschau prüfen'), 'task preview action');
    previewAction.click();
    const preview = await wait(() => document.querySelector('.wb-promotion-preview[aria-label="Übernahmevorschau"]'), 'task preview');
    if (!preview.textContent?.includes('Smoke idea: reviewed onboarding') ||
        !preview.textContent?.includes('Neue Aufgabe') || !preview.textContent?.includes('Ideenraum') ||
        (await window.studio.snapshot(${JSON.stringify(planningProject.id)})).cards.length !== 0)
      throw new Error('Task preview did not describe the idea, action, and unchanged Board before confirmation.');
    return true;
  })()`);
  const promotionCapturePath = process.env.BRANCHLOOM_WHITEBOARD_PROMOTION_CAPTURE;
  if (promotionCapturePath) {
    const captureWidth = Number(process.env.BRANCHLOOM_WHITEBOARD_PROMOTION_WIDTH ?? 1440);
    const captureHeight = Number(process.env.BRANCHLOOM_WHITEBOARD_PROMOTION_HEIGHT ?? 900);
    window.setSize(captureWidth, captureHeight);
    window.showInactive();
    await runRenderer(`(async () => {
      if (${JSON.stringify(process.env.BRANCHLOOM_WHITEBOARD_PROMOTION_DARK === '1')} && document.documentElement.dataset.theme !== 'dark')
        document.querySelector('.theme-toggle')?.click();
      document.querySelector('.wb-promotion-preview')?.scrollIntoView({ block: 'center' });
      await new Promise((resolve) => setTimeout(resolve, 500));
      return true;
    })()`);
    writeFileSync(promotionCapturePath, (await window.webContents.capturePage()).toPNG());
    window.hide();
    window.setSize(1440, 900);
  }
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Idea promotion UI timeout: ' + label);
    };
    const create = await wait(() => [...document.querySelectorAll('.wb-inspector button')]
      .find((button) => button.textContent?.trim() === 'Aufgabe anlegen'), 'task confirmation');
    if (create.disabled) throw new Error('Accepted idea has no manual destination.');
    create.click();
    let cardSaved = false;
    for (let attempt = 0; attempt < 160; attempt++) {
      cardSaved = (await window.studio.snapshot(${JSON.stringify(planningProject.id)})).cards.length === 1;
      if (cardSaved) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!cardSaved) throw new Error('Idea card was not saved through the UI.');
    return true;
  })()`);
  const promotedIdea = listIdeas(store, planningProject.id).find((item) => item.id === idea.id);
  const promotedNode = whiteboardSnapshot(store, planningProject.id).nodes.find((item) => item.id === ideaDraft.id);
  const cards = store.snapshot(planningProject.id).cards;
  if (cards.length !== 1 || !promotedIdea || promotedIdea.cardId !== cards[0]?.id ||
    promotedNode?.reference?.kind !== 'card' || promotedNode.reference.cardId !== cards[0].id ||
    promotedNode.planState !== 'accepted' || store.snapshot(planningProject.id).sessions.length)
    throw new Error('The idea and Whiteboard did not converge on one manually created card.');
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 120; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Shared task UI timeout: ' + label);
    };
    const cardId = ${JSON.stringify(cards[0]!.id)};
    await wait(() => document.querySelector('.board-card-wrap[data-card-id="' + cardId + '"]'), 'Kanban card');
    const table = await wait(() => [...document.querySelectorAll('.board-layout-switch button')]
      .find((button) => button.textContent?.trim() === 'Tabelle'), 'Table switch');
    table.click();
    await wait(() => document.querySelector('.planner-table-view tr[data-card-id="' + cardId + '"]'), 'same task in Table');
    return true;
  })()`);

  // A saved line is explanatory until the user previews and confirms a real
  // predecessor. Exercise the renderer and IPC against two actual card IDs.
  const successorCard = store.createCard({ projectId: planningProject.id,
    columnId: store.snapshot(planningProject.id).columns[0]!.id, title: 'Synthetic follow-up task' });
  const successorNode = createWhiteboardNode(store, { projectId: planningProject.id,
    title: 'Follow-up plan box', x: 1180, y: 440, planState: 'accepted',
    reference: { kind: 'card', cardId: successorCard.id } });
  const dependencyEdge = createWhiteboardEdge(store, { projectId: planningProject.id,
    sourceId: promotedNode.id, targetId: successorNode.id, label: 'planning order', planState: 'accepted' });
  if (cardRunGate(store, successorCard.id).dependencies.length !== 0 || store.snapshot(planningProject.id).sessions.length)
    throw new Error('An explanatory Whiteboard line changed the run gate before confirmation.');
  await runRenderer(`(async () => {
    const wait = async (predicate, label) => {
      for (let attempt = 0; attempt < 160; attempt++) {
        const value = predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Whiteboard dependency UI timeout: ' + label + ' / ' + document.querySelector('.wb-inspector')?.textContent?.slice(-500));
    };
    const navigation = [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')]
      .find((button) => button.querySelector('.nav-label')?.textContent?.trim() === 'Whiteboard');
    if (!navigation) throw new Error('Whiteboard navigation is missing.');
    navigation.click();
    await wait(() => document.querySelector('.wb-inspector')?.textContent?.includes('Smoke idea: reviewed onboarding'), 'returned idea focus');
    const pane = await wait(() => document.querySelector('.wb-canvas .react-flow__pane'), 'planning canvas');
    pane.click();
    const index = await wait(() => document.querySelector('.wb-connection-index'), 'connection list');
    index.querySelector('summary').click();
    const choice = await wait(() => [...index.querySelectorAll('button')]
      .find((button) => button.textContent?.includes(${JSON.stringify(successorCard.title)})), 'exact planning connection');
    choice.click();
    const review = await wait(() => [...document.querySelectorAll('.wb-inspector button')]
      .find((button) => button.textContent?.trim() === 'Startabhängigkeit prüfen'), 'review action');
    review.click();
    const preview = await wait(() => document.querySelector('[aria-label="Startabhängigkeit übernehmen"]'), 'dependency preview');
    if (!preview.textContent?.includes(${JSON.stringify(cards[0]!.title)}) ||
        !preview.textContent?.includes(${JSON.stringify(successorCard.title)}) ||
        !preview.textContent?.includes('startet erst nach') ||
        (await window.studio.cardRunGate(${JSON.stringify(successorCard.id)})).dependencies.length !== 0)
      throw new Error('Dependency preview omitted canonical cards or changed the gate before confirmation.');
    return true;
  })()`);
  const dependencyCapturePath = process.env.BRANCHLOOM_WHITEBOARD_DEPENDENCY_CAPTURE;
  if (dependencyCapturePath) {
    const narrowCapture = process.env.BRANCHLOOM_WHITEBOARD_DEPENDENCY_WIDTH === '430';
    window.setSize(narrowCapture ? 430 : 1440, narrowCapture ? 760 : 900);
    window.showInactive();
    await runRenderer(`(async () => {
      if (${JSON.stringify(process.env.BRANCHLOOM_WHITEBOARD_DEPENDENCY_DARK === '1')} && document.documentElement.dataset.theme !== 'dark')
        document.querySelector('.theme-toggle')?.click();
      document.querySelector('[aria-label="Startabhängigkeit übernehmen"]')?.scrollIntoView({ block: 'center' });
      await new Promise((resolve) => setTimeout(resolve, 500));
      return true;
    })()`);
    writeFileSync(dependencyCapturePath, (await window.webContents.capturePage()).toPNG());
    window.hide();
  }
  await runRenderer(`(async () => {
    const action = [...document.querySelectorAll('[aria-label="Startabhängigkeit übernehmen"] button')]
      .find((button) => button.textContent?.trim() === 'Startabhängigkeit bestätigen');
    if (!action || action.disabled) throw new Error('Dependency confirmation is not available after the preview.');
    action.click();
    for (let attempt = 0; attempt < 160; attempt++) {
      if (document.querySelector('.wb-inspector')?.textContent?.includes('Bestätigte Startabhängigkeit')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Confirmed dependency did not return to the Whiteboard inspector.');
  })()`);
  const confirmedEdge = whiteboardSnapshot(store, planningProject.id).edges.find((item) => item.id === dependencyEdge.id);
  const dependencyGate = cardRunGate(store, successorCard.id);
  if (confirmedEdge?.runDependency?.childCardId !== successorCard.id ||
    confirmedEdge.runDependency.prerequisiteCardId !== cards[0]!.id ||
    !dependencyGate.dependencies.some((item) => item.prerequisiteCardId === cards[0]!.id && item.source === 'whiteboard') ||
    dependencyGate.canStart || store.snapshot(planningProject.id).sessions.length)
    throw new Error('The confirmed Whiteboard line did not block the exact follow-up task without an agent start.');
}

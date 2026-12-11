import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import type { StudioStore } from './store';
import { listIdeas } from './ideas';
import { cardRunGate } from './parallel-runs';
import { createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection, whiteboardSnapshot } from './whiteboard';
import { createWhiteboardFreeLine, whiteboardFreeLines } from './whiteboard-lines';

function git(cwd: string, args: string[]): void {
  execFileSync('git', ['-C', cwd, ...args], { windowsHide: true });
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
  mkdirSync(join(repo, 'src', 'ui'), { recursive: true });
  writeFileSync(join(repo, 'README.md'), '# Synthetic project\n');
  writeFileSync(join(repo, 'src', 'ui', 'Button.tsx'), 'export function Button() { return null; }\n');
  git(repo, ['init', '-q']);
  git(repo, ['add', '--', 'README.md', 'src/ui/Button.tsx']);
  git(repo, ['-c', 'user.name=Branchloom Smoke', '-c', 'user.email=smoke@example.invalid', 'commit', '-qm', 'Synthetic source structure']);
  const libraryCapturePath = process.env.BRANCHLOOM_WHITEBOARD_LIBRARY_CAPTURE;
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
    const open = await wait(() => [...document.querySelectorAll('.wb-heading-actions button')]
      .find((item) => item.textContent?.includes('Git-Struktur ansehen')), 'source mode control');
    open.click();
    await wait(() => document.querySelector('.wb-proposal-node') && document.querySelector('.wb-source-list button'), 'tracked source map');
    if (document.querySelector('.wb-node')?.textContent?.includes('My saved architecture')) throw new Error('Saved board leaked into the source preview.');
    const source = [...document.querySelectorAll('.wb-source-list button')].find((item) => item.textContent?.includes('src'));
    if (!source) throw new Error('Tracked path is absent from the source list.');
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
      window.setSize(captureWidth, captureHeight);
      await runRenderer(`(async () => {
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
      const valid = centered && rect.x1 < box.left - 2 && rect.y1 < box.top - 2 && rect.x2 > box.right + 2 && rect.y2 > box.bottom + 2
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
  await runRenderer(`(async () => {
    const findButton = (label) => [...document.querySelectorAll('.wb-heading-actions button, .wb-shape-rail button, .wb-inspector button')].find((item) => item.textContent?.includes(label));
    findButton('Auswahl beenden')?.click();
    for (let attempt = 0; attempt < 100 && !findButton('Entscheidung'); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    findButton('Entscheidung')?.click();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (document.querySelector('.wb-unsaved-node') && findButton('Entwurf speichern')) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Unsaved node draft is not visible.');
  })()`);
  if (whiteboardSnapshot(store, project.id).nodes.length !== before.nodes.length) throw new Error('A node draft wrote before explicit acceptance.');
  const draftZoom = await runRenderer(`(async () => {
    const zoomOut = document.querySelector('.react-flow__controls-zoomout');
    if (!zoomOut) throw new Error('Whiteboard zoom control is missing.');
    const viewport = document.querySelector('.react-flow__viewport');
    if (!viewport) throw new Error('Whiteboard viewport is missing.');
    // Each control click animates; let it settle before asking for the next zoom step.
    for (let attempt = 0; attempt < 16 && new DOMMatrix(getComputedStyle(viewport).transform).a >= 0.85; attempt++) {
      zoomOut.click();
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
    const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a;
    if (!Number.isFinite(zoom) || zoom >= 0.9) throw new Error('Whiteboard did not zoom out before accepting the draft: ' + zoom);
    return zoom;
  })()`);
  await runRenderer(`(async () => {
    const button = [...document.querySelectorAll('.wb-inspector button')].find((item) => item.textContent?.includes('Entwurf speichern'));
    button?.click();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!document.querySelector('.wb-unsaved-node') && [...document.querySelectorAll('.wb-node')].some((node) => node.textContent?.includes('Neue Entscheidung'))) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Accepted node did not appear on the canvas.');
  })()`);
  await runRenderer(`(async () => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const viewport = document.querySelector('.react-flow__viewport');
    const zoom = viewport ? new DOMMatrix(getComputedStyle(viewport).transform).a : NaN;
    if (!Number.isFinite(zoom) || Math.abs(zoom - ${JSON.stringify(draftZoom)}) > 0.03)
      throw new Error('Accepting a Whiteboard box changed the chosen zoom from ${draftZoom} to ' + zoom);
    return true;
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
    document.querySelector('.wb-context-rail button[aria-label="Zur Formenbibliothek"]')?.click();
    for (let attempt = 0; attempt < 60 && document.querySelector('.wb-context-rail'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const library = document.querySelector('.wb-shape-rail');
    if (!library) throw new Error('Shape library is missing.');
    const documentButton = [...library.querySelectorAll('button')].find((button) => button.textContent?.includes('Dokument'));
    if (!documentButton || documentButton.disabled || documentButton.tabIndex < 0) throw new Error('Document shape has no keyboard route.');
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
  if (whiteboardSnapshot(store, project.id).nodes.length !== libraryCount) throw new Error('Shape library draft wrote before acceptance.');
  await runRenderer(`(() => {
    const save = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Entwurf speichern'));
    if (!save) throw new Error('Shape draft cannot be saved.');
    save.click();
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
    document.querySelector('.wb-context-rail button[aria-label="Zur Formenbibliothek"]')?.click();
    for (let attempt = 0; attempt < 60 && document.querySelector('.wb-context-rail'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    const library = document.querySelector('.wb-shape-rail');
    const dataButton = [...library.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Daten');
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
      const shape = document.querySelector('.wb-unsaved-node.wb-shape-data').getBoundingClientRect();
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
    await wait(() => [...document.querySelectorAll('.wb-inspector button')].some((button) => button.textContent?.includes('Größe und Position übernehmen') && !button.disabled), 'unsaved size draft');
    return true;
  })()`);
  if (whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id)?.width !== null)
    throw new Error('Editing geometry wrote before explicit acceptance.');
  await runRenderer(`(async () => {
    const save = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Größe und Position übernehmen'));
    if (!save || save.disabled) throw new Error('Geometry draft cannot be accepted.');
    save.click();
    for (let attempt = 0; attempt < 80; attempt++) {
      if (![...document.querySelectorAll('.wb-inspector button')].some((button) => button.textContent?.includes('Größe und Position übernehmen'))) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Geometry save did not finish.');
  })()`);
  const resized = whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id);
  if (resized?.width !== 320 || resized.height !== 160) throw new Error('Accepted geometry was not persisted.');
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
  window.webContents.sendInputEvent({ type: 'mouseMove', x: resizeHandle.x, y: resizeHandle.y, movementX: 0, movementY: 0 });
  await pause(120);
  window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', x: resizeHandle.x, y: resizeHandle.y, clickCount: 1 });
  await pause(120);
  for (let step = 1; step <= 8; step++) {
    const x = resizeHandle.x - step * 6;
    const y = resizeHandle.y + step * 4;
    window.webContents.sendInputEvent({ type: 'mouseMove', x, y, movementX: -6, movementY: 4 });
    await pause(70);
  }
  window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: resizeHandle.x - 48, y: resizeHandle.y + 32, clickCount: 1 });
  await pause(250);
  await runRenderer(`(async () => {
    for (let attempt = 0; attempt < 80; attempt++) {
      const inputs = [...document.querySelectorAll('.wb-inspector [role="group"][aria-label="Boxgröße"] input')];
      const accept = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Größe und Position übernehmen'));
      const discard = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.trim() === 'Verwerfen');
      if (inputs.length === 2 && Number(inputs[0].value) > 0 && Number(inputs[1].value) > 0
        && (Number(inputs[0].value) !== 320 || Number(inputs[1].value) !== 160)
        && accept && !accept.disabled && discard) {
        discard.click();
        let lastRendered = null;
        for (let followup = 0; followup < 40; followup++) {
          const restored = [...document.querySelectorAll('.wb-inspector [role="group"][aria-label="Boxgröße"] input')];
          if (restored[0]?.value === '320' && restored[1]?.value === '160'
            && ![...document.querySelectorAll('.wb-inspector button')].some((button) => button.textContent?.includes('Größe und Position übernehmen'))) {
            const box = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
            const size = box && getComputedStyle(box);
            lastRendered = size && [parseFloat(size.width), parseFloat(size.height)];
            if (size && Math.abs(parseFloat(size.width) - ${resizeHandle.width}) <= 2 && Math.abs(parseFloat(size.height) - ${resizeHandle.height}) <= 2)
              return true;
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Discarding direct resize did not restore saved geometry: ' + JSON.stringify({
          values: [...document.querySelectorAll('.wb-inspector [role="group"][aria-label="Boxgröße"] input')].map((input) => input.value),
          pending: [...document.querySelectorAll('.wb-inspector button')].some((button) => button.textContent?.includes('Größe und Position übernehmen')),
          rendered: lastRendered, before: [${resizeHandle.width}, ${resizeHandle.height}] }));
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
    const handle = document.elementFromPoint(${resizeHandle.x}, ${resizeHandle.y});
    throw new Error('Dragging the resize handle did not produce an unsaved geometry draft: ' + JSON.stringify({
      fields: [...document.querySelectorAll('.wb-inspector [role="group"][aria-label="Boxgröße"] input')].map((input) => input.value),
      nodeClass: node?.getAttribute('class'),
      renderedSize: node && [getComputedStyle(node).width, getComputedStyle(node).height],
      handleHit: handle?.getAttribute('class'),
      handleVisible: [...(node?.querySelectorAll('.wb-resize-handle') ?? [])].some((item) => getComputedStyle(item).visibility === 'visible'),
    }));
  })()`);
  if (whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id)?.width !== 320)
    throw new Error('Direct resize persisted before acceptance.');
  const findSecondHandle = async () => {
    const handle = await runRenderer(`(async () => {
      let previous = '';
      let stableSince = Date.now();
      let lastGeometry = null;
      for (let attempt = 0; attempt < 80; attempt++) {
        const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
        const handle = node?.querySelector('.wb-resize-handle.bottom.left');
        const corner = handle?.getBoundingClientRect();
        const canvas = document.querySelector('.react-flow__pane')?.getBoundingClientRect();
        const visible = Boolean(handle && getComputedStyle(handle).visibility === 'visible');
        if (!visible && attempt % 20 === 0) node?.click();
        const x = corner && Math.round(corner.left + corner.width / 2);
        const y = corner && Math.round(corner.top + corner.height / 2);
        const key = x != null && y != null && canvas ? [x, y, Math.round(canvas.x), Math.round(canvas.y)].join(':') : '';
        if (key !== previous) stableSince = Date.now();
        previous = key;
        const reachable = x != null && y != null && document.elementFromPoint(x, y)?.closest('.wb-resize-handle');
        lastGeometry = { x, y, visible, reachable: Boolean(reachable), stableMs: Date.now() - stableSince };
        if (visible && reachable && Date.now() - stableSince > 600 && canvas
          && x > canvas.left && y > canvas.top && x < canvas.right && y < canvas.bottom)
          return { x, y, hit: 'wb-resize-handle' };
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return { x: 0, y: 0, hit: 'missing or unreachable', lastGeometry };
    })()`);
    if (!String(handle.hit).includes('wb-resize-handle'))
      throw new Error('Saved box has no reachable direct resize handle: ' + JSON.stringify(handle));
    return handle;
  };
  const dragSecondHandle = async (handle: { x: number; y: number }) => {
    window.webContents.sendInputEvent({ type: 'mouseMove', x: handle.x, y: handle.y, movementX: 0, movementY: 0 });
    await pause(120);
    window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', x: handle.x, y: handle.y, clickCount: 1 });
    await pause(120);
    for (let step = 1; step <= 5; step++) {
      const x = handle.x - step * 8;
      const y = handle.y + step * 5;
      window.webContents.sendInputEvent({ type: 'mouseMove', x, y, movementX: -8, movementY: 5 });
      await pause(70);
    }
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: handle.x - 40, y: handle.y + 25, clickCount: 1 });
    await pause(250);
  };
  const inspectSecondResize = (handle: { x: number; y: number }) => runRenderer(`(async () => {
    for (let attempt = 0; attempt < 80; attempt++) {
      const inputs = [...document.querySelectorAll('.wb-inspector [role="group"][aria-label="Boxgröße"] input')];
      const accept = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Größe und Position übernehmen'));
      if (inputs.length === 2 && Number(inputs[0].value) > 0 && Number(inputs[1].value) > 0
        && (Number(inputs[0].value) !== 320 || Number(inputs[1].value) !== 160)
        && accept && !accept.disabled) {
        accept.click();
        return { state: 'accepted' };
      }
      const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
      const size = node && getComputedStyle(node);
      const unchanged = inputs[0]?.value === '320' && inputs[1]?.value === '160' && !accept
        && size && Math.abs(parseFloat(size.width) - 320) <= 2 && Math.abs(parseFloat(size.height) - 160) <= 2;
      if (attempt >= 20 && unchanged) return { state: 'unchanged', fields: inputs.map((input) => input.value) };
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(savedDocument.id)}]');
    const accept = [...document.querySelectorAll('.wb-inspector button')].find((button) => button.textContent?.includes('Größe und Position übernehmen'));
    return { state: 'invalid',
      fields: [...document.querySelectorAll('.wb-inspector [role="group"][aria-label="Boxgröße"] input')].map((input) => input.value),
      nodeClass: node?.getAttribute('class'),
      renderedSize: node && [getComputedStyle(node).width, getComputedStyle(node).height],
      acceptDisabled: accept?.disabled ?? null,
      handleHit: document.elementFromPoint(${handle.x}, ${handle.y})?.getAttribute('class') };
  })()`);
  let secondHandle = await findSecondHandle();
  await dragSecondHandle(secondHandle);
  let secondResult = await inspectSecondResize(secondHandle);
  let resizeAttempts = 1;
  if (secondResult.state === 'unchanged') {
    const savedAfterFirst = whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id);
    if (savedAfterFirst?.width !== 320 || savedAfterFirst.height !== 160)
      throw new Error('Second direct resize changed saved geometry before retry.');
    // Retry one real drag only after the previous attempt left no invalid or pending draft.
    secondHandle = await findSecondHandle();
    await dragSecondHandle(secondHandle);
    secondResult = await inspectSecondResize(secondHandle);
    resizeAttempts++;
  }
  if (secondResult.state !== 'accepted')
    throw new Error('Second direct resize did not reach its save action: ' + JSON.stringify({ resizeAttempts, result: secondResult }));
  let handleSaved = whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id);
  for (let attempt = 0; attempt < 80 && handleSaved?.width === 320 && handleSaved?.height === 160; attempt++) {
    await pause(50);
    handleSaved = whiteboardSnapshot(store, project.id).nodes.find((node) => node.id === savedDocument.id);
  }
  if (!handleSaved || !handleSaved.width || !handleSaved.height || (handleSaved.width === 320 && handleSaved.height === 160))
    throw new Error('Direct resize was not persisted after acceptance.');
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
    await wait(() => [...document.querySelectorAll('.wb-inspector button')].some((button) => button.textContent?.includes('Entwurf speichern') && !button.disabled), 'draft save');
    return true;
  })()`);
  if (whiteboardSnapshot(store, planningProject.id).nodes.length) throw new Error('Unsaved free-planning note wrote to the database.');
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
    button('Entwurf speichern')?.click();
    await wait(() => document.querySelector('.wb-node-draft')?.textContent?.includes('Release outline') && button('In Plan übernehmen'), 'persisted planning draft');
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
    document.querySelector('.wb-context-rail button[aria-label="Zur Formenbibliothek"]')?.click();
    for (let attempt = 0; attempt < 60 && document.querySelector('.wb-context-rail'); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    button('Bereich')?.click();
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
    const rail = await wait(() => document.querySelector('.wb-context-rail'), 'section tools');
    const list = [...rail.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Liste');
    if (!list) throw new Error('Selected section has no checklist action.');
    list.click();
    const title = await wait(() => document.querySelector('.wb-unsaved-node .wb-checklist-title'), 'inline checklist title');
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    inputSetter.call(title, 'Release checklist');
    title.dispatchEvent(new Event('input', { bubbles: true }));
    const add = [...document.querySelectorAll('.wb-context-rail button')].find((item) => item.textContent?.trim() === 'Aufgabe');
    add?.click();
    const task = await wait(() => document.querySelector('.wb-unsaved-node input[aria-label="Aufgabe 1"]'), 'first checklist task');
    inputSetter.call(task, 'Review the draft with the team');
    task.dispatchEvent(new Event('input', { bubbles: true }));
    const save = await wait(() => [...document.querySelectorAll('.wb-unsaved-node button')].find((item) => item.textContent?.includes('Entwurf speichern') && !item.disabled), 'inline checklist save');
    save.click();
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
  const checklistCapturePath = process.env.BRANCHLOOM_WHITEBOARD_CHECKLIST_CAPTURE;
  if (checklistCapturePath) {
    window.setSize(1440, 900);
    await runRenderer(`(async () => {
      await new Promise((resolve) => setTimeout(resolve, 220));
      document.querySelector('.react-flow__controls-fitview')?.click();
      await new Promise((resolve) => setTimeout(resolve, 650));
      document.querySelector('.wb-node-checklist')?.click();
      for (let attempt = 0; attempt < 60 && !document.querySelector('.wb-context-rail'); attempt++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (!document.querySelector('.wb-context-rail')) throw new Error('Checklist contextual tools are missing from the capture.');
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
    for (let attempt = 0; attempt < 120 && !button(); attempt++) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!button()) throw new Error('Saved checklist has no explicit plan action.');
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
      const save = [...document.querySelectorAll('.wb-inspector button')]
        .find((button) => button.textContent?.includes('Änderungen speichern'));
      return savedChecklist && save && !save.disabled;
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

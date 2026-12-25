// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DesignInspectionView } from '../../src/renderer/components/DesignInspectionView';

vi.mock('../../src/renderer/components/TaskWireframeEditor', () => ({
  TaskWireframeEditor: ({ focusMode, onFocusModeChange }: { focusMode: boolean; onFocusModeChange: (next: boolean) => void }) => <>
    <input aria-label="Synthetic draft" defaultValue="Unsaved layout" />
    <button type="button" className="task-wireframe-focus-toggle" onClick={() => onFocusModeChange(!focusMode)}>{focusMode ? 'Editor verkleinern' : 'Arbeitsfläche vergrößern'}</button>
  </>,
}));
vi.mock('../../src/renderer/components/DesignStateRoutes', () => ({ DesignStateRoutes: () => null }));
vi.mock('../../src/renderer/components/DesignViewportCanvas', () => ({ DesignViewportCanvas: () => null }));
vi.mock('../../src/renderer/components/ComponentCatalogPanel', () => ({ ComponentCatalogPanel: () => null }));
vi.mock('../../src/renderer/components/ThemeTokensPanel', () => ({ ThemeTokensPanel: () => null }));
vi.mock('../../src/renderer/components/DesignVoiceTask', () => ({ DesignVoiceTask: () => null }));

it('refreshes all three sources on demand and opens the precise saved browser report without starting a check', async () => {
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const card = { id: 'card', title: 'Board', projectId: 'project', archivedAt: null } as import('../../src/shared/types').Card;
  const listProjectWireframes = vi.fn(async () => ({ items: [], moreAvailable: false }));
  const listProjectQaCaptures = vi.fn().mockRejectedValueOnce(new Error('Read failed')).mockResolvedValue({
    items: [{ id: 'saved-report', cardId: card.id, requestedUrl: 'http://127.0.0.1:5173/play',
      endedAt: '2026-11-26T10:00:00Z', status: 'passed', viewportWidth: 1280, viewportHeight: 800 }], moreAvailable: false,
  });
  const designSelections = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([
    { id: 'evidence', projectId: card.projectId, selector: '#score', sourceUrl: 'http://127.0.0.1:5173/play',
      tag: 'span', text: 'Score', styles: {}, tokens: [], capturedAt: '2026-11-26T10:00:00Z' }]);
  const runCardQa = vi.fn();
  const onOpenQaReport = vi.fn(), onOpenQaSetup = vi.fn(), onOpenCard = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    listProjectWireframes, listProjectQaCaptures, designSelections, runCardQa,
    cardQaScreenshot: async () => 'data:image/png;base64,c3ludGhldGlj',
    onDesignSelection: () => () => undefined, designInspectionSetBounds: async () => undefined,
    designInspectionSetVisible: async () => ({ projectId: null, sourceUrl: null, ready: false, armed: false }),
  });
  try {
    await act(async () => { root.render(<DesignInspectionView projectId={card.projectId} active cards={[card]} columns={[]}
      queueState="off" onOpenCard={onOpenCard} onOpenQaSetup={onOpenQaSetup} onOpenQaReport={onOpenQaReport} onCreated={() => undefined} />); });
    expect(mount.querySelector('.design-overview [role="alert"]')?.textContent).toContain('Read failed');
    const draft = mount.querySelector<HTMLInputElement>('input[aria-label="Synthetic draft"]')!;
    draft.value = 'Keep this draft';
    await act(async () => { mount.querySelector<HTMLButtonElement>('.design-overview-refresh')!.click(); });
    for (const load of [listProjectWireframes, listProjectQaCaptures, designSelections]) {
      expect(load).toHaveBeenCalledTimes(2);
      expect(load).toHaveBeenLastCalledWith(card.projectId);
    }
    expect(mount.querySelector('.design-overview [role="alert"]')).toBeNull();
    expect(mount.querySelector('.design-overview-evidence')?.textContent).toContain('#score');
    expect(mount.querySelector<HTMLInputElement>('input[aria-label="Synthetic draft"]')?.value).toBe('Keep this draft');
    await act(async () => { mount.querySelector<HTMLButtonElement>('.design-overview-capture')!.click(); });
    expect(onOpenQaReport).toHaveBeenCalledWith(card.id, 'saved-report');
    await act(async () => { mount.querySelector<HTMLButtonElement>('.design-overview-qa button')!.click(); });
    expect(onOpenQaSetup).toHaveBeenCalledWith(card.id);
    expect(onOpenCard).not.toHaveBeenCalled();
    expect(runCardQa).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    mount.remove(); vi.unstubAllGlobals();
  }
});

it('shows only verified team shares in a linked local overview and clears them on deactivation', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  const scope = { workspaceId: 'host-workspace', projectId: 'host-project' };
  const hostedDesignProofs = vi.fn(async () => ({ ...scope, expectedMemberId: 'host-owner', owner: true, canShare: false,
    approvedRevision: 3, items: [{ runId: 'member-run', cardId: 'source-card', cardTitle: 'Reviewed scene',
      memberName: 'Member', memberId: 'author', revision: 3, sharedAt: Date.now(), expiresAt: Date.now() + 120_000 }] }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    designSelections: async () => [], onDesignSelection: () => () => undefined, hostedDesignProofs,
    listProjectWireframes: async () => ({ items: [] }), listProjectQaCaptures: async () => ({ items: [] }),
    designInspectionSetBounds: async () => undefined,
    designInspectionSetVisible: async () => ({ projectId: null, sourceUrl: null, ready: false, armed: false }),
  });
  const onOpenCard = vi.fn();
  const view = (workspaceId?: string, active = true) => <DesignInspectionView projectId={scope.projectId} workspaceId={workspaceId}
    active={active} cards={[]} columns={[]} queueState="off" onOpenCard={onOpenCard} onCreated={() => undefined} />;
  try {
    await act(async () => root.render(view()));
    expect(hostedDesignProofs).not.toHaveBeenCalled();
    await act(async () => root.render(view(scope.workspaceId)));
    expect(hostedDesignProofs).toHaveBeenCalledExactlyOnceWith(scope);
    expect(mount.textContent).toContain('Reviewed scene');
    await act(async () => mount.querySelector<HTMLButtonElement>('.design-proof-card')!.click());
    expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('source-card');
    await act(async () => root.render(view(scope.workspaceId, false)));
    expect(mount.textContent).not.toContain('Reviewed scene');
  } finally { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); }
});

it('opens a fresh design conversation directly from Agents while a card link still opens its wireframe', async () => {
  const mount = document.createElement('div'), root = createRoot(mount);
  const projectId = 'fresh-design';
  const listProjectWireframes = vi.fn(), listProjectQaCaptures = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    listProjectWireframes, listProjectQaCaptures, designSelections: async () => [],
    onDesignSelection: () => () => undefined, designInspectionSetBounds: async () => undefined,
    designInspectionSetVisible: async () => ({ projectId: null, sourceUrl: null, ready: false, armed: false }),
    designGuide: async () => ({ projectId, workspaceId: null, revision: 0, approved: null, history: [],
      draft: { text: '', requestScreenshot: false } }),
    agents: async () => [], conversationAgent: async () => ({ settings: { agentId: null } }),
  });
  const open = (card?: string) => act(async () => root.render(<DesignInspectionView key={card ?? 'agent'}
    projectId={projectId} active cards={[]} columns={[]} queueState="off" startChat startCardId={card}
    onOpenCard={() => undefined} onCreated={() => undefined} />));
  try {
    await open();
    expect(mount.querySelector('[data-design-view="chat"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(mount.querySelector('.design-chat-footer textarea')).not.toBeNull();
    await open('specific');
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(false);
    expect(listProjectWireframes).not.toHaveBeenCalled();
    expect(listProjectQaCaptures).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

it('restores a local design question and rule draft after opening Agents, scoped to project, workspace and revision', async () => {
  const mount = document.createElement('div'); document.body.append(mount);
  const root = createRoot(mount);
  let guard: (() => boolean) | undefined;
  const register = (next: () => boolean) => { guard = next; return () => { if (next === guard) guard = undefined; }; };
  const opened = vi.fn();
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  const design = (projectId = 'local-design', startCardId?: string) =>
    <DesignInspectionView key={projectId} projectId={projectId} active cards={[]} columns={[]} queueState="off"
      registerLeaveGuard={register} onOpenAgents={() => { if (guard?.()) opened(); }} startCardId={startCardId}
      onOpenCard={() => undefined} onCreated={() => undefined} />;
  let revision = 2, workspaceId: string | null = null, authorized = true;
  const decide = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('confirm', confirm);
  vi.stubGlobal('studio', {
    designSelections: async () => [], onDesignSelection: () => () => undefined,
    listProjectWireframes: async () => ({ items: [] }), listProjectQaCaptures: async () => ({ items: [] }),
    designInspectionSetBounds: async () => undefined,
    designInspectionSetVisible: async () => ({ projectId: null, sourceUrl: null, ready: false, armed: false }),
    designGuide: async (projectId: string) => {
      if (!authorized) throw new Error('Zugriff fehlt');
      return { workspaceId, projectId, revision, approved: null, history: [],
        draft: { text: 'Saved ' + revision, requestScreenshot: false } };
    },
    agents: async () => [], decideDesignGuide: decide, conversationAgent: async () => ({ settings: { agentId: null } }),
  });
  const button = (text: string) => [...mount.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!;
  const field = (selector: string) => mount.querySelector<HTMLTextAreaElement>(selector)!;
  const rule = '#design-rule-text', question = '.design-dialogue form textarea';
  const type = (selector: string, value: string) => act(async () => {
    const node = field(selector);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  try {
    await act(async () => root.render(design()));
    await act(async () => button('Designchat').click());
    await type(question, 'A private draft question');
    await act(async () => button('Designregeln').click());
    await type(rule, 'A private draft rule');
    await act(async () => mount.querySelector<HTMLInputElement>('.design-proof-choice input')!.click());
    await act(async () => button('Designchat').click());
    await act(async () => button('Agenten öffnen').click());
    expect(opened).not.toHaveBeenCalled();
    await act(async () => button('Agenten öffnen').click());
    expect(opened).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    expect(guard).toBeUndefined();
    await act(async () => root.render(design('other')));
    await act(async () => button('Designchat').click());
    expect(field(question).value).toBe('');
    expect(field(rule).value).toBe('Saved 2');
    await act(async () => root.render(design()));
    expect(button('Designchat').getAttribute('aria-pressed')).toBe('true');
    expect(field(question).value).toBe('A private draft question');
    expect(field(rule).value).toBe('A private draft rule');
    expect(mount.querySelector<HTMLInputElement>('.design-proof-choice input')!.checked).toBe(true);
    await act(async () => root.render(null));
    workspaceId = 'other-workspace';
    await act(async () => root.render(design()));
    expect(field(question).value).toBe('');
    expect(field(rule).value).toBe('Saved 2');
    await act(async () => root.render(null));
    workspaceId = null; authorized = false;
    await act(async () => root.render(design()));
    expect(field(question)).toBeNull();
    expect(mount.textContent).toContain('Zugriff fehlt');
    authorized = true; revision++;
    await act(async () => button('Neu laden').click());
    await act(async () => button('Änderungen prüfen').click());
    expect(button('Entwurf speichern').disabled).toBe(true);
    expect(field(rule).value).toBe('A private draft rule');
    await act(async () => button('Gespeicherten Entwurf übernehmen').click());
    expect(field(rule).value).toBe('Saved 3');
    expect(field(question).value).toBe('A private draft question');
    expect(decide).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    await act(async () => root.render(design('local-design', 'specific-card')));
    expect(button('Entwürfe und Aufnahmen').getAttribute('aria-pressed')).toBe('true');
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(false);
  } finally { await act(async () => root.unmount()); mount.remove(); vi.unstubAllGlobals(); }
});

it('keeps an unsaved draft mounted while inspecting the running app and hides native preview on return', async () => {
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  const previousResize = globalThis.ResizeObserver;
  const previousIntersection = globalThis.IntersectionObserver;
  const previousFrame = globalThis.requestAnimationFrame;
  const previousCancelFrame = globalThis.cancelAnimationFrame;
  const previousScrollIntoView = Element.prototype.scrollIntoView;
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof ResizeObserver;
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} } as typeof IntersectionObserver;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  const setBounds = vi.fn(async () => undefined);
  const setVisible = vi.fn(async () => ({ projectId: null, sourceUrl: null, ready: false, armed: false, themePreview: null }));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    designSelections: async () => [], onDesignSelection: () => () => undefined,
    listProjectWireframes: async () => ({ items: [{ id: 'draft-1', cardId: 'card-1', title: 'Workspace layout', elements: [], artboards: {}, interactions: [], interaction: null, revision: 1, approvedRevision: null, updatedAt: '2026-11-26T00:00:00.000Z' }], moreAvailable: false }),
    listProjectQaCaptures: async () => ({ items: [], moreAvailable: false }),
    designInspectionSetBounds: setBounds, designInspectionSetVisible: setVisible,
    designInspectionStart: async () => ({ projectId: 'synthetic-project', sourceUrl: 'http://127.0.0.1:5173/', ready: true, armed: false, themePreview: null, elementPreview: null }),
  } });
  try {
    await act(async () => { root.render(<DesignInspectionView projectId="synthetic-project" active cards={[]} columns={[]} queueState="off" onOpenCard={() => undefined} onCreated={() => undefined} />); });
    const draft = mount.querySelector<HTMLInputElement>('input[aria-label="Synthetic draft"]')!;
    const modes = [...mount.querySelectorAll<HTMLButtonElement>('.design-workspace-modes button')];
    expect(modes.map((button) => button.textContent)).toEqual(['Designchat', 'Designregeln', 'Entwürfe und Aufnahmen', 'Erstellen', 'Laufende App prüfen']);
    const overview = modes[2]!, preview = modes[4]!;
    const editor = mount.querySelector<HTMLButtonElement>('[data-design-view="draft"]')!;
    expect(mount.textContent).toContain('Workspace layout');
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(true);
    expect(mount.querySelector('.design-inspection-tools')?.hasAttribute('hidden')).toBe(true);
    await act(async () => { editor.click(); });
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(false);
    draft.value = 'Changed but not saved';

    await act(async () => { preview.click(); });
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(true);
    expect(mount.querySelector('.design-inspection-tools')?.hasAttribute('hidden')).toBe(false);
    expect(setVisible).not.toHaveBeenCalledWith(false);

    const url = mount.querySelector<HTMLInputElement>('.design-inspection-toolbar input[type="url"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(url, 'http://127.0.0.1:5173/');
      url.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { mount.querySelector<HTMLButtonElement>('.design-inspection-toolbar button')!.click(); });
    expect(mount.querySelector<HTMLButtonElement>('.design-inspection-toolbar button')!.textContent).toBe('Öffne…');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    expect(mount.querySelector<HTMLButtonElement>('.design-inspection-toolbar button')!.textContent).toBe('Vorschau öffnen');

    await act(async () => { overview.click(); });
    await act(async () => { editor.click(); });
    expect(mount.querySelector('input[aria-label="Synthetic draft"]')).toBe(draft);
    expect(draft.value).toBe('Changed but not saved');
    expect(mount.querySelector('.design-inspection-tools')?.hasAttribute('hidden')).toBe(true);
    expect(setBounds).toHaveBeenLastCalledWith(null);

    const focusToggle = mount.querySelector<HTMLButtonElement>('.task-wireframe-focus-toggle')!;
    await act(async () => { focusToggle.click(); });
    expect(mount.querySelector('.design-inspection.wireframe-focus')).not.toBeNull();
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(false);
    await act(async () => { focusToggle.click(); });
    expect(mount.querySelector('.design-inspection.wireframe-focus')).toBeNull();
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(false);
    expect(mount.querySelector('.design-inspection-tools')?.hasAttribute('hidden')).toBe(true);
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(false);
    expect(mount.querySelector('input[aria-label="Synthetic draft"]')).toBe(draft);
    draft.focus();
    expect(document.activeElement).toBe(draft);
    await act(async () => { overview.click(); });
    const storedDraft = mount.querySelector<HTMLButtonElement>('.design-overview-document')!;
    await act(async () => { storedDraft.click(); });
    expect(mount.querySelector('.design-inspection.wireframe-focus')).not.toBeNull();
    expect(mount.querySelector('.design-workspace-draft')?.hasAttribute('hidden')).toBe(false);
  } finally {
    await act(async () => { root.unmount(); });
    mount.remove();
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    globalThis.ResizeObserver = previousResize;
    globalThis.IntersectionObserver = previousIntersection;
    globalThis.requestAnimationFrame = previousFrame;
    globalThis.cancelAnimationFrame = previousCancelFrame;
    Element.prototype.scrollIntoView = previousScrollIntoView;
  }
});

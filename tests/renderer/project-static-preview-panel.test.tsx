// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectStaticPreviewPanel } from '../../src/renderer/components/ProjectStaticPreviewPanel';
import type { ProjectStaticPreview } from '../../src/shared/project-static-preview';

const live: ProjectStaticPreview = { id: 'preview-1', projectId: 'project-1', head: 'a'.repeat(40),
  createdAt: '2026-12-12T12:00:00Z', stoppedAt: null, state: 'live', fileCount: 3,
  manifestSha256: 'b'.repeat(64), kind: 'static-no-script' };

afterEach(() => { document.body.replaceChildren(); Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.deleteProperty(window, 'studio'); });

it('creates and opens a provenance-bound preview, then leaves a stopped receipt visible', async () => {
  const api = { projectStaticPreviewStatus: vi.fn().mockResolvedValue(null),
    projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head: live.head, available: true, reason: null }),
    startProjectStaticPreview: vi.fn().mockResolvedValue(live),
    openProjectStaticPreview: vi.fn().mockResolvedValue(undefined),
    stopProjectStaticPreview: vi.fn().mockResolvedValue({ ...live, state: 'stopped', stoppedAt: '2026-12-12T12:01:00Z' }) };
  Object.defineProperty(window, 'studio', { value: api, configurable: true });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(createElement(ProjectStaticPreviewPanel, { projectId: 'project-1', head: live.head })); });
    const button = () => [...host.querySelectorAll('button')];
    expect(host.textContent).toContain('Noch keine statische Vorschau');
    await act(async () => { button().find((item) => item.textContent?.includes('erstellen'))!.click(); });
    expect(api.startProjectStaticPreview).toHaveBeenCalledWith('project-1');
    expect(api.openProjectStaticPreview).toHaveBeenCalledWith('project-1');
    expect(host.textContent).toContain('Live aus diesem Projekt-HEAD');
    expect(host.textContent).toContain(live.head.slice(0, 12));
    await act(async () => { button().find((item) => item.textContent?.includes('Anhalten'))!.click(); });
    expect(api.stopProjectStaticPreview).toHaveBeenCalledWith('project-1');
    expect(host.textContent).toContain('Vorschau angehalten');
    expect(button().some((item) => item.textContent?.includes('Vorschau öffnen'))).toBe(false);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not present a previous app session as a live preview', async () => {
  const api = { projectStaticPreviewStatus: vi.fn().mockResolvedValue({ ...live, state: 'app-restarted' }),
    projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head: live.head, available: true, reason: null }),
    startProjectStaticPreview: vi.fn(), openProjectStaticPreview: vi.fn(), stopProjectStaticPreview: vi.fn() };
  Object.defineProperty(window, 'studio', { value: api, configurable: true });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(createElement(ProjectStaticPreviewPanel, { projectId: 'project-1', head: live.head })); });
    expect(host.textContent).toContain('App neu gestartet');
    expect([...host.querySelectorAll('button')].some((item) => item.textContent?.includes('Vorschau öffnen'))).toBe(false);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('clears the old preview immediately when the selected project changes', async () => {
  const api = { projectStaticPreviewStatus: vi.fn((projectId: string) => projectId === 'project-1'
    ? Promise.resolve(live) : new Promise<ProjectStaticPreview | null>(() => {})),
  projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head: live.head, available: true, reason: null }),
  startProjectStaticPreview: vi.fn(), openProjectStaticPreview: vi.fn(), stopProjectStaticPreview: vi.fn() };
  Object.defineProperty(window, 'studio', { value: api, configurable: true });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(createElement(ProjectStaticPreviewPanel, { key: 'project-1', projectId: 'project-1', head: live.head })); });
    expect(host.textContent).toContain('Live aus diesem Projekt-HEAD');
    await act(async () => { root.render(createElement(ProjectStaticPreviewPanel, { key: 'project-2', projectId: 'project-2', head: null })); });
    expect(host.textContent).toContain('Prüft Vorschau');
    expect(host.textContent).not.toContain(live.head.slice(0, 12));
    expect([...host.querySelectorAll('button')].some((item) => item.textContent?.includes('Vorschau öffnen'))).toBe(false);
    expect(host.querySelector('button')?.disabled).toBe(true);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('waits for the initial receipt before allowing another start', async () => {
  let resolveStatus!: (value: ProjectStaticPreview | null) => void;
  const pending = new Promise<ProjectStaticPreview | null>((resolve) => { resolveStatus = resolve; });
  const api = { projectStaticPreviewStatus: vi.fn().mockReturnValue(pending),
    projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head: live.head, available: true, reason: null }),
    startProjectStaticPreview: vi.fn(), openProjectStaticPreview: vi.fn(), stopProjectStaticPreview: vi.fn() };
  Object.defineProperty(window, 'studio', { value: api, configurable: true });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(createElement(ProjectStaticPreviewPanel, { projectId: 'project-1', head: live.head })); });
    expect(host.textContent).toContain('Prüft Vorschau');
    expect(host.querySelector('button')?.disabled).toBe(true);
    await act(async () => { resolveStatus(live); });
    expect(host.textContent).toContain('Live aus diesem Projekt-HEAD');
    expect([...host.querySelectorAll('button')].some((item) => item.textContent?.includes('Statische Vorschau erstellen'))).toBe(false);
    expect(api.startProjectStaticPreview).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('offers a working cancel action while preparing the static preview', async () => {
  let rejectStart!: (reason: Error) => void;
  const pending = new Promise<ProjectStaticPreview>((_resolve, reject) => { rejectStart = reject; });
  const api = { projectStaticPreviewStatus: vi.fn().mockResolvedValue(null),
    projectStaticPreviewAvailability: vi.fn().mockResolvedValue({ head: live.head, available: true, reason: null }),
    startProjectStaticPreview: vi.fn().mockReturnValue(pending), openProjectStaticPreview: vi.fn(),
    stopProjectStaticPreview: vi.fn().mockImplementation(() => {
      rejectStart(new Error('Vorschauvorbereitung abgebrochen.'));
      return Promise.resolve(null);
    }) };
  Object.defineProperty(window, 'studio', { value: api, configurable: true });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(createElement(ProjectStaticPreviewPanel, { projectId: 'project-1', head: live.head })); });
    await act(async () => { host.querySelector('button')!.click(); });
    const cancel = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes('Vorbereitung abbrechen'));
    expect(cancel).toBeTruthy();
    await act(async () => { cancel!.click(); });
    expect(api.stopProjectStaticPreview).toHaveBeenCalledWith('project-1');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('Noch keine statische Vorschau');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

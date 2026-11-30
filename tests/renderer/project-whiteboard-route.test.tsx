// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectWhiteboardView } from '../../src/renderer/components/ProjectWhiteboardView';
import type { ProjectSnapshot } from '../../src/shared/types';

vi.mock('../../src/renderer/components/WhiteboardView', () => ({ WhiteboardView: () => <div>LOCAL EDITOR</div> }));
vi.mock('../../src/renderer/components/TeamSharedWhiteboard', () => ({ TeamSharedWhiteboard: () => <div>SHARED EDITOR</div> }));

const originalApi = Object.getOwnPropertyDescriptor(window, 'studio');
const originalAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => { if (originalApi) Object.defineProperty(window, 'studio', originalApi); else Reflect.deleteProperty(window, 'studio');
  if (originalAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', originalAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT'); });

async function render(api: Record<string, unknown>) {
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<ProjectWhiteboardView snapshot={{ project: { id: 'p' } } as ProjectSnapshot}
    mutate={vi.fn()} onOpenCard={vi.fn()} />); });
  return { host, async cleanup() { await act(async () => root.unmount()); host.remove(); } };
}

it('fails closed when a project is DB-linked but owner credentials cannot be validated', async () => {
  const view = await render({ teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'w' }),
    hostedTeamProject: vi.fn().mockRejectedValue(new Error('Owner credential unavailable')) });
  try { expect(view.host.textContent).toContain('Gemeinsames Whiteboard nicht erreichbar');
    expect(view.host.textContent).toContain('Owner credential unavailable');
    expect(view.host.textContent).not.toContain('LOCAL EDITOR');
  } finally { await view.cleanup(); }
});

it('uses the local editor only for a confirmed unlinked project', async () => {
  const view = await render({ teamProjectLink: vi.fn().mockResolvedValue(null) });
  try { expect(view.host.textContent).toContain('LOCAL EDITOR'); }
  finally { await view.cleanup(); }
});

it('uses the coordinator canvas for an authenticated hosted owner project', async () => {
  const view = await render({ teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'w' }),
    hostedTeamProject: vi.fn().mockResolvedValue({ workspaceId: 'w' }),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'owner-member' },
      projects: [{ id: 'p', canEditDraft: true }] }),
    teamBoard: vi.fn().mockResolvedValue({ projectName: 'Project', cards: [], columns: [] }) });
  try { expect(view.host.textContent).toContain('SHARED EDITOR'); expect(view.host.textContent).not.toContain('LOCAL EDITOR'); }
  finally { await view.cleanup(); }
});

it('does not open a hosted canvas without a confirmed member identity', async () => {
  const view = await render({ teamProjectLink: vi.fn().mockResolvedValue({ workspaceId: 'w' }),
    hostedTeamProject: vi.fn().mockResolvedValue({ workspaceId: 'w' }),
    teamWorkspace: vi.fn().mockResolvedValue({ projects: [{ id: 'p', canEditDraft: true }] }),
    teamBoard: vi.fn().mockResolvedValue({ projectName: 'Project', cards: [], columns: [] }) });
  try {
    expect(view.host.textContent).toContain('Team-Mitglied konnte nicht bestätigt werden');
    expect(view.host.textContent).not.toContain('SHARED EDITOR');
    expect(view.host.textContent).not.toContain('LOCAL EDITOR');
  } finally { await view.cleanup(); }
});

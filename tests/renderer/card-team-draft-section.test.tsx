// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CardTeamDraftSection } from '../../src/renderer/components/CardTeamDraftSection';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({
  TeamCardDraftEditor: ({ cardId }: { cardId: string }) => <div data-testid="shared-draft">{cardId}</div>,
}));

const priorApi = Object.getOwnPropertyDescriptor(window, 'studio');
const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (priorApi) Object.defineProperty(window, 'studio', priorApi); else Reflect.deleteProperty(window, 'studio');
  if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function setup(hostedTeamProject: ReturnType<typeof vi.fn>) {
  Object.defineProperty(window, 'studio', { configurable: true, value: { hostedTeamProject } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  return { host, root, async cleanup() { await act(async () => { root.unmount(); }); host.remove(); } };
}

it('keeps the private card drawer quiet when no team workspace hosts the project', async () => {
  const view = setup(vi.fn().mockResolvedValue(null));
  try {
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-a" cardTitle="Plan" />); });
    expect(view.host.querySelector('details')).toBeNull();
  } finally { await view.cleanup(); }
});

it('opens the same provisional draft only after the owner chooses it and closes it on card change', async () => {
  const view = setup(vi.fn().mockResolvedValue({ workspaceId: 'workspace', projectId: 'project' }));
  try {
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-a" cardTitle="Plan" />); });
    expect(view.host.textContent).toContain('Gemeinsamer Entwurf');
    expect(view.host.querySelector('[data-testid="shared-draft"]')).toBeNull();
    await act(async () => {
      const details = view.host.querySelector('details')!;
      details.open = true; details.dispatchEvent(new Event('toggle', { bubbles: false }));
    });
    expect(view.host.querySelector('[data-testid="shared-draft"]')?.textContent).toBe('card-a');
    expect(view.host.textContent).toContain('Die Kartenbeschreibung ändert sich dadurch nicht.');
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-b" cardTitle="Other" />); });
    expect(view.host.querySelector('[data-testid="shared-draft"]')).toBeNull();
  } finally { await view.cleanup(); }
});

it('does not expose a workspace returned for a different project', async () => {
  const view = setup(vi.fn().mockResolvedValue({ workspaceId: 'workspace', projectId: 'other-project' }));
  try {
    await act(async () => { view.root.render(<CardTeamDraftSection projectId="project" cardId="card-a" cardTitle="Plan" />); });
    expect(view.host.querySelector('details')).toBeNull();
  } finally { await view.cleanup(); }
});

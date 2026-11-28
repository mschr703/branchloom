// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CardMemberRunSection } from '../../src/renderer/components/CardMemberRunSection';

const uuid = (tail: string) => `00000000-0000-4000-8000-${tail}`;
const projectId = uuid('000000000001'); const cardId = uuid('000000000002'); const runId = uuid('000000000003');
const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
afterEach(() => { if (previousApi) Object.defineProperty(window, 'studio', previousApi);
  else Reflect.deleteProperty(window, 'studio'); });

it('shows an uncertain member run and requires an explicit checked owner reason to release it', async () => {
  const run = { id: runId, workspaceId: uuid('000000000004'), projectId, cardId,
    actorId: uuid('000000000005'), deviceId: uuid('000000000006'), mutationId: uuid('000000000007'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Synthetic task', state: 'running',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    exitCode: null, changedPaths: [] };
  const hostedTeamMemberRunForCard = vi.fn().mockResolvedValue(run);
  const hostedTeamMemberRunCollisions = vi.fn().mockResolvedValue({ runId, source: 'member-reported-paths',
    state: 'pending', comparedRuns: 0, incomplete: true, matches: [] });
  const resolveHostedTeamMemberRun = vi.fn().mockResolvedValue({ ...run, state: 'failed' });
  Object.defineProperty(window, 'studio', { configurable: true,
    value: { hostedTeamMemberRunForCard, hostedTeamMemberRunCollisions, resolveHostedTeamMemberRun } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<CardMemberRunSection projectId={projectId} cardId={cardId} />); });
    const details = host.querySelector('details')!;
    expect(details.textContent).toContain('Agent auf Mitgliedergerät');
    expect(hostedTeamMemberRunCollisions).toHaveBeenCalledWith({ projectId, runId });
    expect(details.textContent).toContain('Pfadvergleich ist noch unvollständig');
    await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
    const button = host.querySelector<HTMLButtonElement>('button')!;
    expect(button.disabled).toBe(true);
    await act(async () => {
      const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
        .call(textarea, 'Member confirmed the local process ended safely.');
      textarea.dispatchEvent(new InputEvent('input', { bubbles: true }));
      host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    });
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(resolveHostedTeamMemberRun).toHaveBeenCalledWith({ projectId, runId,
      reason: 'Member confirmed the local process ended safely.' });
    expect(host.textContent).toContain('Lauf fehlgeschlagen');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

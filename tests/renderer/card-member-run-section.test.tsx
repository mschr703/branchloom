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
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Karte nach Prüfung freigeben')!;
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

it('asks before requesting a cooperative stop and keeps the run pending until the member reports completion', async () => {
  const run = { id: runId, workspaceId: uuid('000000000004'), projectId, cardId,
    actorId: uuid('000000000005'), deviceId: uuid('000000000006'), mutationId: uuid('000000000007'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Synthetic task', state: 'running',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    stopRequestedAt: null, exitCode: null, changedPaths: [] };
  const requestHostedTeamMemberRunStop = vi.fn().mockResolvedValue({ run: { ...run,
    stopRequestedAt: new Date().toISOString() }, repeated: false });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamMemberRunForCard: vi.fn().mockResolvedValue(run),
    hostedTeamMemberRunCollisions: vi.fn().mockResolvedValue(null),
    requestHostedTeamMemberRunStop,
  } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<CardMemberRunSection projectId={projectId} cardId={cardId} />); });
    const stop = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Stopp anfordern')!;
    await act(async () => { stop().click(); });
    expect(requestHostedTeamMemberRunStop).not.toHaveBeenCalled();
    await act(async () => { stop().click(); });
    expect(requestHostedTeamMemberRunStop).toHaveBeenCalledWith({ projectId, runId, mutationId: expect.any(String) });
    expect(host.textContent).toContain('Stopp angefordert · wartet auf Mitglied');
    expect(host.textContent).toContain('Karte bleibt belegt');
    expect(stop()).toBeUndefined();
  } finally { confirm.mockRestore(); await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not offer a stop for the previous card while the next card is loading', async () => {
  const otherCardId = uuid('000000000009');
  const oldRun = { id: runId, workspaceId: uuid('000000000004'), projectId, cardId,
    actorId: uuid('000000000005'), deviceId: uuid('000000000006'), mutationId: uuid('000000000007'),
    cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Old task', state: 'running',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), expiresAt: new Date().toISOString(),
    stopRequestedAt: null, exitCode: null, changedPaths: [] };
  const requestHostedTeamMemberRunStop = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamMemberRunForCard: vi.fn(({ cardId: requested }: { cardId: string }) =>
      requested === cardId ? Promise.resolve(oldRun) : new Promise(() => {})),
    hostedTeamMemberRunCollisions: vi.fn().mockResolvedValue(null), requestHostedTeamMemberRunStop,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<CardMemberRunSection projectId={projectId} cardId={cardId} />); });
    expect(host.textContent).toContain('Stopp anfordern');
    await act(async () => { root.render(<CardMemberRunSection projectId={projectId} cardId={otherCardId} />); });
    expect(host.textContent).not.toContain('Stopp anfordern');
    expect(host.textContent).not.toContain('Old task');
    expect(requestHostedTeamMemberRunStop).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

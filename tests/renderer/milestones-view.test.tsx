// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { MilestonesView } from '../../src/renderer/components/MilestonesView';

it('compares a named commit before confirming an isolated checkout', async () => {
  const item = { id: 'one', projectId: 'p', label: 'Before review', branch: 'main', commit: 'a'.repeat(40),
    previewAvailable: false, createdAt: '2026-03-01T10:00:00Z' };
  const checkoutMilestone = vi.fn(async () => ({ path: 'example-copy', reused: false, workingTreeClean: true }));
  const compareMilestone = vi.fn(async () => ({ milestone: item, currentCommit: 'b'.repeat(40), isAncestor: true,
    changedFiles: [{ status: 'M', path: 'src/ui.ts' }], workingTreeClean: false }));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { listMilestones: vi.fn(async () => [item]), compareMilestone, checkoutMilestone });
  const confirmation = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<MilestonesView projectId="p" />));
    expect(host.querySelector('h2')?.textContent).toBe('Meilensteine');
    expect(host.textContent).toContain('Gespeicherte Stände');
    expect(compareMilestone).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.milestones-item')!.click());
    expect(compareMilestone).toHaveBeenCalledWith({ projectId: 'p', milestoneId: 'one' });
    expect(host.textContent).toContain('src/ui.ts');
    expect(host.textContent).toContain('Offene Änderungen');
    expect(host.textContent).toContain('Dein aktueller Projektordner bleibt unverändert.');
    const restore = host.querySelector<HTMLButtonElement>('.milestones-restore button')!;
    await act(async () => restore.click());
    expect(confirmation).toHaveBeenCalledTimes(1);
    expect(checkoutMilestone).not.toHaveBeenCalled();
    await act(async () => restore.click());
    expect(checkoutMilestone).toHaveBeenCalledWith({ projectId: 'p', milestoneId: 'one', confirm: true });
    expect(host.querySelector('.milestones-checkout')?.textContent).toContain('example-copy');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    confirmation.mockRestore();
    vi.unstubAllGlobals();
  }
});

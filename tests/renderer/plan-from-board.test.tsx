// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { PlanFromBoard } from '../../src/renderer/components/PlanFromBoard';

async function shown(waiting: number, openDraft?: () => void) {
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); });
  await act(async () => root.render(<PlanFromBoard language="de" waiting={waiting} openDraft={openDraft} discuss={vi.fn()} />));
  return host;
}

it('goes on with a draft that waits instead of asking for the idea again', async () => {
  const openDraft = vi.fn(), host = await shown(36, openDraft);
  expect(host.querySelector('strong')!.textContent).toBe('Dein Entwurf liegt hier bereit. Aufgaben darin: 36');
  const button = host.querySelector('button')!;
  expect(button.textContent).toBe('Entwurf öffnen');
  await act(async () => button.click());
  expect(openDraft).toHaveBeenCalledOnce();
});

it.each([[0, vi.fn()], [36, undefined]])('asks for the idea when no draft can be opened (%s)', async (waiting, openDraft) => {
  const host = await shown(waiting, openDraft);
  expect(host.querySelector('strong')!.textContent).toBe('Was möchtest du bauen?');
  expect(host.textContent).not.toContain('Entwurf öffnen');
});

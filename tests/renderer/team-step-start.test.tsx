// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamStepStart } from '../../src/renderer/components/TeamStepStart';
import type { LanguagePreference } from '../../src/renderer/language';
import type { StepRef } from '../../src/shared/team-worker-step';

const ref = { planId: '5b6eb211-29bb-443f-ba75-12cfae7b5af7', planRevision: 4, step: 1, stepRevision: 2 };
const cardId = 'c801c16b-35b7-46d4-b2b7-018d052721a8';
function setup() {
  const snapshot = {
    workspaceId: 'w', projectId: 'p', memberId: 'm', supportsConfirmedSteps: true,
    selected: { id: ref.planId, active: true, revision: 4,
      plan: { tasks: [{ steps: [{ role: 'design', instruction: 'Show focus after opening the shop', columnId: 'c' },
        { role: 'review', instruction: 'Future task', columnId: 'd' }] }] },
      cards: [{ cardId, step: 1, progress: { columnId: 'c', state: 'selected', revision: 2, cardRevision: 9 } }] },
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = vi.fn().mockResolvedValue(snapshot);
  vi.stubGlobal('studio', { teamWorkflowPlans: api });
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const props = { workspaceId: 'w', projectId: 'p', memberId: 'm', cardId, revision: 9, profileId: 'agent',
    model: 'basic', disabled: false, language: 'de' as LanguagePreference, step: ref as StepRef | undefined };
  const render = (overrides: Partial<typeof props> = {}) => act(async () => {
    root.render(<TeamStepStart {...props} {...overrides}>
      {step => <button id="run" disabled={step === null}>{step?.instruction ?? 'Card'}</button>}
    </TeamStepStart>);
  });
  const run = () => host.querySelector<HTMLButtonElement>('#run')!;
  const approve = () => act(async () => host.querySelector<HTMLInputElement>('input')!.click());
  return { host, api, snapshot, render, run, approve };
}

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('shows just the selected task and requires consent in %s', async language => {
  const f = setup();
  await f.render({ language });
  expect(f.run().disabled).toBe(true);
  expect(f.host.textContent).toContain('Show focus');
  expect(f.host.textContent).not.toContain('Future task');
  expect(f.api).toHaveBeenCalledWith({ workspaceId: 'w', projectId: 'p', expectedMemberId: 'm',
    operation: { action: 'read', select: ref.planId } });
  await f.approve();
  expect(f.run().disabled).toBe(false);
  expect(f.run().textContent).toContain('Show focus');
  await f.render({ language, step: { ...ref } });
  expect(f.api).toHaveBeenCalledTimes(1);
  expect(f.run().disabled).toBe(false);
  await f.render({ profileId: 'new' });
  expect(f.run().disabled).toBe(true);
  await f.approve();
  await f.render({ profileId: 'new', model: 'other' });
  expect(f.run().disabled).toBe(true);
  await f.render({ disabled: true });
  expect(f.host.textContent).not.toContain('Show focus');
  await f.render({ step: undefined });
  expect(f.run().disabled).toBe(false);
  expect(f.host.querySelector('input')).toBeNull();
});

it('ignores a late response from another account, fails closed on drift and explicitly marks reopening', async () => {
  const f = setup();
  let resolve!: (value: unknown) => void;
  f.api.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await f.render();
  await f.render({ memberId: 'other' });
  await act(async () => resolve(f.snapshot));
  expect(f.host.textContent).not.toContain('Show focus');
  expect(f.run().disabled).toBe(true);
  await f.render({ revision: 10 });
  expect(f.host.querySelector('[role=alert]')).toBeTruthy();
  expect(f.run().disabled).toBe(true);
  f.snapshot.selected.cards[0]!.progress.state = 'confirmed';
  await f.render({ step: { ...ref, reopen: true } });
  expect(f.host.textContent).toContain('erneut');
  expect(f.run().disabled).toBe(true);
  await f.approve();
  expect(f.run().disabled).toBe(false);
  await f.render({ step: { ...ref, stepRevision: 5 } });
  expect(f.run().disabled).toBe(true);
  expect(f.host.textContent).not.toContain('Show focus');
});

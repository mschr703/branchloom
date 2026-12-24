// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { builtInReviews, type SkillRequest, type SkillResponse, type ReviewSkill } from '../../src/shared/review-skills';
import { DesignSkillHint, ReviewSkills } from '../../src/renderer/components/ReviewSkills';

it('makes the exact selection explicit, supports deactivation and hides unsupported team review types', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const projectId = 'layout';
  const lines = ['Check the keyboard order?', 'Check the narrow layout?'];
  let revision = 0;
  let active: ReviewSkill[] = [];
  const reviewSkills = vi.fn(async (request: SkillRequest): Promise<SkillResponse> => {
    const skill = { role: 'design' as const, source: 'built-in' as const, criteria: lines, digest: 'example' };
    if (request.action === 'preview') return { revision, active, draft: { ...skill, ticket: 'preview' } };
    if (request.action === 'activate') {
      active = [{ ...skill, criteria: request.selected.map(i => lines[i]!) }];
      revision++;
    }
    if (request.action === 'remove') { active = []; revision++; }
    return { active, revision };
  });
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find(item => item.textContent?.includes(label));
    expect(button, label).toBeTruthy();
    await act(async () => button!.click());
  };
  vi.stubGlobal('studio', { reviewSkills });
  try {
    await act(async () => root.render(<ReviewSkills projectId={projectId} />));
    expect(reviewSkills.mock.calls.map(([r]) => r.action)).toEqual(['list']);
    await click('Skills');
    expect(host.querySelectorAll('button[aria-pressed]')).toHaveLength(4);
    await click('Vorlage von Branchloom');
    expect(active).toHaveLength(0);
    expect(host.textContent).toContain(lines[1]);
    await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await click('aktivieren');
    expect(reviewSkills).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'activate', ticket: 'preview',
      selected: [1], confirmed: true, revision: 0 }));
    expect(host.textContent).not.toContain(lines[0]);
    await act(async () => root.render(<><ReviewSkills projectId={projectId} /><DesignSkillHint projectId={projectId} /></>));
    expect(host.querySelector('.design-skill-hint')?.textContent).toContain(lines[1]);
    if (!host.querySelector('.review-skill-editor')) await click('Skills');
    await click('Deaktivieren');
    expect(reviewSkills).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'remove', role: 'design', revision: 1 }));
    await act(async () => root.render(<ReviewSkills projectId={projectId} team={{ workspaceId: 'ws', expectedMemberId: 'owner' }} />));
    await click('Skills');
    expect(host.querySelectorAll('button[aria-pressed]')).toHaveLength(2);
    expect(host.textContent).not.toContain(lines[1]);
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

it('does not show a late skill response for another project after switching', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const { promise, resolve } = Promise.withResolvers<SkillResponse>();
  vi.stubGlobal('studio', { reviewSkills: async ({ projectId }: SkillRequest) =>
    projectId === 'previous' ? promise : { active: [], revision: 0 } });
  try {
    await act(async () => root.render(<ReviewSkills projectId="previous" />));
    await act(async () => root.render(<ReviewSkills projectId="next" />));
    await act(async () => resolve({ revision: 1,
      active: [{ role: 'design', source: 'file', criteria: ['Previous project criteria'], digest: 'example' }] }));
    await act(async () => host.querySelector('button')!.click());
    expect(host.textContent).not.toContain('Previous project criteria');
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

function projectSkills() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  let root = createRoot(host);
  let active: ReviewSkill[] = [], revision = 0;
  const reviewSkills = vi.fn(async (request: SkillRequest): Promise<SkillResponse> => {
    if (request.action === 'preview') return { active, revision, draft: { role: request.role, source: 'built-in', digest: 'example', ticket: 'preview',
      criteria: builtInReviews[request.role].de } };
    if (request.action === 'activate') { active = [{ role: 'qa', source: 'built-in', digest: 'example', criteria: builtInReviews.qa.de }]; revision++; }
    return { active, revision };
  });
  vi.stubGlobal('studio', { reviewSkills });
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  type Reveal = Parameters<typeof ReviewSkills>[0]['reveal'];
  const team = { workspaceId: 'ws', expectedMemberId: 'owner' };
  return { host, reviewSkills, team,
    show: (reveal?: Reveal, props: Partial<Parameters<typeof ReviewSkills>[0]> = {}) =>
      act(async () => root.render(<ReviewSkills projectId="layout" reveal={reveal} {...props} />)),
    restart: async () => { await act(async () => root.unmount()); root = createRoot(host); },
    pressed: () => host.querySelector('button[aria-pressed=true]')?.textContent,
    click: (label: string) => act(async () => {
      const button = [...host.querySelectorAll('button')].find(item => item.textContent === label);
      if (!button) throw Error('Missing button: ' + label);
      button.click();
    }) };
}

it('opens a ready-made check filled in and leaves it off until it is confirmed', async () => {
  const { host, reviewSkills, show, restart, pressed, click } = projectSkills();
  const reveal = { panel: 'skills', skill: 'qa', start: 'template' } as const;
  await show(reveal);
  expect(pressed()).toBe('Qualität');
  expect([...host.querySelectorAll<HTMLInputElement>('.review-skill-lines input')].map(item => item.checked)).toEqual([true, true, true]);
  expect(host.textContent).toContain(builtInReviews.qa.de[0]);
  expect(document.activeElement).toBe(host.querySelector('.review-skill-body'));
  expect(reviewSkills.mock.calls.map(([request]) => request.action)).toEqual(['list', 'preview']);
  await click('Abbrechen');
  expect(host.querySelector('.review-skill-lines')).toBeNull();
  expect(host.textContent).toContain('Keine Auswahl');
  await show({ ...reveal });
  await click('Für dieses Projekt aktivieren');
  expect(reviewSkills).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'activate', selected: [0, 1, 2], confirmed: true }));
  expect(host.textContent).toContain('Deaktivieren');
  // The page may load again while it still remembers why it was opened.
  await restart();
  await show(reveal);
  expect(pressed()).toBe('Qualität');
  expect(host.querySelector('.review-skill-lines')).toBeNull();
  expect(host.textContent).toContain('Deaktivieren');
});

it('keeps the wish when the first read fails and reopens the import on a page that is already open', async () => {
  const { host, reviewSkills, show, pressed, click } = projectSkills();
  reviewSkills.mockRejectedValueOnce(Error('timeout'));
  await show({ panel: 'skills', skill: 'architecture', start: 'template' });
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Nicht verfügbar.');
  await click('Neu laden');
  expect(pressed()).toBe('Architektur');
  expect(host.querySelectorAll('.review-skill-lines input')).toHaveLength(3);
  await show({ panel: 'skills', skill: 'design', start: 'own' });
  expect(pressed()).toBe('Design');
  expect(host.querySelector('.review-skill-lines')).toBeNull();
  expect(document.activeElement).toBe(host.querySelector('input[type=file]'));
});

it('opens the import for an own skill and never a check the team does not offer', async () => {
  const { host, reviewSkills, team, show, pressed } = projectSkills();
  await show({ panel: 'skills', skill: 'architecture', start: 'own' });
  expect(pressed()).toBe('Architektur');
  expect(host.querySelector('details')!.open).toBe(true);
  expect(document.activeElement).toBe(host.querySelector('input[type=file]'));
  expect(reviewSkills.mock.calls.map(([request]) => request.action)).toEqual(['list']);
  await show({ panel: 'skills', skill: 'architecture', start: 'template' }, { team, managerRole: 'owner' });
  expect(pressed()).toBe('Design');
  expect(reviewSkills.mock.calls.map(([request]) => request.action)).toEqual(['list', 'list']);
});

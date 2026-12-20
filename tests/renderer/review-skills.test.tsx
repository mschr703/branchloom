// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { SkillRequest, SkillResponse, ReviewSkill } from '../../src/shared/review-skills';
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

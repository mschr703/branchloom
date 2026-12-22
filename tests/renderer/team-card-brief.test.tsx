// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamCardDescription } from '../../src/renderer/components/TeamCardDescription';
import type { TeamCardBrief as Brief } from '../../src/shared/team-card-brief';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

const scope = { workspaceId: 'ws', projectId: 'p', expectedMemberId: 'reader', cardId: 'i', expectedRevision: 3 };
const reply: Brief = { workspaceId: 'ws', projectId: 'p', memberId: 'reader', cardId: 'i', revision: 3, description: 'Accepted' };

function setup(read: () => Promise<Brief | null>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { teamCardBrief: read });
  const host = document.createElement('div');
  const root = createRoot(host);
  return {
    host,
    render: async (change: Partial<typeof scope> = {}) => act(async () => {
      const { expectedRevision, ...target } = { ...scope, ...change };
      root.render(<TeamCardDescription language="de" scope={target} revision={expectedRevision} readable reviewable cardTitle="Card" canEdit={false}
        onAccepted={() => undefined} onPending={() => undefined} />);
    }),
    close: async () => act(async () => root.unmount()),
  };
}

afterEach(() => vi.unstubAllGlobals());

it('shows full literal text on demand and resets the view when switching cards', async () => {
  const long = '<img src=x>' + 'More information '.repeat(28);
  const read = vi.fn().mockResolvedValueOnce({ ...reply, description: long }).mockResolvedValue(null);
  const view = setup(read);
  try {
    await view.render();
    expect(read).toHaveBeenCalledWith(scope);
    expect(view.host.querySelector('img')).toBeNull();
    expect(view.host.querySelector('.is-short')?.textContent).toBe(long);
    await act(async () => view.host.querySelector('button')!.click());
    expect(view.host.querySelector('.is-short')).toBeNull();
    await view.render({ cardId: 'next' });
    expect(view.host.textContent).not.toContain(long);
    expect(view.host.textContent).toContain('Teamserver');
  } finally { await view.close(); }
});

it.each([{ projectId: 'q' }, { workspaceId: 'v' }, { revision: 4 }, { cardId: 'j' }, { memberId: 'other' }])(
  'hides mismatched results and allows a fresh read: %o', async change => {
    const read = vi.fn().mockResolvedValueOnce({ ...reply, ...change }).mockResolvedValue(reply);
    const view = setup(read);
    try {
      await view.render();
      expect(view.host.textContent).not.toContain('Accepted');
      await act(async () => view.host.querySelector('button')!.click());
      expect(view.host.textContent).toContain('Accepted');
    } finally { await view.close(); }
  });

it('ignores a delayed response for a previous revision and distinguishes withheld content from a blank description', async () => {
  let complete!: (result: Brief) => void;
  const read = vi.fn().mockReturnValueOnce(new Promise<Brief>(resolve => { complete = resolve; }))
    .mockResolvedValueOnce({ ...reply, revision: 4, description: null })
    .mockResolvedValueOnce({ ...reply, revision: 5, description: '' });
  const view = setup(read);
  try {
    await view.render();
    await view.render({ expectedRevision: 4 });
    await act(async () => complete(reply));
    expect(view.host.textContent).not.toContain('Accepted');
    expect(view.host.textContent).toContain('ausgeblendet');
    await view.render({ expectedRevision: 5 });
    expect(view.host.textContent).toContain('Noch keine Beschreibung');
  } finally { await view.close(); }
});

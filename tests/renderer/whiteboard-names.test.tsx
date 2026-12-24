// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { useSectionNames, type SectionNames } from '../../src/renderer/whiteboard-names';
import type { WhiteboardSection } from '../../src/shared/types';

const column = (id: string, title = id): WhiteboardSection => ({ id, projectId: 'p', layout: 'column', title, x: 0, y: 0, width: 372, height: 180,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });

async function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  onTestFinished(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });
  const answers: Array<() => void> = [];
  const save = vi.fn((_section: WhiteboardSection, _title: string) => new Promise<void>(done => { answers.push(done); }));
  let names!: SectionNames;
  function Board({ sections, idle }: { sections: WhiteboardSection[]; idle: boolean }) {
    names = useSectionNames(sections, idle, save);
    return null;
  }
  return { save, names: () => names, answer: () => act(async () => answers.shift()!()),
    show: (sections: WhiteboardSection[], idle: boolean) => act(async () => root.render(<Board sections={sections} idle={idle} />)),
    rename: (section: WhiteboardSection, title: string) => act(async () => names.rename(section, title)) };
}

it('keeps every name while the canvas is busy and saves them one after the other', async () => {
  const { save, names, answer, show, rename } = await setup();
  const all = [column('a'), column('b')];
  await show(all, false);
  await rename(all[0]!, 'Material');
  await rename(all[1]!, 'Zeitplan');
  await rename(all[0]!, 'Einkauf');
  expect(save).not.toHaveBeenCalled();
  expect([...names().titles]).toEqual([['b', 'Zeitplan'], ['a', 'Einkauf']]);
  await show(all, true);
  expect(save.mock.calls).toEqual([[all[1], 'Zeitplan']]);
  await answer();
  expect(save.mock.calls.slice(1)).toEqual([[all[0], 'Einkauf']]);
  await answer();
  expect(save).toHaveBeenCalledTimes(2);
  expect(names().titles.size).toBe(0);
});

it('forgets the name of a column that is gone', async () => {
  const { save, names, show, rename } = await setup();
  await show([column('a')], false);
  await rename(column('a'), 'Material');
  await show([], true);
  expect(names().titles.size).toBe(0);
  await show([column('a')], true);
  expect(save).not.toHaveBeenCalled();
});

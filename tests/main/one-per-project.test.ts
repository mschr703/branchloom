import { expect, it } from 'vitest';
import { onePerProject } from '../../src/main/one-per-project';

/** Every question waits until the test answers it. */
function asked() {
  const open: { project: string; answer: (value: string) => void; refuse: (error: Error) => void }[] = [];
  const ask = onePerProject((_store: null, project: string) => new Promise<string>((answer, refuse) => { open.push({ project, answer, refuse }); }));
  return { open, ask: (project = 'a') => ask(null, project) };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

it('answers everyone who asks meanwhile with one later look', async () => {
  const { open, ask } = asked(), first = ask(), others = [ask(), ask(), ask()];
  await settled();
  expect(open).toHaveLength(1);
  open[0]!.answer('before');
  expect(await first).toBe('before');
  await settled();
  // It starts after the first one, so it also knows what the later ones asked about.
  expect(open).toHaveLength(2);
  const late = ask();
  open[1]!.answer('after');
  expect(await Promise.all(others)).toEqual(['after', 'after', 'after']);
  await settled();
  expect(open).toHaveLength(3);
  open[2]!.answer('latest');
  expect(await late).toBe('latest');
});

it('asks again after a failure and never lets one project wait for another', async () => {
  const { open, ask } = asked(), first = ask(), second = ask(), other = ask('b');
  expect(open.map(item => item.project)).toEqual(['a', 'b']);
  open[1]!.answer('b is fast');
  expect(await other).toBe('b is fast');
  open[0]!.refuse(new Error('Git was too slow'));
  await expect(first).rejects.toThrow('Git was too slow');
  await settled();
  expect(open).toHaveLength(3);
  open[2]!.answer('now it works');
  expect(await second).toBe('now it works');
  void ask();
  expect(open).toHaveLength(4);
});

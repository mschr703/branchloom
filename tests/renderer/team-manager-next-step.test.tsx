// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamManagerNextStep } from '../../src/renderer/components/TeamManagerNextStep';
import type { TeamManagerGroupStatus } from '../../src/shared/team-manager-coordination';

const mapping = '12000000-0000-4000-8000-000000000001';
const records = '34000000-0000-4000-8000-000000000002';
const other = '56000000-0000-4000-8000-000000000003';
const stamp = '2026-03-10T10:00:00Z';
const cards = [{ id: records, title: 'Ausflüge' }, { id: mapping, title: 'Reisekatalog' }];
const group: TeamManagerGroupStatus = {
  groupId: '78000000-0000-4000-8000-000000000004', revision: 6, cardIds: [records, mapping],
  state: 'failed', locked: false, stale: false, expectedMessages: 0, expectedCards: { [records]: 3, [mapping]: 7 },
  agreement: 'Private fixture agreement', detail: 'Synthetic diagnostic payload',
  runs: [{ cardId: records, runId: '91000000-0000-4000-8000-000000000005', state: 'finished', at: stamp },
    { cardId: mapping, runId: '92000000-0000-4000-8000-000000000006', state: 'finished', at: stamp }],
  check: { kind: 'json-fields', mappingCardId: mapping, mappingFile: 'catalog.json', recordsCardId: records, recordsFile: 'offers.json' },
};

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const open = vi.fn();
  const render = (update: Partial<TeamManagerGroupStatus>, visible = cards, link = true) => act(async () => {
    root.render(<TeamManagerNextStep group={{ ...group, ...update }} cards={visible} onOpenCard={link ? open : undefined} />);
  });
  return { host, render, open, action: () => host.querySelector('button') };
}

it.each(['waiting', 'running', 'passed', 'unchecked'] as const)('leaves a %s group alone without an actionable signal', async state => {
  const { host, render } = setup();
  await render({ state, detail: 'Der Test ist fehlgeschlagen.' });
  expect(host.childElementCount).toBe(0);
});

it('links the failed run to its own card, prioritizes an unconfirmed run and drops the action after recovery', async () => {
  const { render, host, action, open } = setup();
  const failed = { ...group.runs[1]!, state: 'failed' as const };
  await render({ runs: [group.runs[0]!, failed] });
  expect(host.textContent).toContain('Fehler oder Abbruch');
  expect(host.textContent).toContain('Reisekatalog');
  expect(open).not.toHaveBeenCalled();
  await act(async () => action()!.click());
  expect(open).toHaveBeenCalledExactlyOnceWith(mapping);
  await render({ state: 'blocked', runs: [{ ...group.runs[0]!, state: 'uncertain' }, failed] });
  expect(host.textContent).toContain('vor einem Neustart');
  expect(host.textContent).toContain('Ausflüge');
  await act(async () => action()!.click());
  expect(open).toHaveBeenLastCalledWith(records);
  await render({ state: 'passed' });
  expect(host.childElementCount).toBe(0);
});

it('does not send people to another card if a run is missing from this board or not part of this group', async () => {
  const { render, host, action } = setup();
  const run = { ...group.runs[0]!, state: 'uncertain' as const };
  await render({ state: 'running', runs: [run] }, [cards[1]!]);
  expect(host.textContent).toContain('#340000');
  expect(action()).toBeNull();
  await render({ state: 'running', runs: [{ ...run, cardId: other }] }, [...cards, { id: other, title: 'Andere Karte' }]);
  expect(host.childElementCount).toBe(0);
});

it('suggests comparing mapping and records by role without echoing paths, diagnostics or agreement text', async () => {
  const { render, host, action, open } = setup();
  await render({});
  expect(host.textContent).toContain('Zuordnung aus „Reisekatalog“');
  expect(host.textContent).toContain('Datensätzen aus „Ausflüge“');
  for (const privateText of [group.agreement, group.detail, 'catalog.json', 'offers.json'])
    expect(host.innerHTML).not.toContain(privateText);
  await act(async () => action()!.click());
  expect(open).toHaveBeenCalledExactlyOnceWith(records);
  await render({}, cards, false);
  expect(host.textContent).toContain('Feldnamen und Datentypen');
  expect(action()).toBeNull();
});

it('uses the verified joint test instead of blaming a single card and never reuses it for a stale agreement', async () => {
  const { render, host, action } = setup();
  const combinedTest = { state: 'failed' as const, head: 'a'.repeat(40), at: stamp, detail: 'Private failure details' };
  await render({ combinedTest });
  expect(host.textContent).toContain('gemeinsamen Test');
  expect(host.textContent).toContain('a'.repeat(10));
  expect(host.textContent).not.toContain('Feldnamen');
  expect(host.textContent).not.toContain(combinedTest.detail);
  expect(action()).toBeNull();
  await render({ stale: true, state: 'blocked', combinedTest });
  expect(host.textContent).toContain('Version 6 der Absprache');
  expect(host.textContent).not.toContain('a'.repeat(10));
  await render({ combinedTest: { ...combinedTest, head: '/private/path' } });
  expect(host.textContent).not.toContain('private');
});

it('suggests checks for blockers without asserting an unrecorded cause or showing a raw message', async () => {
  const { render, host, action } = setup();
  await render({ state: 'blocked', check: undefined });
  expect(host.textContent).toContain('Git-Ausgangsstand');
  expect(host.textContent).toContain('geänderten Dateien');
  await render({ state: 'blocked', expectedMessages: 2, runs: [
    { ...group.runs[0]!, state: 'running' }, group.runs[1]!,
  ] });
  expect(host.textContent).toContain('ob Antworten abgerufen wurden');
  expect(host.textContent).not.toContain(group.detail);
  expect(action()).toBeNull();
});

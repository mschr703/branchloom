// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamProjectRules } from '../../src/renderer/components/TeamProjectRules';
import { AGENT_CONTEXT_WITHHELD, AGENT_RULES_CHANGED, type AgentRules } from '../../src/shared/team-agent-context';

const scope = { workspaceId: 'w1', projectId: 'p1', expectedMemberId: 'm1' };
const studio: Record<string, ReturnType<typeof vi.fn>> = {}, editing = vi.fn();
let host: HTMLElement, root: Root, saved: AgentRules;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  saved = { revision: 3, rules: [{ body: 'Preise immer in Cent.', enabled: true }, { body: 'Alt.', enabled: false }] };
  editing.mockClear();
  studio.teamAgentRules = vi.fn(async () => saved);
  studio.setTeamAgentRules = vi.fn(async ({ rules }) => saved = { revision: saved.revision + 1, rules });
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); Reflect.deleteProperty(window, 'studio'); vi.unstubAllGlobals(); });

const show = (props: object = {}) => act(async () => root.render(<TeamProjectRules {...scope} canChange refresh={0} onEditing={editing} {...props} />));
const button = (label: string, at = 0) => [...host.querySelectorAll('button')].filter((item) => item.textContent === label)[at];
const press = (label: string, at = 0) => act(async () => button(label, at)!.click());
const write = (text: string) => act(async () => {
  const field = host.querySelector('textarea')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const sent = () => studio.setTeamAgentRules!.mock.calls.at(-1)![0];

it('shows people who may start agents which rules those agents get, without anything to change', async () => {
  await show({ canChange: false });
  expect(studio.teamAgentRules).toHaveBeenCalledExactlyOnceWith(scope);
  expect(host.textContent).toContain('Preise immer in Cent.');
  expect(host.textContent).not.toContain('Alt.');
  expect(host.textContent).toContain('Ändern kann sie der Team-Owner.');
  expect(host.querySelectorAll('button, input, textarea')).toHaveLength(0);
  saved = { revision: 4, rules: [{ body: 'Alt.', enabled: false }] };
  await show({ canChange: false, refresh: 1 });
  expect(host.textContent).toBe('');
});

it('lets the owner add, switch, change and remove rules', async () => {
  await show();
  expect(host.textContent).toContain('2 / 30');
  await press('Regel hinzufügen');
  expect(editing).toHaveBeenLastCalledWith(false);
  await write('Tests zuerst.');
  expect(editing).toHaveBeenLastCalledWith(true);
  await press('Speichern');
  // The newest one comes first, as on the own device.
  expect(sent()).toEqual({ ...scope, expectedRevision: 3, rules: [{ body: 'Tests zuerst.', enabled: true }, ...[{ body: 'Preise immer in Cent.', enabled: true }, { body: 'Alt.', enabled: false }]] });
  expect(host.querySelector('textarea')).toBeNull();
  expect(editing).toHaveBeenLastCalledWith(false);
  await act(async () => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[2]!.click());
  expect(sent()).toMatchObject({ expectedRevision: 4, rules: [{}, {}, { body: 'Alt.', enabled: true }] });
  await press('Bearbeiten', 1);
  await write('Preise in Cent.');
  await press('Speichern');
  expect(sent()).toMatchObject({ expectedRevision: 5, rules: [{}, { body: 'Preise in Cent.', enabled: true }, {}] });
  await press('Entfernen', 2);
  expect(studio.setTeamAgentRules).toHaveBeenCalledTimes(3);
  await press('Endgültig entfernen');
  expect(sent()).toMatchObject({ expectedRevision: 6, rules: [{ body: 'Tests zuerst.' }, { body: 'Preise in Cent.' }] });
  expect(host.textContent).toContain('2 / 30');
});

it('keeps the words when somebody else changed the rules meanwhile, and loads the current ones on request', async () => {
  studio.setTeamAgentRules!.mockRejectedValueOnce(new Error(AGENT_RULES_CHANGED)).mockRejectedValueOnce(new Error(AGENT_CONTEXT_WITHHELD));
  await show();
  await press('Regel hinzufügen');
  await write('Tests zuerst.');
  await press('Speichern');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('Die Projektregeln wurden inzwischen geändert.');
  saved = { revision: 9, rules: [{ body: 'Vom Owner am anderen Gerät.', enabled: true }] };
  await press('Neu laden');
  expect(host.textContent).toContain('Vom Owner am anderen Gerät.');
  expect(host.querySelector('textarea')!.value).toBe('Tests zuerst.');
  await press('Speichern');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('könnte Zugangsdaten oder private Pfade nennen');
  // Nothing newer to load, the words themselves are the problem.
  expect(button('Neu laden')).toBeUndefined();
  await press('Speichern');
  expect(sent()).toMatchObject({ expectedRevision: 9, rules: [{ body: 'Tests zuerst.' }, { body: 'Vom Owner am anderen Gerät.' }] });
});

it('refuses the same rule twice and says how many reach an agent', async () => {
  saved.rules = Array.from({ length: 30 }, (_, at) => ({ body: `Regel ${at}`, enabled: true }));
  await show();
  expect(button('Regel hinzufügen')).toBeUndefined();
  expect(host.querySelector('.review-rules-head span')?.textContent).toBe('30 / 30');
  expect(host.querySelectorAll('.review-rules-list > li')).toHaveLength(30);
  expect(host.textContent).not.toContain('die ersten 10');
  await press('Bearbeiten');
  await write(' Regel 5 ');
  await press('Speichern');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('Diese Regel gibt es schon.');
  expect(studio.setTeamAgentRules).not.toHaveBeenCalled();
  // Its own words are no second rule.
  await write('Regel 0');
  await press('Speichern');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('textarea')).toBeNull();
});

it('says when it could not be read, and shows nothing of another project meanwhile', async () => {
  studio.teamAgentRules!.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await show();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('Der Teamserver ist gerade nicht erreichbar.');
  await press('Neu laden');
  expect(host.textContent).toContain('Preise immer in Cent.');
  studio.teamAgentRules!.mockReturnValueOnce(new Promise(() => undefined));
  await show({ projectId: 'p2' });
  expect(host.textContent).not.toContain('Preise');
});

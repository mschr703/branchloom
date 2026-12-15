// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamHandoffPreview } from '../../src/renderer/components/TeamHandoffPreview';
import type { TeamCoordinationGroup, TeamCoordinationMessage } from '../../src/shared/team-coordination';
import { checkedTeamHandoffPreview, teamHandoffExcerpt, TEAM_LAUNCH_MESSAGE_BUDGET,
  type TeamHandoffPreview as Preview } from '../../src/shared/team-handoff-preview';
import { TEAM_RUN_READY, TEAM_RUN_WAITING, type TeamRunDependency, type TeamRunGate } from '../../src/shared/team-run-gate';
import type { StudioAPI } from '../../src/shared/types';

type Props = ComponentProps<typeof TeamHandoffPreview>;
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = { workspaceId: id(1), projectId: id(2), cardId: id(3), expectedMemberId: id(4) };
const source = id(5);
const stamp = '2026-03-01T10:00:00.000Z';
const dependency: TeamRunDependency = { prerequisiteCardId: source, source: 'manual', status: 'member',
  runId: id(6), detail: TEAM_RUN_READY.member };
const gate: TeamRunGate = { cardId: scope.cardId, canStart: true, dependencies: [dependency] };
const blocked: TeamRunGate = { ...gate, canStart: false, dependencies: [
  { ...dependency, runId: null, status: 'blocked', detail: TEAM_RUN_WAITING.active },
] };
const note: TeamCoordinationMessage = { id: id(7), cardId: source, runId: id(6), kind: 'note', replyTo: null,
  text: 'Aktuelle Übergabe. ' + 'A'.repeat(175) + 'NICHT IM AUSZUG' + 'B'.repeat(175) + ' Feldname ist artikelId.', createdAt: stamp };
const old = { ...note, id: id(8), runId: id(9), text: 'Veraltete Übergabe' };
const last = { ...note, id: id(10), runId: id(11), cardId: scope.cardId, text: 'Andere Karte' };
const group: TeamCoordinationGroup = { id: id(12), revision: 3, stale: false, updatedAt: stamp, agreement: 'Namen abgleichen.',
  cards: [source, scope.cardId].map((cardId, i) => ({ id: cardId, title: i ? 'Ansicht' : 'Daten', active: true, changed: false })),
  messages: [old, ...Array.from({ length: 8 }, (_, i) => ({
    ...last, id: id(20 + i), kind: 'question' as const, text: 'Frage ' + i,
  })), note, last] };
const limit = TEAM_LAUNCH_MESSAGE_BUDGET / 10;
const excerpt = teamHandoffExcerpt(note.text, limit);
const entry = { cardId: source, status: 'current' as const, runId: note.runId, messageId: note.id,
  createdAt: stamp, limit, characters: excerpt.length };
const preview = checkedTeamHandoffPreview({ projectId: scope.projectId, cardId: scope.cardId, groupId: group.id,
  groupRevision: group.revision, messageCount: group.messages.length, lastMessageId: last.id,
  state: 'ready', entries: [entry] }, scope.projectId, scope.cardId);

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const read = vi.fn<StudioAPI['teamHandoffPreview']>().mockResolvedValue(preview);
  const open = vi.fn();
  const start = vi.fn();
  vi.stubGlobal('studio', { teamHandoffPreview: read, startTeamMemberAgent: start, startTeamFollow: start });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const render = (props: Partial<Props> = {}) => act(async () => root.render(
    <TeamHandoffPreview {...scope} gate={gate} group={group} onOpenCard={open} {...props} />));
  const click = (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)!.click());
  const show = () => click('.team-handoff-toggle');
  const deferRead = () => {
    let resolve!: (value: Preview) => void;
    read.mockReturnValueOnce(new Promise<Preview>(done => { resolve = done; }));
    return (value: Preview) => act(async () => resolve(value));
  };
  const text = () => host.querySelector('.team-handoff-text')?.textContent;
  const noText = () => {
    expect(text()).toBeFalsy();
    expect(host.textContent).not.toContain('Aktuelle Übergabe');
    expect(host.textContent).not.toContain(old.text);
    expect(start).not.toHaveBeenCalled();
  };
  return { host, read, open, start, render, click, show, text, noText, deferRead };
}

it('reads only on demand, renders the exact launch excerpt and opens the predecessor without launching an agent', async () => {
  const view = setup();
  await view.render();
  expect(view.read).not.toHaveBeenCalled();
  view.noText();
  await view.show();
  expect(view.read).toHaveBeenCalledExactlyOnceWith(scope);
  expect(view.text()).toBe(excerpt);
  expect(view.host.textContent).toContain('Ausschnitt');
  expect(view.text()).toContain('Feldname ist artikelId.');
  expect(view.host.textContent).not.toMatch(/Veraltete Übergabe|NICHT IM AUSZUG|Andere Karte/);
  await view.click('.team-handoff-card');
  expect(view.open).toHaveBeenCalledExactlyOnceWith(source);
  expect(view.start).not.toHaveBeenCalled();
});

it('does not expose local session IDs, or offer a link without a navigation callback', async () => {
  const view = setup();
  const approved: TeamRunDependency = { ...dependency, status: 'approved', detail: TEAM_RUN_READY.approved, runId: null };
  view.read.mockResolvedValue({ ...preview, entries: [{ ...entry, runId: null }] });
  await view.render({ gate: { ...gate, dependencies: [approved] }, onOpenCard: undefined });
  await view.show();
  expect(view.text()).toBe(excerpt);
  expect(view.host.textContent).toContain('Lokaler Beleg');
  expect(view.host.textContent).not.toContain(note.runId.slice(0, 8));
  expect(view.host.querySelector('.team-handoff-card')).toBeNull();
});

it.each([
  { expectedMemberId: id(40) }, { workspaceId: id(41) }, { projectId: id(42) },
  { cardId: id(43), gate: { ...gate, cardId: id(43) } },
])('discards loaded and late handoffs after a scope change %j', async next => {
  const view = setup();
  await view.render(); await view.show();
  expect(view.text()).toBe(excerpt);
  await view.render(next); view.noText();
  await view.render(); view.noText();
  expect(view.read).toHaveBeenCalledOnce();
  const resolve = view.deferRead();
  await view.show();
  await view.render(next);
  await resolve(preview);
  expect(view.read).toHaveBeenCalledTimes(2);
  view.noText();
  expect(view.open).not.toHaveBeenCalled();
});

it.each([
  ['group', { groupId: id(44) }], ['revision', { groupRevision: 4 }],
  ['count', { messageCount: group.messages.length - 1 }], ['last message', { lastMessageId: old.id }],
  ['predecessor', { entries: [{ ...entry, cardId: id(45) }] }],
  ['run', { entries: [{ ...entry, runId: id(46) }] }],
  ['message', { entries: [{ ...entry, messageId: id(47) }] }],
  ['timestamp', { entries: [{ ...entry, createdAt: '2026-03-01T10:00:01.000Z' }] }],
  ['character count', { entries: [{ ...entry, characters: excerpt.length - 1 }] }],
] as const)('rejects a preview that no longer matches the visible %s', async (_label, change) => {
  const view = setup();
  view.read.mockResolvedValue(checkedTeamHandoffPreview({ ...preview, ...change }, scope.projectId, scope.cardId));
  await view.render(); await view.show();
  expect(view.read).toHaveBeenCalledOnce();
  expect(view.host.querySelector('.team-handoff-error')).not.toBeNull();
  view.noText();
});

it.each([
  ['different run', { runId: old.runId }], ['different card', { cardId: last.cardId }],
  ['question', { kind: 'question' }],
] satisfies [string, Partial<TeamCoordinationMessage>][])('does not mistake a %s for the referenced note', async (_label, change) => {
  const view = setup();
  await view.render({ group: { ...group, messages: group.messages.map(m => m.id === note.id ? { ...m, ...change } : m) } });
  await view.show();
  expect(view.host.querySelector('.team-handoff-error')).not.toBeNull();
  view.noText();
});

it.each(['older', 'missing'] as const)('does not fall back to historical text for a %s note', async status => {
  const view = setup();
  view.read.mockResolvedValue({ ...preview, entries: [{ cardId: source, status }] });
  await view.render(); await view.show();
  expect(view.host.querySelector('.team-handoff-error')).toBeNull();
  expect(view.host.textContent).toContain(status === 'older' ? 'früheren Läufen' : 'keine aktuelle Notiz');
  view.noText();
});

it.each([
  ['source is inactive', group.cards.map(c => c.id === source ? { ...c, active: false } : c)],
  ['source was edited', group.cards.map(c => c.id === source ? { ...c, changed: true } : c)],
  ['target is absent', group.cards.map(c => c.id === scope.cardId ? { ...c, id: id(48) } : c)],
] satisfies [string, TeamCoordinationGroup['cards']][])('rejects a ready reply if the %s', async (_label, cards) => {
  const view = setup();
  await view.render({ group: { ...group, cards } }); await view.show();
  expect(view.host.querySelector('.team-handoff-error')).not.toBeNull();
  view.noText();
});

it('does not link to an archived predecessor in a stale agreement', async () => {
  const view = setup();
  const cards = group.cards.map(c => c.id === source ? { ...c, active: false, changed: true } : c);
  view.read.mockResolvedValue({ ...preview, state: 'stale', entries: [{ cardId: source, status: 'blocked' }] });
  await view.render({ group: { ...group, stale: true, cards }, gate: blocked });
  await view.show();
  expect(view.host.textContent).toContain('veraltet');
  expect(view.host.querySelector('.team-handoff-card')).toBeNull();
  view.noText();
});

it('removes the preview when a gate is empty or belongs to another card', async () => {
  const view = setup();
  await view.render(); await view.show();
  expect(view.text()).toBe(excerpt);
  for (const invalid of [{ ...gate, dependencies: [] }, { ...gate, cardId: id(49) }]) {
    await view.render({ gate: invalid });
    expect(view.host.querySelector('.team-handoff-toggle')).toBeNull();
    view.noText();
  }
  expect(view.read).toHaveBeenCalledOnce();
});

it.each([
  ['new run', { gate: { ...gate, dependencies: [{ ...dependency, runId: id(50) }] } }],
  ['blocked gate', { gate: blocked }],
  ['new group revision', { group: { ...group, revision: group.revision + 1 } }],
  ['stale agreement', { group: { ...group, stale: true } }],
  ['deleted agreement', { group: null }],
  ['same last message with different count', { group: { ...group, messages: group.messages.slice(1) } }],
  ['same count with different last message', { group: { ...group, messages: [...group.messages.slice(0, -1), { ...last, id: id(51) }] } }],
] satisfies [string, Partial<Props>][])('clears the previous excerpt as soon as the context changes to %s', async (_label, changed) => {
  const view = setup();
  await view.render(); await view.show();
  expect(view.text()).toBe(excerpt);
  await view.render({ gate: { ...gate, dependencies: [{ ...dependency }] }, group: { ...group } });
  expect(view.read).toHaveBeenCalledOnce();
  const obsolete = view.deferRead();
  await view.render(changed); view.noText();
  const fresh = view.deferRead();
  await view.render(); view.noText();
  expect(view.read).toHaveBeenCalledTimes(3);
  await obsolete(preview);
  view.noText();
  await fresh(preview);
  expect(view.text()).toBe(excerpt);
});

it('rejects a ready reply for a blocked gate and never substitutes historical text on refresh', async () => {
  const view = setup();
  await view.render({ gate: blocked }); await view.show();
  expect(view.host.querySelector('.team-handoff-error')).not.toBeNull();
  view.noText();
  view.read.mockResolvedValue({ ...preview, state: 'blocked', entries: [{ cardId: source, status: 'blocked' }] });
  await view.click('.team-handoff-error button');
  expect(view.host.querySelector('.team-handoff-error')).toBeNull();
  expect(view.host.textContent).toContain('noch nicht bestätigt');
  view.noText();
});

it('clears stale text when refreshing fails, keeps transport details private and lets the user retry', async () => {
  const view = setup();
  await view.render(); await view.show();
  expect(view.text()).toBe(excerpt);
  view.read.mockRejectedValueOnce(new Error('Untrusted transport details'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(view.host.querySelector('.team-handoff-error')?.textContent).toBeTruthy();
  expect(view.host.textContent).not.toContain('Untrusted transport details');
  view.noText();
  await view.click('.team-handoff-error button');
  expect(view.text()).toBe(excerpt);
  await view.show();
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(view.read).toHaveBeenCalledTimes(3);
  view.noText();
});

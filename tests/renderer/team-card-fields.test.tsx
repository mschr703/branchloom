// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamProjectMember } from '../../src/main/team-remote-client';
import { CardTeamDraftSection } from '../../src/renderer/components/CardTeamDraftSection';
import { HostedCardAssigneeControl } from '../../src/renderer/components/HostedCardAssigneeControl';
import { TeamCardAssigneeControl } from '../../src/renderer/components/TeamCardAssigneeControl';
import { TeamCardColumnControl } from '../../src/renderer/components/TeamCardColumnControl';
import { TeamCardCreateControl } from '../../src/renderer/components/TeamCardCreateControl';
import { TeamCardPlanLinks } from '../../src/renderer/components/TeamCardPlanLinks';
import { TeamCardPlanningControl } from '../../src/renderer/components/TeamCardPlanningControl';
import { TeamCardPlanningRequests } from '../../src/renderer/components/TeamCardPlanningRequests';
import { TeamCardPriorityControl } from '../../src/renderer/components/TeamCardPriorityControl';
import { TeamCardTitleControl } from '../../src/renderer/components/TeamCardTitleControl';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

let host: HTMLElement, root: Root;
const studio: Record<string, ReturnType<typeof vi.fn>> = {};
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  for (const key of Object.keys(studio)) delete studio[key];
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); Reflect.deleteProperty(window, 'studio'); vi.unstubAllGlobals();
});

const show = (node: ReactNode, language: LanguagePreference = 'de') =>
  act(async () => root.render(<UiLanguageContext.Provider value={language}>{node}</UiLanguageContext.Provider>));
const pick = (value: string) => act(async () => {
  const select = host.querySelector('select')!;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
/** Lets waiting and drawing take turns until the page shows it. */
const until = (check: () => void) => vi.waitFor(async () => { await act(async () => undefined); check(); });
const send = () => act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
const scope = { workspaceId: 'workspace', projectId: 'project' };
const onReload = async () => undefined;
const member = (id: string, displayName: string): TeamProjectMember => ({ id, displayName, role: 'developer', roleRevision: 0,
  projectAccess: 'edit', canEditDraft: true, canManageTask: false, canStartAgent: true });

it('saves a chosen priority at once, without a button', async () => {
  studio.setTeamCardPriority = vi.fn().mockResolvedValue({ revision: 5 });
  const field = (revision: number, priority: 'none' | 'high' = 'none') =>
    <TeamCardPriorityControl {...scope} card={{ id: 'card', priority, revision }} onReload={onReload} />;
  await show(field(4));
  expect(host.querySelector('button')).toBeNull();
  await pick('high');
  expect(studio.setTeamCardPriority).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ priority: 'high', expectedRevision: 4 }));
  expect(host.querySelector('select')!.value).toBe('high');
  expect(host.querySelector('button')).toBeNull();
  await show(field(5, 'high'));
  await show(field(6));
  expect(host.querySelector('select')!.value).toBe('none');
  await pick('none');
  expect(studio.setTeamCardPriority).toHaveBeenCalledOnce();
});

it('goes on by itself when somebody only moved the card meanwhile', async () => {
  let revision = 4;
  const changed = new Error('Team card changed. Reload before retrying.');
  studio.setTeamCardPriority = vi.fn().mockRejectedValueOnce(changed).mockResolvedValueOnce({ revision: 6 });
  const field = () => <TeamCardPriorityControl {...scope} card={{ id: 'card', priority: 'none', revision }} onReload={async () => { revision = 5; root.render(field()); }} />;
  await act(async () => root.render(field()));
  await pick('high');
  await vi.waitFor(() => expect(studio.setTeamCardPriority).toHaveBeenCalledTimes(2));
  const [first, second] = studio.setTeamCardPriority.mock.calls.map(([input]) => input);
  expect(second).toMatchObject({ priority: 'high', expectedRevision: 5 });
  expect(second.mutationId).not.toBe(first.mutationId);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('names the priority someone else set and does not overwrite it on its own', async () => {
  let card = { id: 'card', priority: 'none' as 'none' | 'low', revision: 4 };
  studio.setTeamCardPriority = vi.fn().mockRejectedValue(new Error('Team card changed. Reload before retrying.'));
  const field = () => <TeamCardPriorityControl {...scope} card={card} onReload={async () => { card = { ...card, priority: 'low', revision: 5 }; root.render(field()); }} />;
  await act(async () => root.render(field()));
  await pick('high');
  await until(() => expect(host.querySelector('[role="status"]')?.textContent).toContain('Im Team steht jetzt „Niedrig“'));
  expect(host.querySelector('select')!.value).toBe('high');
  expect(studio.setTeamCardPriority).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  // The own choice can still win, but only on purpose.
  studio.setTeamCardPriority.mockResolvedValue({ revision: 6 });
  await send();
  expect(studio.setTeamCardPriority).toHaveBeenLastCalledWith(expect.objectContaining({ priority: 'high', expectedRevision: 5 }));
  await show(<TeamCardPriorityControl {...scope} card={{ id: 'other', priority: 'low', revision: 1 }} onReload={onReload} />);
  expect(host.querySelector('select')!.value).toBe('low');
});

it('does not call a saved priority failed when only the reload fails', async () => {
  studio.setTeamCardPriority = vi.fn().mockResolvedValue({ revision: 5 });
  const onSaved = vi.fn();
  await show(<TeamCardPriorityControl {...scope} card={{ id: 'card', priority: 'none', revision: 4 }} onSaved={onSaved}
    onReload={async () => { throw new Error('Coordinator is unavailable.'); }} />);
  await pick('high');
  expect(onSaved).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Gespeichert.');
  expect(host.querySelector('select')!.value).toBe('high');
  expect(host.querySelector('.secondary-button')).toBeNull();
});

it('keeps a chosen person across other changes and starts a new request after a refusal', async () => {
  studio.assignTeamCard = vi.fn().mockRejectedValueOnce(new Error("Error invoking remote method 'studio:assignTeamCard': Error: Team card changed. Reload before retrying."))
    .mockResolvedValueOnce({ revision: 6 });
  const field = (revision: number) => <TeamCardAssigneeControl {...scope} expectedMemberId="reader" members={[member('ada', 'Ada'), member('bo', 'Bo')]} rosterError=""
    canManageTask card={{ id: 'card', revision, assigneeMemberId: null }} onReload={onReload} />;
  await show(field(4));
  await pick('bo');
  // The board on screen never reached a newer card, so nothing is sent again by itself.
  await until(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('inzwischen geändert'));
  await show(field(5));
  expect(host.querySelector('select')!.value).toBe('bo');
  await send();
  const [first, second] = studio.assignTeamCard.mock.calls.map(([input]) => input);
  expect(second).toMatchObject({ expectedMemberId: 'reader', assigneeMemberId: 'bo', expectedRevision: 5 });
  expect(second.mutationId).not.toBe(first.mutationId);
});

it('repeats an unconfirmed assignment as the same request even after the card moved on', async () => {
  studio.assignTeamCard = vi.fn().mockRejectedValueOnce(new Error('Coordinator is unavailable.')).mockResolvedValueOnce({ revision: 5 });
  const field = (revision: number) => <TeamCardAssigneeControl {...scope} expectedMemberId="reader" members={[member('ada', 'Ada')]} rosterError=""
    canManageTask card={{ id: 'card', revision, assigneeMemberId: null }} onReload={onReload} />;
  await show(field(4));
  await pick('ada');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Verbindung unterbrochen');
  await show(field(5));
  await send();
  const [first, second] = studio.assignTeamCard.mock.calls.map(([input]) => input);
  expect(second).toEqual(first);
});

it('shows confirmed planning as plain text to everyone who cannot change it', async () => {
  const card = { id: 'card', planningArea: 'Automat', nextStep: 'Preise vergleichen', revision: 2 };
  await show(<TeamCardPlanningControl {...scope} card={card} canApply={false} onReload={onReload} />);
  expect(host.querySelector('input, form, button')).toBeNull();
  expect(host.querySelector('dt')?.textContent).toBe('Planungsbereich');
  expect(host.querySelector('dd')?.textContent).toBe('Automat');
  // The card already shows its next step above this part.
  expect(host.textContent).not.toContain('Preise vergleichen');
  await show(<TeamCardPlanningControl {...scope} card={{ ...card, planningArea: null }} canApply={false} onReload={onReload} />);
  expect(host.textContent).toBe('');
});

const languages: LanguagePreference[] = ['en', 'fr', 'zh-CN', 'ru'];
const german = /[äöüß]|\b(?:der|die|das|und|nicht|Karte|Spalte|Planung|Zuweisen|Verschieben|Niemand|Keine|Stand)\b/;
it.each(languages)('names every field of a shared card in %s', async language => {
  Object.assign(studio, { hostedCardAssigneeOptions: vi.fn().mockResolvedValue({ assigneeMemberId: null, revision: 1, members: [] }) });
  const card = { id: 'card', title: 'T', revision: 2, priority: 'none' as const, columnId: 'a', planningArea: null, nextStep: null, assigneeMemberId: 'gone' };
  await show(<>
    <TeamCardAssigneeControl {...scope} expectedMemberId="reader" members={[]} rosterError="x" canManageTask card={card} onReload={onReload} />
    <HostedCardAssigneeControl projectId="project" cardId="card" assigneeMemberId={null} />
    <TeamCardPriorityControl {...scope} card={card} onReload={onReload} />
    <TeamCardColumnControl expectedMemberId="reader" {...scope} card={card} columns={[{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]} canStartAgent onReload={onReload} />
    <TeamCardPlanningControl {...scope} card={card} canApply onReload={onReload} />
    <TeamCardTitleControl {...scope} card={card} onReload={onReload} />
  </>, language);
  const words = [host.textContent, ...[...host.querySelectorAll('[aria-label], [placeholder]')]
    .flatMap(node => [node.getAttribute('aria-label'), node.getAttribute('placeholder')])].filter(Boolean).join(' | ');
  expect(words).not.toMatch(german);
});

const request = { id: 'r1', status: 'pending', authorName: 'Lea', createdAt: '2026-12-22T09:00:00.000Z', planningArea: 'Shop', nextStep: null,
  rationale: 'Synthetic', baseRevision: 2, sourceMessageId: null, sourceManagerReplyId: null };
const proposals = (revision: number, extra: Partial<React.ComponentProps<typeof TeamCardPlanningRequests>> = {}, area = 'Automat') =>
  <TeamCardPlanningRequests {...scope} card={{ id: 'card', planningArea: area, nextStep: null, plannedDueDate: null, revision }}
    canPropose canDecide={false} offline={false} onReload={onReload} {...extra} />;
const area = () => host.querySelector<HTMLInputElement>('[aria-label="Vorgeschlagener Planungsbereich"]')!;

it('follows the team version in a proposal nobody has started yet', async () => {
  studio.teamCardPlanningRequests = vi.fn().mockResolvedValue([]);
  await show(proposals(2));
  await show(proposals(3, {}, 'Laden'));
  expect(area().value).toBe('Laden');
  expect(host.textContent).not.toContain('Die Karte hat sich geändert');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(area(), 'Mein Bereich');
    area().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await show(proposals(4, {}, 'Lager'));
  expect(area().value).toBe('Mein Bereich');
  expect(host.textContent).toContain('Die Karte hat sich geändert. Dein Entwurf bleibt erhalten.');
});

it.each(languages)('names suggestions and decisions on a shared card in %s', async language => {
  studio.teamCardPlanningRequests = vi.fn().mockResolvedValue([request, { ...request, id: 'r2', sourceMessageId: 'message-1', baseRevision: 1 },
    { ...request, id: 'r3', status: 'accepted' }, { ...request, id: 'r4', status: 'rejected', decisionReason: 'x' }]);
  await show(<>{proposals(2)}{proposals(2, { canDecide: true, focusRequestId: 'missing' })}{proposals(2, { offline: true })}</>, language);
  const words = [host.textContent, ...[...host.querySelectorAll('[aria-label], [placeholder]')]
    .flatMap(node => [node.getAttribute('aria-label'), node.getAttribute('placeholder')])].filter(Boolean).join(' | ').replaceAll('Automat', '');
  expect(words).not.toMatch(german);
  expect(words).toContain('Lea');
});

it.each(languages)('names the shared draft of a hosted card in %s', async language => {
  studio.teamProjectLink = vi.fn().mockResolvedValue({ workspaceId: 'workspace' });
  studio.teamWorkspace = vi.fn().mockRejectedValue(new Error('x')); studio.teamBoard = vi.fn().mockRejectedValue(new Error('x'));
  await show(<CardTeamDraftSection projectId="project" cardId="card" cardTitle="T" teamReviewFocus={{ cardId: 'card', requestId: 'r', token: 1 }} />, language);
  expect(host.querySelector('details')).not.toBeNull();
  expect(host.textContent).not.toMatch(german);
  studio.teamProjectLink = vi.fn().mockRejectedValue(new Error('x'));
  await show(<CardTeamDraftSection key="b" projectId="project" cardId="card" cardTitle="T" />, language);
  expect(host.querySelector('[role="alert"]')!.textContent).not.toMatch(german);
});

it.each(languages)('names creating a card and its plan boxes in %s', async language => {
  const node = (id: string, planState: string) => ({ id, planState, reference: { kind: 'card', cardId: 'card' } });
  studio.teamWhiteboard = vi.fn().mockResolvedValue({ projectId: 'project', nodes: Array.from({ length: 10 }, (_, n) => node('n' + n, n ? 'draft' : 'accepted')) });
  const pending = { workspaceId: 'workspace', projectId: 'project', memberId: 'me', columnId: 'gone', title: 'T', mutationId: 'm', cardId: null,
    before: { childCardId: 'other', expectedChildRevision: 2 } };
  studio.pendingTeamCardCreate = vi.fn().mockResolvedValue(pending);
  const board = { queueState: 'running', columns: [{ id: 'a', name: 'A', startsAgent: false }], cards: [] } as never;
  const create = { ...scope, expectedMemberId: 'me', board, canPropose: true, onOpenWhiteboard: () => undefined, onCreated: async () => undefined };
  await show(<>
    <TeamCardPlanLinks {...scope} cardId="card" offline={false} onOpenNode={() => undefined} />
    <TeamCardCreateControl {...create} canCreate /><TeamCardCreateControl {...create} canCreate={false} />
  </>, language);
  expect(host.querySelectorAll('.team-card-plan-links button')).toHaveLength(8);
  expect(host.querySelector('.team-card-create-pending')).not.toBeNull();
  expect(host.textContent + host.querySelector('section')!.getAttribute('aria-label')!).not.toMatch(german);
});

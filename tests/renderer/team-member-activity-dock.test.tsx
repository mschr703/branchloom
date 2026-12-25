// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamMemberActivityDock } from '../../src/renderer/components/TeamMemberActivityDock';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';

const uuid = (end: string) => `00000000-0000-4000-8000-${end}`;
const own = uuid('000000000001');
const colleague = uuid('000000000002');
const cards: CollaborativeTeamBoard['cards'] = [
  { id: uuid('000000000003'), columnId: uuid('000000000007'), title: 'Own task',
    priority: 'none', runningSince: null, revision: 0,
    memberRun: { runId: uuid('000000000004'),
    actorId: own, actorName: 'Same name', state: 'running', updatedAt: '2026-11-29T10:30:00.000Z' } },
  { id: uuid('000000000005'), columnId: uuid('000000000007'), title: 'Team task',
    priority: 'none', runningSince: null, revision: 0,
    memberRun: { runId: uuid('000000000006'),
    actorId: colleague, actorName: 'Same name', state: 'reserved', updatedAt: '2026-11-29T10:31:00.000Z' } },
];
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function openDock(host: HTMLElement) {
  const toggle = host.querySelector<HTMLButtonElement>('.board-session-toggle')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await act(async () => { toggle.click(); });
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
}

it('counts fresh running reports and host runs only, keeping pending, stop and stale statuses distinct', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  const runningSince = '2026-11-29T10:29:00.000Z';
  const hostCard = { ...cards[0]!, id: 'host', title: 'Host task', runningSince, memberRun: null };
  const stopping = { ...cards[0]!, id: 'stopping', title: 'Waiting for stop', memberRun: {
    ...cards[0]!.memberRun!, runId: 'stopping', stopRequestedAt: '2026-11-29T10:30:01.000Z',
  } };
  const old = { ...cards[0]!, id: 'old', title: 'Old run', memberRun: { ...cards[0]!.memberRun!, runId: 'old', updatedAt: runningSince } };
  const render = (offline: boolean) => act(async () => {
    root.render(<TeamMemberActivityDock ownMemberId={own} onOpenCard={open} observedAt="2026-11-29T10:30:30.000Z" offline={offline}
      cards={[...cards, hostCard, stopping, old]} localActivity={{ host: { actorId: own, runId: 'earlier', output: 'Private text', state: 'old' } }} />);
  });
  try {
    await render(false);
    const toggle = host.querySelector<HTMLButtonElement>('.board-session-toggle')!;
    expect(toggle.querySelector('.team-member-active-count')?.textContent).toBe('2 Agenten aktiv');
    expect(toggle.getAttribute('aria-label')).toContain('Zustand ungewiss');
    expect(toggle.getAttribute('aria-label')).toContain('Stopp angefordert');
    expect(toggle.getAttribute('aria-label')).toContain('Start reserviert');
    expect(toggle.getAttribute('aria-label')).not.toContain('Start wird gemeldet');
    await openDock(host);
    expect(host.textContent).not.toContain('Private text');
    const row = [...host.querySelectorAll<HTMLButtonElement>('.team-member-activity-row')].find(item => item.textContent?.includes('Host task'))!;
    expect(row.textContent).toContain('Hostlauf gemeldet');
    await act(async () => row.click());
    expect(open).toHaveBeenCalledExactlyOnceWith('host');
    await render(true);
    expect(toggle.querySelector('.team-member-active-count')?.textContent).toBe('Letzter Stand');
    expect(toggle.textContent).not.toContain('Agenten aktiv');
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('enlarges the selected local log in place and restores keyboard focus without stopping a run', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  try {
    await act(async () => root.render(<TeamMemberActivityDock cards={cards} ownMemberId={own} onOpenCard={open}
      observedAt="2026-11-29T10:30:20.000Z" localActivity={{ [cards[0]!.id]: { actorId: own, runId: cards[0]!.memberRun!.runId,
        output: 'Local log', state: 'running' } }} />));
    const toggle = host.querySelector<HTMLButtonElement>('.board-session-toggle')!;
    expect(toggle.querySelector('.team-member-active-count')?.textContent).toBe('1 Agent aktiv');
    await openDock(host);
    const mine = host.querySelectorAll<HTMLButtonElement>('.board-session-scope button')[1]!;
    await act(async () => mine.click());
    await act(async () => host.querySelector<HTMLButtonElement>('.team-member-activity-open-log')!.click());
    const log = host.querySelector('[role="log"]')!;
    expect(log.textContent).toContain('Local log');
    const size = host.querySelector<HTMLButtonElement>('[aria-label="Laufansicht vergrößern"]')!;
    size.focus();
    await act(async () => size.click());
    expect(host.querySelector('[data-large=true] [role="log"]')).toBe(log);
    expect(mine.getAttribute('aria-pressed')).toBe('true');
    const escape = () => act(async () => { size.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await escape();
    expect(host.querySelector('[data-large]')).toBeNull();
    expect(host.querySelector('[role="log"]')).toBe(log);
    await escape();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
    expect(host.textContent).not.toContain('Local log');
    expect(open).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('keeps eight events compact and preserves the manual choice across changing run and event counts', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  const events = Array.from({ length: 10 }, (_, index) => ({
    sequence: index + 1, projectId: uuid('000000000008'), cardId: cards[0]!.id,
    cardTitle: 'Own task', runId: cards[0]!.memberRun!.runId, actorId: own, actorName: 'Ada',
    kind: index === 6 ? 'succeeded' as const : 'running' as const,
    occurredAt: `2026-11-29T10:31:0${index}.000Z`,
    ...(index === 6 && { reviewMove: { movedAt: '2026-11-29T10:31:07.500Z', committedRevision: 7, afterGroupCheck: true } }),
  }));
  const render = (count: number, runs: number) => act(async () => {
    root.render(<TeamMemberActivityDock cards={cards.slice(0, runs)} events={events.slice(0, count)}
      observedAt="2026-11-29T10:31:09.000Z" ownMemberId={own} onOpenCard={open} />);
  });
  try {
    await render(0, 0);
    await render(8, 2);
    const toggle = host.querySelector<HTMLButtonElement>('.board-session-toggle')!;
    expect(toggle.textContent).toContain('In „Review“ verschoben · Ada · Own task');
    expect(toggle.textContent).toContain('2 Läufe · 8 Ereignisse');
    expect(host.querySelector('.team-member-activity-content')).toBeNull();
    await openDock(host);
    const more = host.querySelector<HTMLDetailsElement>('.team-member-event-feed details')!;
    expect(more.open).toBe(false);
    expect(more.querySelectorAll('.team-member-event')).toHaveLength(6);
    expect(host.querySelectorAll('.team-member-event-feed > .team-member-event')).toHaveLength(2);
    expect(host.querySelector('.team-member-event')?.textContent).toContain('Automatisch nach „Review“ verschoben');
    expect(host.querySelector('.team-member-event')?.textContent).toContain('nach Gruppenprüfung · Kartenversion 7');
    expect(host.querySelector('.team-member-event')?.querySelectorAll('time')).toHaveLength(1);
    await act(async () => { more.querySelector('summary')!.click(); });
    await render(9, 1);
    expect(more.open).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await act(async () => { more.querySelector<HTMLButtonElement>('.team-member-event')!.click(); });
    expect(open).toHaveBeenCalledWith(cards[0]!.id);
    await act(async () => { toggle.click(); });
    await render(10, 2);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toContain('2 Läufe · 10 Ereignisse');
    expect(host.querySelector('.team-member-activity-content')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('filters two same-named members by authenticated actor ID and opens the right card', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} observedAt="2026-11-29T10:30:30.000Z" ownMemberId={own} onOpenCard={open} />); });
    await openDock(host);
    expect(host.textContent).toContain('Own task');
    expect(host.textContent).toContain('Team task');
    expect(host.textContent).toContain('Laufend gemeldet');
    expect(host.textContent).not.toContain('70%');
    expect(host.querySelectorAll('.team-member-activity-marker')).toHaveLength(2);
    expect(host.querySelector('.board-session-running')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Laufquelle"] button:nth-child(2)')!.click(); });
    expect(host.textContent).toContain('Own task');
    expect(host.textContent).not.toContain('Team task');
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Laufquelle"] button:nth-child(3)')!.click(); });
    expect(host.textContent).not.toContain('Own task');
    expect(host.textContent).toContain('Team task');
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-member-activity-row')!.click(); });
    expect(open).toHaveBeenCalledWith(cards[1]!.id);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('applies the member source filter to coordinator events as well as run rows', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const events = [
    { sequence: 1, projectId: uuid('000000000008'), cardId: cards[0]!.id,
      cardTitle: 'Own task', runId: cards[0]!.memberRun!.runId, actorId: own,
      actorName: 'Same name', kind: 'running' as const, occurredAt: '2026-11-29T10:30:00.000Z' },
    { sequence: 2, projectId: uuid('000000000008'), cardId: cards[1]!.id,
      cardTitle: 'Team task', runId: cards[1]!.memberRun!.runId, actorId: colleague,
      actorName: 'Same name', kind: 'failed' as const, occurredAt: '2026-11-29T10:31:00.000Z' },
  ];
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} events={events}
      observedAt="2026-11-29T10:31:00.000Z" ownMemberId={own} onOpenCard={() => undefined} />); });
    await openDock(host);
    expect(host.querySelectorAll('.team-member-event')).toHaveLength(2);
    expect(host.querySelector('.board-session-toggle strong')?.textContent).toBe('2 Läufe · 2 Ereignisse');
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Laufquelle"] button:nth-child(2)')!.click(); });
    expect(host.querySelectorAll('.team-member-event')).toHaveLength(1);
    expect(host.querySelector('.team-member-event')?.textContent).toContain('Own task');
    expect(host.querySelector('.board-session-toggle strong')?.textContent).toBe('Meine: 1 Lauf · 1 Ereignis');
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Laufquelle"] button:nth-child(3)')!.click(); });
    expect(host.querySelectorAll('.team-member-event')).toHaveLength(1);
    expect(host.querySelector('.team-member-event')?.textContent).toContain('Team task');
    expect(host.querySelector('.board-session-toggle strong')?.textContent).toBe('Team: 1 Lauf · 1 Ereignis');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not call a run that somebody stopped a failure', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const run = { runId: uuid('000000000077'), cardId: cards[0]!.id, actorId: colleague, actorName: 'Nino' };
  const event = { ...run, projectId: uuid('000000000008'), cardTitle: 'Own task' };
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={[{ ...cards[0]!, memberRun: null }]} recentMemberRuns={[{ ...run, state: 'failed', updatedAt: '2026-11-29T10:31:00.000Z', exitCode: 1 }]}
      events={[{ ...event, sequence: 1, actorName: 'Mara', kind: 'stop_requested', occurredAt: '2026-11-29T10:30:00.000Z' },
        { ...event, sequence: 2, kind: 'failed', occurredAt: '2026-11-29T10:31:00.000Z' }]}
      observedAt="2026-11-29T10:31:00.000Z" ownMemberId={own} onOpenCard={() => undefined} />); });
    await openDock(host);
    expect(host.querySelector('.team-member-activity-report')?.textContent).toContain('Gestoppt');
    expect(host.querySelector('.team-member-event')?.textContent).toContain('Gestoppt · Nino');
    expect(host.textContent).not.toMatch(/Fehl/);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('shows the event date so identical clock times on different days remain distinguishable', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const event = { sequence: 1, projectId: uuid('000000000008'), cardId: cards[0]!.id,
    cardTitle: 'Own task', runId: cards[0]!.memberRun!.runId, actorId: own,
    actorName: 'Owner', kind: 'running' as const, occurredAt: '2026-11-29T10:30:00.000Z' };
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} events={[event, {
      ...event, sequence: 2, occurredAt: '2026-11-30T10:30:00.000Z', kind: 'failed' as const,
    }]} observedAt="2026-11-30T10:31:00.000Z" ownMemberId={own} onOpenCard={() => undefined} />); });
    await openDock(host);
    const times = [...host.querySelectorAll<HTMLTimeElement>('.team-member-event time')];
    expect(times).toHaveLength(2);
    expect(times.map((item) => item.dateTime)).toEqual([
      '2026-11-30T10:30:00.000Z', '2026-11-29T10:30:00.000Z',
    ]);
    expect(times[0]?.textContent).not.toBe(times[1]?.textContent);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not enable ownership filters without a reliable local member ID', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} observedAt="2026-11-29T10:30:30.000Z" ownMemberId={null} onOpenCard={() => undefined} />); });
    await openDock(host);
    expect(host.textContent).toContain('Own task');
    expect(host.textContent).toContain('Team task');
    expect([...host.querySelectorAll<HTMLButtonElement>('[aria-label="Laufquelle"] button')].slice(1)
      .every((button) => button.disabled)).toBe(true);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('marks a stale running report uncertain without changing a reserved report', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} observedAt="2026-11-29T10:31:00.000Z"
      ownMemberId={own} onOpenCard={() => undefined} />); });
    await openDock(host);
    const rows = host.querySelectorAll('.team-member-activity-row');
    expect(rows[0]?.textContent).toContain('Zustand ungewiss · keine aktuelle Meldung');
    expect(rows[0]?.getAttribute('aria-label')).toContain('Zustand ungewiss');
    expect(rows[0]?.querySelector('[data-freshness]')?.getAttribute('data-freshness')).toBe('stale');
    expect(rows[1]?.textContent).toContain('Start reserviert');
    expect(rows[1]?.querySelector('[data-freshness]')?.getAttribute('data-freshness')).toBe('fresh');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('marks every cached report as a last known state when the coordinator is offline', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} observedAt="2026-11-29T10:30:00.000Z"
      ownMemberId={own} offline onOpenCard={() => undefined} />); });
    await openDock(host);
    expect(host.textContent).toContain('Letzter Stand:');
    expect([...host.querySelectorAll('[data-freshness]')].every((item) => item.getAttribute('data-freshness') === 'stale')).toBe(true);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('shows only the executing member a bounded local output excerpt without inventing team logs', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const localActivity = {
    [cards[0]!.id]: { actorId: own, runId: cards[0]!.memberRun!.runId,
      state: 'Local agent started.', output: '\u001b[32mread source.ts\u001b[0m\nedit source.ts\n',
      raw: '{"type":"item.started","item":{"type":"command_execution"}}\n' },
    [cards[1]!.id]: { actorId: own, runId: cards[1]!.memberRun!.runId,
      state: 'Private teammate output', output: 'must stay on teammate device' },
  };
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} observedAt="2026-11-29T10:30:30.000Z"
      ownMemberId={own} localActivity={localActivity} onOpenCard={() => undefined} />); });
    expect(host.textContent).not.toContain('edit source.ts');
    expect(host.textContent).not.toContain('item.started');
    await openDock(host);
    expect(host.textContent).toContain('edit source.ts');
    expect(host.textContent).not.toContain('Private teammate output');
    expect(host.textContent).not.toContain('must stay on teammate device');
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-member-activity-open-log')!.click(); });
    expect(host.querySelector('[aria-label="Lokale Agentenausgabe"]')?.textContent).toContain('read source.ts\nedit source.ts');
    expect(host.querySelector('[aria-label="Lokale Agentenausgabe"]')?.textContent).not.toContain('\u001b');
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Ausgabeansicht"] button')]
      .find((button) => button.textContent === 'Rohereignisse')!.click(); });
    expect(host.querySelector('[aria-label="Lokale Agentenausgabe"]')?.textContent).toContain('item.started');
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} observedAt="2026-11-29T10:30:30.000Z"
      ownMemberId={colleague} localActivity={localActivity} onOpenCard={() => undefined} />); });
    expect(host.querySelector('[aria-label="Lokale Agentenausgabe"]')).toBeNull();
    await act(async () => { root.render(<TeamMemberActivityDock cards={cards} observedAt="2026-11-29T10:30:30.000Z"
      ownMemberId={own} localActivity={localActivity} onOpenCard={() => undefined} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Laufquelle"] button:nth-child(3)')!.click(); });
    expect(host.querySelector('[aria-label="Lokale Agentenausgabe"]')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps private output out of the collapsed local-only state and prefers readable text once available', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const card = { ...cards[0]!, memberRun: null };
  const render = (output: string) => act(async () => {
    root.render(<TeamMemberActivityDock cards={[card]} observedAt="2026-11-29T10:31:00.000Z" ownMemberId={own}
      localActivity={{ [card.id]: { actorId: own, runId: cards[0]!.memberRun!.runId, state: 'Private state',
        output, raw: 'private raw data' } }} onOpenCard={() => undefined} />);
  });
  try {
    await render('');
    expect(host.textContent).toContain('Lokaler Lauf · Own task');
    expect(host.textContent).not.toMatch(/private/i);
    await openDock(host);
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-member-activity-open-log')!.click(); });
    expect(host.querySelector('[role="log"]')?.textContent).toContain('private raw data');
    await render('private readable text');
    expect(host.querySelector('[role="log"]')?.textContent).toContain('private readable text');
    await act(async () => { host.querySelector<HTMLButtonElement>('.board-session-toggle')!.click(); });
    expect(host.textContent).not.toMatch(/private/i);
    await openDock(host);
    expect(host.querySelector('[role="log"]')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps a finished local transcript reachable after the coordinator removes its active run', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const completed = [{ ...cards[0]!, memberRun: null }, cards[1]!];
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={completed} observedAt="2026-11-29T10:31:00.000Z"
      ownMemberId={own} localActivity={{ [completed[0]!.id]: { actorId: own, runId: cards[0]!.memberRun!.runId,
        state: 'Local agent finished.', output: 'edit src/result.txt\n' } }}
      onOpenCard={() => undefined} />); });
    await openDock(host);
    expect(host.textContent).toContain('Own task');
    expect(host.textContent).toContain('Nur lokale Ausgabe');
    expect(host.textContent).not.toContain('Laufend gemeldet');
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-member-activity-open-log')!.click(); });
    expect(host.querySelector('[aria-label="Lokale Agentenausgabe"]')?.textContent).toContain('edit src/result.txt');
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Laufquelle"] button:nth-child(3)')!.click(); });
    expect(host.textContent).not.toContain('Own task');
    expect(host.textContent).toContain('Team task');
    await act(async () => { root.render(<TeamMemberActivityDock cards={completed} observedAt="2026-11-29T10:31:00.000Z"
      ownMemberId={colleague} localActivity={{ [completed[0]!.id]: { actorId: own, runId: cards[0]!.memberRun!.runId,
        state: 'Local agent finished.', output: 'private work' } }} onOpenCard={() => undefined} />); });
    expect(host.textContent).not.toContain('Own task');
    expect(host.textContent).not.toContain('private work');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not show a previous local run under a new coordinator reservation on the same card', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={[{ ...cards[0]!, memberRun: {
      ...cards[0]!.memberRun!, runId: uuid('000000000009') } }]} observedAt="2026-11-29T10:31:00.000Z"
      ownMemberId={own} localActivity={{ [cards[0]!.id]: { actorId: own, runId: cards[0]!.memberRun!.runId,
        state: 'Old result', output: 'old private transcript' } }} onOpenCard={() => undefined} />); });
    await openDock(host);
    expect(host.textContent).toContain('Own task');
    expect(host.textContent).not.toContain('Old result');
    expect(host.querySelector('.team-member-activity-open-log')).toBeNull();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps a colleague completion visible after the active run is removed from the board', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={[{ ...cards[1]!, memberRun: null }]}
      recentMemberRuns={[{ runId: cards[1]!.memberRun!.runId, cardId: cards[1]!.id,
        actorId: colleague, actorName: 'Same name', state: 'failed',
        updatedAt: '2026-11-29T10:32:00.000Z', exitCode: 1 }]}
      observedAt="2026-11-29T10:32:01.000Z" ownMemberId={own}
      localActivity={{ [cards[1]!.id]: { actorId: colleague,
        runId: cards[1]!.memberRun!.runId, state: 'Private', output: 'secret output' } }}
      onOpenCard={open} />); });
    await openDock(host);
    expect(host.textContent).toContain('Team task');
    expect(host.textContent).toContain('Fehlgeschlagen gemeldet');
    expect(host.textContent).not.toContain('secret output');
    expect(host.querySelector('.team-member-activity-open-log')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('.team-member-activity-row')!.click(); });
    expect(open).toHaveBeenCalledWith(cards[1]!.id);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('shows the confirmed finish together with the executing member’s local transcript', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamMemberActivityDock cards={[{ ...cards[0]!, memberRun: null }]}
      recentMemberRuns={[{ runId: cards[0]!.memberRun!.runId, cardId: cards[0]!.id,
        actorId: own, actorName: 'Same name', state: 'succeeded',
        updatedAt: '2026-11-29T10:32:00.000Z', exitCode: 0 }]}
      observedAt="2026-11-29T10:32:01.000Z" ownMemberId={own}
      localActivity={{ [cards[0]!.id]: { actorId: own,
        runId: cards[0]!.memberRun!.runId, state: 'Local agent finished.', output: 'local result' } }}
      onOpenCard={() => undefined} />); });
    await openDock(host);
    expect(host.textContent).toContain('Erfolgreich gemeldet');
    expect(host.textContent).toContain('local result');
    expect(host.textContent).not.toContain('Nur lokale Ausgabe');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

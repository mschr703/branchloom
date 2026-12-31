// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamCardStart } from '../../src/renderer/components/TeamCardStart';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { REPLAY_FOLDER, type MemberStartRequest, type StartPackagePreview } from '../../src/shared/start-package';

const request: MemberStartRequest = { workspaceId: 'w', projectId: 'p', cardId: 'departure', expectedMemberId: 'm', expectedRevision: 4, agentId: 'a', replayRunId: 'older' };
const ready: StartPackagePreview = { text: 'Task: Departure', parts: [{ id: 'title', characters: 15 }], characters: 15,
  surplus: 0, attachments: 0, left: [], missingCode: [], memberTask: 'current-task', replay: { status: 'ready', files: [
    { path: 'src/clock.ts', before: 'team()', after: 'team(); leave()', combined: true },
    { path: 'src/view.ts', before: null, after: '<b>station</b>', combined: false },
  ] } };
const ask = vi.fn<(input: MemberStartRequest) => Promise<StartPackagePreview | null>>(), launch = vi.fn(), cancel = vi.fn(), questions = vi.fn();
let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  ask.mockReset().mockResolvedValue(ready); launch.mockReset(); cancel.mockReset(); questions.mockReset();
  vi.stubGlobal('studio', { previewTeamMemberStart: ask, cardQuestions: questions });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
async function show(input: MemberStartRequest | null = request, revision = 'one', agreement = false) {
  const { workspaceId, expectedMemberId, expectedRevision } = request;
  await act(async () => root.render(<UiLanguageContext value="de"><TeamCardStart request={input} language="de" revision={revision}
    replay={{ runId: 'older', cancel }} disabled={false} agreement={agreement} fallback="Fallback"
    code={{ here: true, owner: 'Sina', fixed: false, onOpen: vi.fn() }}
    asked={{ card: { id: request.cardId, title: 'Abfahrt', projectId: request.projectId, team: { workspaceId, expectedMemberId, expectedRevision } },
      active: true, locked: false, start: launch }}>
    {start => <button data-start disabled={start.blocked} onClick={start.press}>{start.decisionLabel}</button>}
  </TeamCardStart></UiLanguageContext>));
  await settle();
}
const start = () => host.querySelector<HTMLButtonElement>('[data-start]')!;
const check = () => host.querySelector<HTMLInputElement>('.team-replay-start > label input');
const click = (item: HTMLElement) => act(async () => item.click());
const compare = () => click([...host.querySelectorAll('button')].find(item => item.textContent === 'Erneut vergleichen')!);

it('shows exact before and after text and never treats the contribution as HTML or a reply to a question', async () => {
  await show();
  expect([...host.querySelectorAll('.team-replay-file pre')].map(item => item.textContent)).toEqual(['team()', 'team(); leave()', '<b>station</b>']);
  expect(host.querySelector('.team-replay-file b')).toBeNull();
  expect(host.textContent).toContain('Neue Datei');
  expect(start().textContent).toBe('Ohne Agent auf aktuellen Stand bringen');
  expect(host.textContent).not.toContain('Der Agent bekommt');
  expect(ask).toHaveBeenLastCalledWith({ ...request, replayOnly: true });
  expect(host.textContent).toContain('Mit Teamänderungen zusammengeführt');
  expect(questions).not.toHaveBeenCalled();
  expect(launch).not.toHaveBeenCalled();
  await click(check()!); await click(start()); await click(start());
  expect(launch).toHaveBeenCalledExactlyOnceWith(undefined, undefined, 'current-task', 'older', true);
});

it('switches modes only with a fresh preview and never carries over approval or hidden knowledge', async () => {
  const mode = () => host.querySelector<HTMLInputElement>('.team-replay-start > div > label input')!;
  await show();
  await click(check()!); await click(mode());
  expect(start().disabled).toBe(true);
  await settle();
  expect(check()!.checked).toBe(false);
  expect(ask).toHaveBeenLastCalledWith(request);
  expect(host.textContent).toContain('Der Agent bekommt');
  await click(check()!); await click(mode()); await settle();
  expect(ask).toHaveBeenLastCalledWith({ ...request, replayOnly: true });
  expect(check()!.checked).toBe(false);
  expect(host.textContent).not.toContain('Der Agent bekommt');
  expect(launch).not.toHaveBeenCalled();
});

it('does not recover an old local preview by switching back before the agent preview arrives', async () => {
  const mode = () => host.querySelector<HTMLInputElement>('.team-replay-start > div > label input')!;
  await show();
  await click(check()!); await click(mode()); await click(mode());
  expect(check()).toBeNull();
  expect(start().disabled).toBe(true);
  await settle();
  expect(ask).toHaveBeenCalledTimes(2);
  expect(check()!.checked).toBe(false);
  expect(launch).not.toHaveBeenCalled();
});

it('requires a new confirmation after refresh, a different model or a newer preview', async () => {
  await show(); await click(check()!);
  expect(start().disabled).toBe(false);
  ask.mockResolvedValue({ ...ready, memberTask: 'newer' });
  await compare();
  expect(start().disabled).toBe(true);
  await settle();
  expect(check()!.checked).toBe(false);
  await click(check()!);
  await show({ ...request, model: 'next' });
  expect(start().disabled).toBe(true);
  await click(check()!); await show({ ...request, model: 'next' }, 'two');
  expect(check()!.checked).toBe(false);
  await click(check()!); await click(start());
  expect(launch).toHaveBeenCalledExactlyOnceWith(undefined, undefined, 'newer', 'older', true);
});

it('shows conflicts and unchanged files without enabling a fallback, even if a normal task stamp exists', async () => {
  ask.mockResolvedValue({ ...ready, replay: { status: 'conflict', paths: ['src/clock.ts', 'readme.txt'] } });
  await show();
  expect(host.textContent).toContain('nicht automatisch zusammenführen');
  expect(host.textContent).toContain('Kartengespräch und kläre die Änderungen mit dem Owner');
  expect(host.textContent).toContain('src/clock.ts');
  expect(host.textContent).toContain('readme.txt');
  expect(start().disabled).toBe(true);
  expect(check()).toBeNull();
  ask.mockResolvedValue({ ...ready, replay: { status: 'unchanged' } });
  await compare(); await settle();
  expect(host.textContent).toContain('bereits vollständig enthalten');
  await click(start());
  expect(launch).not.toHaveBeenCalled();
});

it('says which files cannot be compared, why, and what to do instead', async () => {
  ask.mockResolvedValue({ ...ready, memberTask: undefined, memberCodeBlocked: true, replay: { status: 'unsupported', paths: ['assets/train.png'] } });
  await show();
  const reason = () => host.querySelector('[role=alert]')!.textContent;
  expect(reason()).toContain('bis zu 24 Textdateien, je höchstens 256 KB und zusammen 512 KB');
  expect([...host.querySelectorAll('.team-replay-start li')].map(item => item.textContent)).toEqual(['assets/train.png']);
  expect(host.textContent).toContain('Brich den Vergleich ab und starte die Karte auf dem aktuellen Teamstand neu.');
  // Nothing is wrong with these, so nobody has to look there.
  expect(host.textContent).not.toMatch(/Startrechte|vollständige Arbeitskopie/);
  expect([start().disabled, check()]).toEqual([true, null]);
  // Too much in all: no single file is to blame.
  ask.mockResolvedValue({ ...ready, memberTask: undefined, memberCodeBlocked: true, replay: { status: 'unsupported', paths: [] } });
  await compare(); await settle();
  expect(reason()).toContain('512 KB');
  expect(host.querySelector('.team-replay-start ul')).toBeNull();
  await click(start());
  expect(launch).not.toHaveBeenCalled();
});

it('never accepts a missing, incomplete, unconfirmed or older preview, even where an ordinary start could continue', async () => {
  for (const result of [null, { ...ready, replay: undefined }, { ...ready, memberTask: undefined }, { ...ready, surplus: 5 },
    { ...ready, memberApartTask: 'apart', missingCode: [{ cardId: 'p', title: 'Clock', reason: 'apart' as const, accepted: false }] }]) {
    ask.mockResolvedValue(result); await show({ ...request, expectedMemberTask: 'stale-stamp' }, String(ask.mock.calls.length));
    expect(start().disabled).toBe(true);
    expect(check()).toBeNull();
    expect(host.textContent).not.toContain('Trotzdem starten');
    await click(start());
  }
  expect(launch).not.toHaveBeenCalled();
});

it('rejects a different identity, source run, agreement, studio, read-only or follow-up before asking for a comparison', async () => {
  for (const item of [null, { ...request, expectedMemberId: 'other' }, { ...request, replayRunId: 'different' },
    { ...request, expectedStudioKey: 'studio' }, { ...request, readOnly: true as const }, { ...request, allowSupplements: true as const }]) {
    await show(item);
    expect(start().disabled).toBe(true);
  }
  await show(request, 'one', true);
  expect(start().disabled).toBe(true);
  expect(ask).not.toHaveBeenCalled();
  expect(launch).not.toHaveBeenCalled();
});

it('gives a specific way to the team folder and never forwards arbitrary error details', async () => {
  ask.mockRejectedValueOnce(new Error(REPLAY_FOLDER)).mockRejectedValueOnce(new Error('C:/private/secret'));
  await show();
  expect(host.textContent).toContain('Team → Mitglieder');
  await compare(); await settle();
  expect(host.textContent).not.toContain('C:/private');
  expect(start().disabled).toBe(true);
  await click([...host.querySelectorAll('button')].find(item => item.textContent === 'Vergleich abbrechen')!);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(launch).not.toHaveBeenCalled();
});

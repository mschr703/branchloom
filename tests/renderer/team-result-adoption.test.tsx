// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { CORRECTION_UNKNOWN, type TeamResultLook, type TeamResultTest } from '../../src/shared/team-result-adoption';
import { reviewBaseMessages } from '../../src/shared/team-review-base';
import { CardColleagueResult, type ColleagueResult } from '../../src/renderer/components/CardColleagueResult';
import type { Card, ProjectSnapshot } from '../../src/shared/types';
import { TeamResultAdoption } from '../../src/renderer/components/TeamResultAdoption';
import { TeamWaitingResults } from '../../src/renderer/components/TeamWaitingResults';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { resultReport } from '../../src/renderer/components/team-result-language';

const id = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const target = { workspaceId: id(1), projectId: id(2), cardId: id(3), expectedMemberId: id(5), transferId: id(9) }, scope = { workspaceId: id(1), projectId: id(2), expectedMemberId: id(5) };
const commit = (letter: string) => letter.repeat(40);
const look = (change: Partial<TeamResultLook> = {}): TeamResultLook => ({ scope: 'base', ignoreWhitespace: false, from: commit('a'), head: { commit: commit('b'), subject: 'work', at: '2026-12-24T10:00:00Z' }, fingerprint: 'f',
  files: [{ path: 'src/page.ts', lines: [{ kind: 'added', text: 'export const page = true;', oldLine: null, newLine: 1 }], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }],
  token: 'one', adopted: false, branch: 'main', joined: false, conflicts: [], blocker: null, test: { script: 'test', changed: null, state: 'open', output: '' }, ...change });
const tested = (state: TeamResultTest['state'], output = ''): TeamResultTest => ({ script: 'test', changed: null, state, output });
const failure = (text: string) => new Error(`Error invoking remote method 'x': Error: ${text}`);

let host: HTMLElement, root: Root, studio: Record<string, ReturnType<typeof vi.fn>>;
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  studio = { openTeamResult: vi.fn(async () => look()), expandTeamResult: vi.fn(), picturesOfTeamResult: vi.fn(async () => []), teamResults: vi.fn(async () => []), testTeamResult: vi.fn(async () => tested('passed')), stopTeamResultTest: vi.fn(async () => undefined), setTeamResultTestScript: vi.fn(async () => undefined),
    adoptTeamResult: vi.fn(async () => ({ branch: 'main', commit: commit('c'), told: true })), declineTeamResult: vi.fn(async () => undefined), chooseTeamAgentFolder: vi.fn(async () => ({})),
    teamAgentSetup: vi.fn(async () => ({ kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true })),
    shareTeamProjectState: vi.fn(async () => ({ kind: 'commit', canManage: true, commit: commit('c'), revision: 2, checkoutPath: '/project', localCommit: commit('c'), ready: true })) };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const decided = vi.fn();
const show = (props: Partial<Parameters<typeof TeamResultAdoption>[0]> = {}) => act(async () => root.render(<UiLanguageContext value="de">
  <TeamResultAdoption target={target} name="Nino" declined={false} active offline={false} onDecided={decided} {...props} /></UiLanguageContext>));
const handedOver = (change: Record<string, unknown>) => { studio.teamResults = vi.fn(async () => [{ manifest: { transferId: id(8) }, daysLeft: 3 }, { manifest: { transferId: target.transferId }, decision: 'declined', ...change }]); };
const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent === text);
/** A question may only be answered once somebody could read it. */
const press = async (text: string) => { await vi.waitFor(() => expect(button(text)?.disabled).toBe(false)); await act(async () => button(text)!.click()); };
const said = () => host.querySelector('.adoption-bar > p')?.textContent;

describe('choosing a reviewed correction', () => {
  const correction = { baseCommit: commit('a'), headCommit: commit('b'), expectedRevision: 2 };
  const shared = { kind: 'commit', canManage: true, commit: commit('b'), corrected: true, revision: 3,
    checkoutPath: '/private/older', localCommit: commit('a'), ready: false, correctionReady: true };
  const done = { commit: commit('b'), told: true, revision: 3, branch: '' };
  const tick = (ms = 400) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    studio.openTeamResult = vi.fn(async () => look({ correction, branch: null, test: null, openFiles: true }));
    studio.adoptTeamResult = vi.fn(async () => done);
    studio.teamAgentSetup = vi.fn(async () => shared);
    studio.gitUpload = vi.fn();
    studio.useLocalReviewBase = vi.fn(async () => ({ ...shared, localCommit: commit('b'), checkoutPath: '/new', ready: true }));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('marks the comparison in the decisions list and opens the transfer by its original ID', async () => {
    const onOpen = vi.fn();
    const card = { id: target.cardId, title: 'Tracks', columnId: id(2), priority: 'none' as const, revision: 1,
      memberRun: null, plannedDueDate: null, completedAt: null, runningSince: null, assigneeMemberId: null,
      lastResult: { transferId: target.transferId, runId: id(4), memberId: id(10), decision: null, outdated: true as const, receivedAt: '2026-12-24T10:00:00Z' } };
    await act(async () => root.render(<UiLanguageContext value="de">
      <TeamWaitingResults board={{ cards: [card] }} members={null} memberId={target.expectedMemberId} onOpen={onOpen} />
    </UiLanguageContext>));
    expect(host.querySelector('.team-waiting-results')?.textContent).toContain('Abgleich nötig');
    await press('Ansehen');
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(target.cardId, target.transferId);
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('lets the owner reopen an own correction by receipt only on a supporting project', async () => {
    const onOpen = vi.fn();
    const card = { id: target.cardId, title: 'Platform', columnId: id(2), priority: 'none' as const, revision: 1,
      memberRun: null, plannedDueDate: null, completedAt: null, runningSince: null, assigneeMemberId: null,
      lastResult: { transferId: target.transferId, runId: id(4), memberId: target.expectedMemberId, decision: null, receivedAt: '2026-12-24T10:00:00Z' } };
    const list = (includeOwn?: boolean) => act(async () => root.render(<UiLanguageContext value="de">
      <TeamWaitingResults board={{ cards: [card] }} members={null} memberId={target.expectedMemberId} includeOwn={includeOwn} onOpen={onOpen} />
    </UiLanguageContext>));
    await list();
    expect(host.querySelector('.team-waiting-results')).toBeNull();
    await list(true);
    expect(host.textContent).toContain('Eigene Änderungen');
    await press('Änderungen prüfen und freigeben');
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(target.cardId, target.transferId);
    expect(studio.openTeamResult).not.toHaveBeenCalled();
    await show({ name: null });
    await press('Änderungen prüfen und freigeben');
    expect(button('Für das Team übernehmen')?.disabled).toBe(true);
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('never falls back to local adoption when an owner receipt lacks a correction', async () => {
    studio.openTeamResult!.mockResolvedValue(look({ test: null }));
    await show({ name: null });
    expect(said()).toContain('Der Teamstand hat sich geändert.');
    expect(button('Änderungen prüfen und freigeben')).toBeUndefined();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
  });

  it('explains parallel work and the later comparison in all five languages', async () => {
    studio.openTeamResult!.mockResolvedValue(look({ correction: { ...correction, impact }, test: null }));
    for (const [language, heading, old] of [['de', 'Weitere Ergebnisse', 'älterem Stand'], ['en', 'Other results', 'earlier version'],
      ['fr', 'Autres résultats', 'version antérieure'], ['zh-CN', '其他成果', '旧版本'], ['ru', 'Другие результаты', 'предыдущей версии']] as const) {
      const render = (outdated: boolean) => act(async () => root.render(<UiLanguageContext value={language}>
        <TeamResultAdoption target={target} name="Nino" declined={false} active offline={false} outdated={outdated} />
      </UiLanguageContext>));
      await render(false);
      expect(said()).toContain(heading);
      expect(said()).toContain('Branchloom');
      expect(said()).toContain('Station');
      await render(true);
      expect(said()).toContain(old);
      expect(said()).not.toContain('Station');
      expect(said()).not.toMatch(/\{\d\}/);
    }
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    expect(studio.declineTeamResult).not.toHaveBeenCalled();
  });

  const impact = { token: 'c'.repeat(64), count: 7, titles: ['Station', 'Tunnel', 'Tracks', 'Train', 'Signs'] };

  const continuation = { token: 'e'.repeat(64), count: 1, titles: ['Station'], paths: ['src/page.ts'] };
  const confirmation = () => host.querySelector<HTMLInputElement>('.team-result-continuation input[type="radio"]');

  it.each([true, false])('requires a separate decision for an earlier contribution (continues %s)', async canContinue => {
    const expected = { ...correction, continuation };
    studio.openTeamResult!.mockResolvedValue(look({ correction: expected, canContinue, test: null }));
    await show();
    const notice = () => host.querySelector('.team-result-continuation');
    expect(notice()?.textContent).toContain('Station');
    expect(notice()?.querySelector('code')?.textContent).toBe('src/page.ts');
    expect(confirmation()).toBeNull();
    await press('Korrektur prüfen');
    const accept = button('Für das Team übernehmen')!, confirm = confirmation()!;
    expect(confirm.closest('label')?.textContent).toContain(canContinue ? 'Folgekarten von „Station“' : 'unter „Wartet auf“');
    expect(confirm.checked).toBe(false);
    expect(notice()?.querySelectorAll('input[type="radio"]')).toHaveLength(canContinue ? 2 : 1);
    expect(notice()?.querySelector('input:checked')).toBeNull();
    expect(confirm.disabled).toBe(true);
    await tick();
    expect(document.activeElement).toBe(confirm);
    expect(accept.disabled).toBe(true);
    const repeat = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true });
    await act(async () => {
      if (confirm.dispatchEvent(repeat)) confirm.click();
      confirm.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    });
    expect(repeat.defaultPrevented).toBe(true);
    expect(accept.disabled).toBe(true);
    await act(async () => confirm.click());
    expect(confirm.checked).toBe(true);
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    await press('Für das Team übernehmen');
    expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', correction: expected,
      continuationDecision: canContinue ? 'continue' : 'replace', confirm: true, untested: true });
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
  });

  it('can also replace the whole earlier contribution without changing the file path', async () => {
    const expected = { ...correction, continuation };
    studio.openTeamResult!.mockResolvedValue(look({ correction: expected, canContinue: true, test: null }));
    await show();
    await press('Korrektur prüfen');
    await tick();
    const keep = confirmation()!, replace = host.querySelector<HTMLInputElement>('.team-result-continuation input[value="replace"]')!;
    expect(replace.closest('label')?.textContent).toContain('Frühere Fassung ersetzen');
    await act(async () => keep.click());
    await act(async () => replace.click());
    expect(keep.checked).toBe(false);
    expect(replace.checked).toBe(true);
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    await press('Für das Team übernehmen');
    expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', correction: expected,
      continuationDecision: 'replace', confirm: true, untested: true });
  });

  it('resets the earlier contribution decision after cancelling, going offline or reading a different review', async () => {
    let details = look({ correction: { ...correction, continuation }, canContinue: true, test: null });
    studio.openTeamResult!.mockImplementation(async () => details);
    const select = async () => {
      await press('Korrektur prüfen');
      await tick();
      expect(confirmation()?.checked).toBe(false);
      await act(async () => confirmation()!.click());
      expect(button('Für das Team übernehmen')?.disabled).toBe(false);
    };
    await show();
    await select();
    await press('Abbrechen');
    await select();
    await show({ offline: true });
    await show();
    for (const change of [{ token: 'two' }, { canContinue: false },
      { correction: { ...correction, continuation: { ...continuation, token: 'f'.repeat(64) } } }]) {
      await select();
      details = { ...details, ...change };
      await show({ target: { ...target } });
      expect(confirmation()).toBeNull();
      expect(button('Für das Team übernehmen')).toBeUndefined();
    }
    await select();
    await show({ target: { ...target, transferId: id(50) } });
    expect(confirmation()).toBeNull();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    expect(studio.declineTeamResult).not.toHaveBeenCalled();
  });

  it('shows all affected paths even if the diff is shorter, and names the wait field in all five languages', async () => {
    const paths = ['src/page.ts', 'docs/page.md', 'src/view.ts', 'src/summary.ts'];
    const previous = { ...impact, paths };
    studio.openTeamResult!.mockResolvedValue(look({ correction: { ...correction, continuation: previous }, canContinue: false, test: null }));
    for (const [language, review, waits] of [['de', 'Korrektur prüfen', 'Wartet auf'], ['en', 'Review correction', 'Waits for'],
      ['fr', 'Vérifier la correction', 'Attend'], ['zh-CN', '检查修正', '等待'], ['ru', 'Проверить исправление', 'Ждёт']] as const) {
      await act(async () => root.render(<UiLanguageContext value={language}>
        <TeamResultAdoption key={language} target={target} name="Nino" declined={false} active offline={false} />
      </UiLanguageContext>));
      await press(review);
      const note = host.querySelector('.team-result-continuation')!;
      expect(note.textContent).toContain('+2');
      expect(note.textContent).not.toContain(previous.token);
      expect(note.textContent).not.toMatch(/\{\d\}/);
      expect([...note.querySelectorAll('code')].map(entry => entry.textContent)).toEqual(paths);
      expect(note.querySelector('details code')?.textContent).toBe(paths[3]);
      expect(confirmation()?.closest('label')?.textContent).toContain(waits);
    }
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it.each([
    { canContinue: undefined, data: continuation },
    { canContinue: true, data: { ...continuation, paths: [] } },
    { canContinue: true, data: { ...continuation, paths: ['src/a', 'src/a'] } },
    { canContinue: false, data: { ...continuation, token: 'unexpected' } },
  ])('does not publish an incomplete decision about previous contributions (%#)', async ({ canContinue, data }) => {
    studio.openTeamResult!.mockResolvedValue(look({ correction: { ...correction, continuation: data }, canContinue, test: null }));
    await show();
    expect(said()).toContain('Der Teamstand hat sich geändert.');
    expect(button('Korrektur prüfen')).toBeUndefined();
    expect(confirmation()).toBeNull();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('prepares an already approved correction without a new continuation decision', async () => {
    studio.openTeamResult!.mockResolvedValue(look({ correction, adopted: true, test: null, token: 'new' }));
    studio.teamAgentSetup!.mockResolvedValueOnce({ ...shared, correctionReady: undefined }).mockResolvedValue(shared);
    await show();
    expect(confirmation()).toBeNull();
    await press('Kopie erneut vorbereiten');
    expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'new',
      correction, prepareOnly: true, confirm: true });
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it('shows the changed file set before approval and binds the review to exactly that delivery', async () => {
    const amended = { ...correction, amendment: { added: 1, removed: 2, token: 'd'.repeat(64) } };
    studio.openTeamResult!.mockResolvedValue(look({ correction: amended, test: null }));
    await show();
    expect(said()).toContain('Nach dem Agentenlauf geändert');
    expect(said()).toContain('1 hinzugefügt');
    expect(said()).toContain('2 weggelassen');
    await press('Korrektur prüfen');
    expect(said()).toContain('Nach dem Agentenlauf geändert');
    expect(button('Für das Team übernehmen')?.disabled).toBe(true);
    await tick();
    await press('Für das Team übernehmen');
    expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, correction: amended, token: 'one', confirm: true, untested: true });
  });

  it('shows parallel work twice and sends the exact version that was confirmed', async () => {
    const expected = { ...correction, impact };
    studio.openTeamResult!.mockResolvedValue(look({ correction: expected, test: null }));
    await show();
    const warning = () => {
      expect(said()).toContain('Weitere Ergebnisse auf diesem Stand (7)');
      expect(said()).toContain('nicht automatisch zusammen');
      expect(said()).toContain('Ein neuer Agentenlauf kann nötig sein.');
      expect([...host.querySelectorAll('.adoption-bar bdi')].map(element => element.textContent)).toEqual(impact.titles);
      expect(said()).toContain('+2');
      expect(host.textContent).not.toContain(impact.token);
    };
    warning();
    await press('Korrektur prüfen');
    warning();
    expect(said()).toContain('keinen Test');
    expect(button('Für das Team übernehmen')?.disabled).toBe(true);
    await tick();
    await press('Für das Team übernehmen');
    expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, correction: expected, token: 'one', confirm: true, untested: true });
    expect(said()).not.toContain('Weitere Ergebnisse');
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it.each([
    { ...impact, token: 'not-a-token' }, { ...impact, titles: ['One'] }, { ...impact, count: 0 },
    { ...impact, running: 0 }, { ...impact, running: 1.5 }, { ...impact, running: impact.count + 1 },
    { ...impact, count: 1, titles: ['a'.repeat(121)] }, { ...impact, titles: [...impact.titles, 'Extra'] },
  ])('refuses to approve a correction with incomplete impact data (%#)', async broken => {
    studio.openTeamResult!.mockResolvedValue(look({ correction: { ...correction, impact: broken }, test: null }));
    await show();
    expect(said()).toContain('Der Teamstand hat sich geändert.');
    expect(button('Korrektur prüfen')).toBeUndefined();
    expect(button('Für das Team übernehmen')).toBeUndefined();
    expect(button('Nicht übernehmen')).toBeUndefined();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    expect(studio.declineTeamResult).not.toHaveBeenCalled();
  });

  it('keeps the comparison, passed test and choice through a temporary start, then checks the exact correction on a new click', async () => {
    const expected = { ...correction, continuation, impact: { ...impact, running: 2 } };
    const onDecided = vi.fn();
    studio.openTeamResult!.mockResolvedValue(look({ correction: expected, canContinue: true }));
    studio.adoptTeamResult!.mockRejectedValueOnce(failure(reviewBaseMessages.active));
    await show({ onDecided });
    expect(said()).toContain('Weitere Arbeiten auf diesem Stand (7) · davon noch aktiv (2)');
    expect(said()).toContain('Frühere Pakete werden nicht automatisch übernommen.');
    await press('Diese Korrektur testen');
    await tick();
    const replace = () => host.querySelector<HTMLInputElement>('.team-result-continuation input[value="replace"]')!;
    await act(async () => replace().click());
    await press('Für das Team übernehmen');
    expect(said()).toContain('Ein Agent startet oder der Projektstand wechselt gerade.');
    expect(said()).toContain('„npm run test“ ist bestanden.');
    expect(said()).toContain('davon noch aktiv (2)');
    expect(host.textContent).toContain('src/page.ts');
    expect(replace().checked).toBe(true);
    expect(button('Teamstand neu laden')).toBeUndefined();
    await tick(399);
    expect(button('Für das Team übernehmen')?.disabled).toBe(true);
    await tick(1);
    expect(studio.adoptTeamResult).toHaveBeenCalledOnce();
    expect(onDecided).not.toHaveBeenCalled();
    await press('Für das Team übernehmen');
    const input = { ...target, correction: expected, token: 'one', confirm: true, continuationDecision: 'replace' };
    expect(studio.adoptTeamResult!.mock.calls).toEqual([[input], [input]]);
    expect(studio.openTeamResult).toHaveBeenCalledOnce();
    expect(studio.testTeamResult).toHaveBeenCalledOnce();
    expect(onDecided).toHaveBeenCalledOnce();
  });

  it.each([
    [reviewBaseMessages.changed, 'Der Teamstand hat sich geändert.'],
    [reviewBaseMessages.denied, 'Dir fehlt die Freigabe'],
    [CORRECTION_UNKNOWN, 'Die Freigabe ist noch nicht bestätigt.'],
  ])('stops offering a held correction when validation returns %s', async (reason, message) => {
    const onDecided = vi.fn();
    studio.adoptTeamResult!.mockRejectedValueOnce(failure(reviewBaseMessages.active)).mockRejectedValueOnce(failure(reason));
    await show({ onDecided });
    await press('Korrektur prüfen');
    await tick();
    await press('Für das Team übernehmen');
    expect(said()).toContain('Warte kurz');
    expect(host.textContent).toContain('src/page.ts');
    await tick();
    await press('Für das Team übernehmen');
    expect(said()).toContain(message);
    expect(host.textContent).not.toMatch(/Warte kurz|src\/page.ts/);
    expect(button('Für das Team übernehmen')).toBeUndefined();
    expect(studio.adoptTeamResult).toHaveBeenCalledTimes(2);
    expect(onDecided).not.toHaveBeenCalled();
  });

  it('discards the first confirmation if the parallel work changes while the result is open', async () => {
    const replacement = { token: 'd'.repeat(64), count: 1, titles: ['New station'] };
    studio.openTeamResult!.mockResolvedValueOnce(look({ correction: { ...correction, impact }, test: null }))
      .mockResolvedValue(look({ correction: { ...correction, impact: replacement }, test: null }));
    studio.adoptTeamResult!.mockRejectedValueOnce(failure(reviewBaseMessages.changed));
    const onDecided = vi.fn();
    await show({ onDecided });
    await press('Korrektur prüfen');
    await tick();
    await press('Für das Team übernehmen');
    expect(said()).toContain('Der Teamstand hat sich geändert.');
    expect(onDecided).not.toHaveBeenCalled();
    await press('Erneut prüfen');
    expect(said()).toContain('New station');
    expect(said()).not.toContain('Tracks');
    expect(button('Für das Team übernehmen')).toBeUndefined();
    await press('Korrektur prüfen');
    await tick();
    await press('Für das Team übernehmen');
    expect(studio.adoptTeamResult).toHaveBeenLastCalledWith({ ...target, correction: { ...correction, impact: replacement }, token: 'one', confirm: true, untested: true });
    expect(onDecided).toHaveBeenCalledOnce();
  });

  it('drops a correction confirmation when offline or inactive, even with an unchanged preview', async () => {
    studio.openTeamResult!.mockResolvedValue(look({ correction: { ...correction, impact }, test: null }));
    await show();
    for (const change of [{ offline: true }, { active: false }]) {
      await press('Korrektur prüfen');
      await tick();
      await show(change);
      expect(button('Für das Team übernehmen')).toBeUndefined();
      expect(button('Nicht übernehmen')).toBeUndefined();
      await show();
      expect(button('Für das Team übernehmen')).toBeUndefined();
    }
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('can only decline a deferred transfer after reading and confirming it, without loading or adopting it', async () => {
    const onDecided = vi.fn();
    await show({ outdated: true, onDecided });
    expect(said()).toContain('Ergebnis von Nino auf älterem Stand');
    expect(said()).toContain('Diese Fassung lässt sich hier nicht übernehmen.');
    expect(said()).toContain('Klärt im Kartengespräch');
    expect(button('Korrektur prüfen')).toBeUndefined();
    await press('Nicht übernehmen');
    expect(said()).toContain('Älteres Ergebnis von Nino ablehnen?');
    await press('Abbrechen');
    expect(studio.declineTeamResult).not.toHaveBeenCalled();
    await press('Nicht übernehmen');
    const confirm = button('Ablehnung bestätigen')!;
    await tick(399);
    expect(confirm.disabled).toBe(true);
    await tick(1);
    expect(document.activeElement).toBe(confirm);
    const repeated = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true });
    await act(async () => {
      if (confirm.dispatchEvent(repeated)) confirm.click();
      confirm.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    });
    expect(repeated.defaultPrevented).toBe(true);
    expect(studio.declineTeamResult).not.toHaveBeenCalled();
    await act(async () => { confirm.click(); confirm.click(); });
    expect(studio.declineTeamResult).toHaveBeenCalledExactlyOnceWith(target);
    expect(onDecided).toHaveBeenCalledOnce();
    expect(said()).toContain('Ergebnis von Nino nicht übernommen');
    expect(studio.openTeamResult).not.toHaveBeenCalled();
    expect(studio.testTeamResult).not.toHaveBeenCalled();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it('removes a pending approval when the board reports an older version and binds a decline to the active transfer', async () => {
    await show();
    await press('Korrektur prüfen');
    await tick();
    await show({ outdated: true });
    expect(button('Für das Team übernehmen')).toBeUndefined();
    for (const change of [{ active: false }, { offline: true }, { target: { ...target, transferId: id(10) } },
      { target: { ...target, expectedMemberId: id(6) } }]) {
      await press('Nicht übernehmen');
      await tick();
      await show({ outdated: true, ...change });
      expect(button('Ablehnung bestätigen')).toBeUndefined();
      await show({ outdated: true });
      expect(button('Ablehnung bestätigen')).toBeUndefined();
    }
    for (const change of [{ expectedMemberId: '' }, { transferId: '' }, { cardId: 'other' }]) {
      await show({ outdated: true, target: { ...target, ...change } });
      expect(button('Nicht übernehmen')).toBeUndefined();
    }
    expect(studio.openTeamResult).toHaveBeenCalledOnce();
    expect(studio.declineTeamResult).not.toHaveBeenCalled();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it.each([
    ['Team account changed before the request was sent.', 'Dein Teamzugang', true],
    ['Unknown answer /private/path', 'Die Ablehnung ist nicht bestätigt.', false],
  ] as const)('does not claim to have declined a deferred transfer after %s', async (reason, note, team) => {
    const onDecided = vi.fn(), onOpenTeam = vi.fn();
    studio.declineTeamResult!.mockRejectedValueOnce(failure(reason));
    await show({ outdated: true, onDecided, onOpenTeam });
    await press('Nicht übernehmen');
    await tick();
    await press('Ablehnung bestätigen');
    expect(said()).toContain(note);
    expect(host.textContent).not.toContain('/private/path');
    expect(button('Ablehnung bestätigen')).toBeUndefined();
    if (team) { await press('Team öffnen'); expect(onOpenTeam).toHaveBeenCalledOnce(); }
    expect(onDecided).not.toHaveBeenCalled();
    expect(studio.declineTeamResult).toHaveBeenCalledOnce();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('shows only a preview on a different local HEAD with the route to a separate team copy', async () => {
    const onOpenTeam = vi.fn();
    studio.openTeamResult!.mockResolvedValue(look({ correction, test: null, blocker: {
      reason: 'Choose a separate copy of the current team version.', files: [],
    } }));
    await show({ onOpenTeam });
    expect(said()).toContain('Dein Ordner hat einen anderen Stand');
    expect(said()).toContain('„Getrennte Kopie wählen …“, dann „Arbeitskopie verwenden“');
    expect(host.textContent).toContain('Korrektur auf Teamstand 2');
    expect(host.textContent).not.toContain('Das ändert sich in deinem Projekt');
    expect(button('Korrektur prüfen')).toBeUndefined();
    expect(button('Für das Team übernehmen')).toBeUndefined();
    await press('Team öffnen');
    expect(onOpenTeam).toHaveBeenCalledOnce();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
    expect(studio.testTeamResult).not.toHaveBeenCalled();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('explains how to choose the missing team version before retrying a correction', async () => {
    const onOpenTeam = vi.fn();
    studio.openTeamResult!.mockRejectedValue(failure('The selected folder does not contain the required team version.'));
    await show({ onOpenTeam });
    expect(said()).toContain('Ordner mit dem bestätigten Teamstand');
    await press('Team öffnen');
    expect(onOpenTeam).toHaveBeenCalledOnce();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it('keeps publication, private project files and the choice of a new copy separate', async () => {
    await show();
    expect(said()).toContain('Deine offenen Änderungen bleiben');
    await press('Korrektur prüfen');
    expect(said()).toContain('Korrektur als Teamstand 3 freigeben?');
    expect(said()).toContain('keinen Test');
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    await tick();
    await press('Für das Team übernehmen');
    expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, correction, confirm: true, untested: true, token: 'one' });
    expect(said()).toContain('Teamstand 3 ist freigegeben.');
    expect(said()).toContain('„older“ bleibt');
    expect(studio.teamAgentSetup).toHaveBeenCalledExactlyOnceWith(scope);
    expect(studio.gitUpload).not.toHaveBeenCalled();
    expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
    await press('In einer neuen Kopie weiterarbeiten');
    expect(button('Kopie prüfen und wechseln')?.disabled).toBe(true);
    await press('Abbrechen');
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
    await press('In einer neuen Kopie weiterarbeiten');
    await tick();
    await press('Kopie prüfen und wechseln');
    expect(studio.useLocalReviewBase).toHaveBeenCalledExactlyOnceWith({ workspaceId: id(1), projectId: id(2),
      memberId: id(5), commit: commit('b'), expectedRevision: 3, confirmed: true,
      expectedCheckout: { path: '/private/older', head: commit('a') } });
    expect(said()).toContain('Diese Kopie ist auf deinem Gerät aktiv.');
    expect(host.querySelector('.adoption-bar small')?.getAttribute('title')).toBe('/new');
    expect(host.querySelector('.adoption-bar bdi')?.textContent).toBe('new');
    expect(said()).not.toContain('older');
    expect(host.textContent).not.toMatch(/GitHub|Hochladen|Rückgängig|Zurücknehmen/);
  });

  it('identifies the active correction folder after restart, without reopening the old one', async () => {
    studio.openTeamResult!.mockResolvedValue(look({ correction, adopted: true, test: null }));
    studio.teamAgentSetup!.mockResolvedValue({ ...shared, checkoutPath: 'C:\\private\\active', ready: true, localCommit: commit('b') });
    await show();
    expect(said()).toContain('Diese Kopie ist auf deinem Gerät aktiv.');
    expect(host.querySelector('.adoption-bar bdi')?.textContent).toBe('active');
    expect(host.querySelector('.adoption-bar small')?.getAttribute('title')).toBe('C:\\private\\active');
    expect(said()).not.toContain('private');
    expect(button('In einer neuen Kopie weiterarbeiten')).toBeUndefined();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('names the owner in the reader’s language if there is no display name', () => {
    for (const [language, role] of [['de', 'Owner'], ['en', 'Owner'], ['fr', 'Propriétaire'], ['zh-CN', '所有者'], ['ru', 'Владелец']] as const) {
      expect(resultReport(language, null, 'Nino', { mine: false })).toContain(role);
      expect(resultReport(language, null, 'Nino', { mine: false, name: ' ' })).toContain(role);
      expect(resultReport(language, null, 'Nino', { mine: false, name: 'Jo' })).toContain('Jo');
    }
  });

  it('checks the exact result again after a lost reply instead of submitting another decision', async () => {
    studio.adoptTeamResult = vi.fn().mockRejectedValueOnce(failure(CORRECTION_UNKNOWN));
    await show();
    await press('Korrektur prüfen');
    await tick();
    await press('Für das Team übernehmen');
    expect(said()).toContain('Lade den Teamstand neu');
    expect(document.activeElement).toBe(button('Teamstand neu laden'));
    expect(host.textContent).not.toContain(CORRECTION_UNKNOWN);
    expect(button('Für das Team übernehmen')).toBeUndefined();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
    studio.openTeamResult!.mockRejectedValueOnce(failure('Disconnected /private/local'));
    await press('Teamstand neu laden');
    expect(said()).toContain('Die Freigabe ist noch nicht bestätigt.');
    expect(host.textContent).not.toContain('/private/local');
    expect(button('Korrektur prüfen')).toBeUndefined();
    expect(studio.adoptTeamResult).toHaveBeenCalledOnce();
    studio.openTeamResult = vi.fn(async () => look({ correction, adopted: true, token: 'two', test: null }));
    await press('Teamstand neu laden');
    expect(studio.openTeamResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(target));
    expect(said()).toContain('Teamstand 3 ist freigegeben.');
    expect(document.activeElement).toBe(button('In einer neuen Kopie weiterarbeiten'));
    expect(studio.adoptTeamResult).toHaveBeenCalledTimes(1);
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it.each([
    ['This team workspace is not saved on this device.', 'Dein Teamzugang', true],
    ['Team action is not permitted for this project.', 'Dir fehlt die Freigabe', true],
    [reviewBaseMessages.denied, 'Dir fehlt die Freigabe', true],
    [reviewBaseMessages.changed, 'Der Teamstand hat sich geändert', false],
    ['The result or the project changed since it was shown.', 'Der Teamstand hat sich geändert', false],
    ['The team server no longer has this result.', 'Dieses Ergebnis liegt nicht mehr auf dem Teamserver', false],
    ['Disconnected /private/local', 'Prüfe die Korrektur erneut', false],
  ] as const)('does not present a refused correction as a pending delivery (%s)', async (reason, explanation, team) => {
    const onOpenTeam = vi.fn();
    studio.adoptTeamResult!.mockRejectedValueOnce(failure(reason));
    await show({ onOpenTeam });
    await press('Korrektur prüfen');
    await tick();
    await press('Für das Team übernehmen');
    expect(said()).toContain(explanation);
    expect(host.textContent).not.toMatch(/Teamstand neu laden|nicht bestätigt|\/private|src\/page.ts/);
    expect(button('Für das Team übernehmen')).toBeUndefined();
    expect(studio.openTeamResult).toHaveBeenCalledOnce();
    expect(studio.adoptTeamResult).toHaveBeenCalledOnce();
    expect(studio.teamAgentSetup).not.toHaveBeenCalled();
    expect(onOpenTeam).not.toHaveBeenCalled();
    if (team) {
      expect(document.activeElement).toBe(button('Team öffnen'));
      await press('Team öffnen');
      expect(onOpenTeam).toHaveBeenCalledOnce();
    } else expect(button('Team öffnen')).toBeUndefined();
  });

  it('only accepts a matching correction receipt and asks again after a fresh, undecided read', async () => {
    const readConfirmation = async () => {
      await press('Korrektur prüfen');
      await tick(399);
      expect(button('Für das Team übernehmen')?.disabled).toBe(true);
      await tick(1);
      expect(button('Für das Team übernehmen')?.disabled).toBe(false);
    };
    const onDecided = vi.fn();
    studio.adoptTeamResult!.mockRejectedValueOnce(failure(CORRECTION_UNKNOWN));
    await show({ onDecided });
    await readConfirmation();
    await press('Für das Team übernehmen');
    for (const [field, change] of [
      ['receipt head', { correction: { ...correction, headCommit: commit('c') } }],
      ['receipt base', { correction: { ...correction, baseCommit: commit('f') } }],
      ['receipt revision', { correction: { ...correction, expectedRevision: 3 } }],
      ['displayed base', { correction, from: commit('f') }],
      ['displayed head', { correction, head: { ...look().head, commit: commit('f') } }],
      ['absent receipt', {}],
    ] as const) {
      studio.openTeamResult!.mockResolvedValueOnce(look({ ...change, adopted: true, test: null }));
      await press(button('Teamstand neu laden') ? 'Teamstand neu laden' : 'Erneut prüfen');
      expect(said(), field).toContain('Der Teamstand hat sich geändert.');
      expect(button('Für das Team übernehmen')).toBeUndefined();
      expect(studio.adoptTeamResult).toHaveBeenCalledOnce();
      expect(studio.teamAgentSetup).not.toHaveBeenCalled();
      expect(onDecided).not.toHaveBeenCalled();
    }
    studio.openTeamResult!.mockResolvedValueOnce(look({ correction, test: null, token: 'fresh' }));
    await press('Erneut prüfen');
    expect(button('Für das Team übernehmen')).toBeUndefined();
    await readConfirmation();
    const confirm = button('Für das Team übernehmen')!;
    expect(document.activeElement).toBe(confirm);
    const repeat = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true });
    await act(async () => { confirm.dispatchEvent(repeat); });
    expect(repeat.defaultPrevented).toBe(true);
    await act(async () => { confirm.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); });
    expect(studio.adoptTeamResult).toHaveBeenCalledOnce();
    await press('Für das Team übernehmen');
    expect(studio.adoptTeamResult).toHaveBeenLastCalledWith({ ...target, correction, confirm: true, token: 'fresh', untested: true });
    expect(onDecided).toHaveBeenCalledOnce();
  });

  it('offers the team for a missing session before inspection, in all five languages', async () => {
    const onOpenTeam = vi.fn();
    studio.openTeamResult!.mockRejectedValue(failure('This team workspace is not saved on this device.'));
    for (const [language, detail, openTeam] of [['de', 'Dein Teamzugang', 'Team öffnen'], ['en', 'Your team connection', 'Open team'],
      ['fr', 'Votre accès', 'Ouvrir l’équipe'], ['zh-CN', '团队访问凭据', '打开团队'], ['ru', 'Нет доступа', 'Открыть команду']] as const) {
      await act(async () => root.render(<UiLanguageContext value={language}>
        <TeamResultAdoption target={target} name="Nino" declined={false} active offline={false} onOpenTeam={onOpenTeam} />
      </UiLanguageContext>));
      expect(said()).toContain(detail);
      expect(button(openTeam)).toBeDefined();
    }
    expect(onOpenTeam).not.toHaveBeenCalled();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('routes a missing session during the separate copy check back to the team without switching', async () => {
    const onOpenTeam = vi.fn();
    studio.openTeamResult!.mockResolvedValue(look({ correction, adopted: true, test: null }));
    studio.teamAgentSetup!.mockRejectedValueOnce(failure('Team account changed before the request was sent.'));
    await show({ onOpenTeam });
    expect(said()).toContain('Dein Teamzugang');
    expect(said()).not.toContain('Teamstand 3 ist freigegeben.');
    await press('Team öffnen');
    expect(onOpenTeam).toHaveBeenCalledOnce();
    await press('Teamstand neu laden');
    await press('In einer neuen Kopie weiterarbeiten');
    await tick(399);
    expect(button('Kopie prüfen und wechseln')?.disabled).toBe(true);
    await tick(1);
    expect(document.activeElement).toBe(button('Kopie prüfen und wechseln'));
    studio.useLocalReviewBase!.mockRejectedValueOnce(failure(reviewBaseMessages.denied));
    await press('Kopie prüfen und wechseln');
    expect(said()).toContain('Dir fehlt die Freigabe');
    expect(document.activeElement).toBe(button('Team öffnen'));
    expect(button('Kopie prüfen und wechseln')).toBeUndefined();
    expect(studio.useLocalReviewBase).toHaveBeenCalledOnce();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('leaves focus on Cancel during both confirmation delays', async () => {
    await show();
    await press('Korrektur prüfen');
    const cancel = button('Abbrechen')!;
    cancel.focus();
    await tick();
    expect(document.activeElement).toBe(cancel);
    button('Für das Team übernehmen')!.focus();
    await press('Für das Team übernehmen');
    await press('In einer neuen Kopie weiterarbeiten');
    const stay = button('Abbrechen')!;
    stay.focus();
    await tick();
    expect(document.activeElement).toBe(stay);
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it('does not pull focus out of another field when a pending copy check is refused', async () => {
    studio.openTeamResult!.mockResolvedValue(look({ correction, adopted: true, test: null }));
    let deny!: (error: Error) => void;
    studio.useLocalReviewBase = vi.fn(() => new Promise((_, reject) => { deny = reject; }));
    await show({ onOpenTeam: vi.fn() });
    await press('In einer neuen Kopie weiterarbeiten');
    await tick();
    await press('Kopie prüfen und wechseln');
    const editor = document.createElement('input');
    document.body.append(editor);
    onTestFinished(() => { editor.remove(); });
    editor.focus();
    await act(async () => { deny(failure(reviewBaseMessages.denied)); });
    expect(button('Team öffnen')).toBeDefined();
    expect(document.activeElement).toBe(editor);
  });

  it('tests the received version before publication and refuses to trust a mismatched reply', async () => {
    studio.openTeamResult = vi.fn(async () => look({ correction, branch: null }));
    studio.adoptTeamResult = vi.fn(async () => ({ ...done, revision: 4 }));
    await show();
    await press('Diese Korrektur testen');
    expect(studio.testTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one' });
    await tick();
    await press('Für das Team übernehmen');
    expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, correction, confirm: true, token: 'one' });
    expect(button('Teamstand neu laden')).toBeDefined();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
    expect(studio.teamAgentSetup).not.toHaveBeenCalled();
  });

  it('rebuilds the accepted copy after parallel work was confirmed without repeating the approval', async () => {
    studio.openTeamResult!.mockResolvedValueOnce(look({ correction: { ...correction, impact }, test: null }))
      .mockResolvedValue(look({ correction, adopted: true, test: null, token: 'new' }));
    studio.teamAgentSetup!.mockResolvedValueOnce({ ...shared, correctionReady: undefined }).mockResolvedValue(shared);
    await show();
    await press('Korrektur prüfen');
    await tick();
    await press('Für das Team übernehmen');
    await press('Kopie erneut vorbereiten');
    expect(studio.adoptTeamResult).toHaveBeenCalledTimes(2);
    expect(studio.adoptTeamResult).toHaveBeenLastCalledWith({ ...target, token: 'new', correction, prepareOnly: true, confirm: true });
    expect(button('In einer neuen Kopie weiterarbeiten')).toBeDefined();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it('can recreate the private copy after restart but does not publish or select it again', async () => {
    studio.openTeamResult = vi.fn(async () => look({ correction, adopted: true, test: null, token: 'new' }));
    studio.teamAgentSetup = vi.fn().mockResolvedValueOnce({ ...shared, correctionReady: undefined }).mockResolvedValue(shared);
    await show();
    await press('Kopie erneut vorbereiten');
    expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'new', correction, prepareOnly: true, confirm: true });
    expect(button('In einer neuen Kopie weiterarbeiten')).toBeDefined();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it('does not choose a different revision after a restart', async () => {
    studio.openTeamResult = vi.fn(async () => look({ correction, adopted: true, test: null }));
    studio.teamAgentSetup = vi.fn(async () => ({ ...shared, revision: 4 }));
    const onOpenTeam = vi.fn();
    await show({ onOpenTeam });
    expect(said()).toContain('Der Teamstand hat sich geändert.');
    expect(button('Team öffnen')?.classList.contains('primary-button')).toBe(true);
    await press('Team öffnen');
    expect(onOpenTeam).toHaveBeenCalledOnce();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    expect(button('In einer neuen Kopie weiterarbeiten')).toBeUndefined();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it('discards the open switch confirmation when the team publishes another version', async () => {
    studio.openTeamResult = vi.fn(async () => look({ correction, adopted: true, test: null }));
    await show();
    await press('In einer neuen Kopie weiterarbeiten');
    studio.teamAgentSetup!.mockResolvedValue({ ...shared, revision: 4 });
    await act(async () => { window.dispatchEvent(new Event('branchloom:team-base-changed')); });
    expect(said()).toContain('Der Teamstand hat sich geändert.');
    expect(button('Kopie prüfen und wechseln')).toBeUndefined();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('offers a fresh read without preparing or publishing after a connection problem', async () => {
    studio.openTeamResult = vi.fn(async () => look({ correction, adopted: true, test: null }));
    studio.teamAgentSetup!.mockRejectedValueOnce(failure('Disconnected'));
    await show();
    expect(button('Kopie erneut vorbereiten')).toBeUndefined();
    await press('Teamstand neu laden');
    expect(button('In einer neuen Kopie weiterarbeiten')).toBeDefined();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
  });

  it('requires an explicit test click after a different command was selected for a correction', async () => {
    studio.openTeamResult = vi.fn(async () => look({ correction, branch: null }));
    studio.testTeamResult!.mockResolvedValueOnce(tested('failed', 'test failed'));
    await show(); await press('Diese Korrektur testen');
    const input = host.querySelector<HTMLInputElement>('.adoption-script input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'check');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    studio.openTeamResult!.mockResolvedValue(look({ correction, branch: null, test: { ...tested('open'), script: 'check' } }));
    await press('Test auswählen');
    expect(studio.testTeamResult).toHaveBeenCalledTimes(1);
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
    await press('Diese Korrektur testen');
    expect(studio.testTeamResult).toHaveBeenCalledTimes(2);
  });

  it.each(['missing', 'different'] as const)('distinguishes a %s local folder from a new team revision', async state => {
    studio.openTeamResult = vi.fn(async () => look({ correction, adopted: true, test: null }));
    studio.teamAgentSetup!.mockResolvedValueOnce({ ...shared, checkoutPath: state === 'missing' ? null : '/elsewhere',
      localCommit: state === 'missing' ? null : commit('d'), correctionReady: undefined });
    const onOpenTeam = vi.fn();
    await show({ onOpenTeam });
    expect(said()).toContain(state === 'missing' ? 'Hier fehlt der Projektordner.' : 'Dein Ordner hat einen anderen Stand.');
    expect(said()).not.toContain('Teamstand hat sich geändert');
    expect(button('Kopie erneut vorbereiten')).toBeUndefined();
    await press('Team öffnen');
    expect(onOpenTeam).toHaveBeenCalledOnce();
    await press('Teamstand neu laden');
    expect(button('In einer neuen Kopie weiterarbeiten')).toBeDefined();
    expect(studio.useLocalReviewBase).not.toHaveBeenCalled();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });

  it('does not reoffer a declined correction while waiting for the server', async () => {
    let finish!: (value: unknown) => void;
    studio.teamResults = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    await show({ declined: true });
    expect(button('Doch übernehmen')).toBeUndefined();
    await act(async () => { finish([{ manifest: { transferId: target.transferId }, decision: 'declined', correction: true }]); });
    expect(button('Doch übernehmen')).toBeUndefined();
    expect(studio.openTeamResult).not.toHaveBeenCalled();
  });

  it('requires a new submission for a declined correction', async () => {
    handedOver({ correction: true });
    await show({ declined: true });
    expect(button('Doch übernehmen')).toBeUndefined();
    expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  });
});

it('fetches nothing before somebody looks, then brings the result into the project with two clicks', async () => {
  await show({ active: false });
  for (const call of Object.values(studio)) expect(call).not.toHaveBeenCalled();
  await show();
  expect(host.textContent).toContain('src/page.ts');
  expect(said()).toBe('Noch nicht im ProjektVorher läuft der Test „npm run test“. Er führt Code von Nino auf diesem Gerät aus.');
  expect(host.textContent).not.toMatch(/Worktree|Basis|Paket|Host|Checkout/);
  await press('Übernehmen');
  expect(studio.testTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one' });
  expect(studio.adoptTeamResult).not.toHaveBeenCalled();
  expect(said()).toContain('Alles geprüft? Dann kommt es jetzt ins Projekt.');
  expect(said()).toContain('„npm run test“ ist bestanden.');
  await press('Geprüft, jetzt übernehmen');
  expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true });
  expect(said()).toContain('Ins Projekt übernommen'); expect(said()).toContain('Nino sieht das jetzt an der Karte.');
  expect(decided).toHaveBeenCalled();
});

const uploadView = { repositoryId: 'r1', on: false, target: { place: 'here', address: 'github.com/mara/shop', branch: 'main' }, open: false, busy: false, problem: null, own: 0, waiting: true, lastSuccessAt: null, nextAt: null };
it('offers the local owner an upload for the adopted project, never a personal copy', async () => {
  studio.gitUpload = vi.fn(async () => uploadView);
  studio.onGitUpload = vi.fn(() => () => undefined);
  studio.setGitUpload = vi.fn(async () => ({ ...uploadView, on: true }));
  const snapshot = { team: { workspaceId: target.workspaceId } } as ProjectSnapshot;
  const card = { id: target.cardId, projectId: target.projectId } as Card;
  const result = { transferId: target.transferId, memberName: 'Nino', decision: null } as ColleagueResult;
  await act(async () => root.render(<UiLanguageContext value="de">
    <CardColleagueResult snapshot={snapshot} card={card} result={result} ownerMemberId={target.expectedMemberId}
      active onChanged={decided} onOpenCard={vi.fn()} /></UiLanguageContext>));
  expect(studio.gitUpload).not.toHaveBeenCalled();
  await press('Übernehmen'); await press('Geprüft, jetzt übernehmen');
  await vi.waitFor(() => expect(host.textContent).toContain('Nach jedem Übernehmen von selbst zu github.com/mara/shop hochladen?'));
  expect(studio.gitUpload).toHaveBeenCalledExactlyOnceWith({ projectId: target.projectId, look: true });
  expect(studio.teamAgentSetup).not.toHaveBeenCalled();
  expect(button('Für alle freigeben')).toBeUndefined();
  expect(studio.setGitUpload).not.toHaveBeenCalled();
  await press('Einschalten');
  expect(studio.setGitUpload).toHaveBeenCalledExactlyOnceWith({ projectId: target.projectId, on: true, place: uploadView.target.place });
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
});

it('offers to upload by itself once the result is in the project, for exactly this project and member', async () => {
  studio.gitUpload = vi.fn(async () => uploadView); studio.onGitUpload = vi.fn(() => () => undefined);
  await show();
  expect(studio.gitUpload).not.toHaveBeenCalled();
  await press('Übernehmen'); await press('Geprüft, jetzt übernehmen');
  await vi.waitFor(() => expect(host.textContent).toContain('Nach jedem Übernehmen von selbst zu github.com/mara/shop hochladen?'));
  expect(studio.gitUpload).toHaveBeenCalledExactlyOnceWith({ workspaceId: id(1), projectId: id(2), memberId: id(5), look: true });
  // The question before sharing does not hide what happens to the upload.
  await press('Für alle freigeben');
  expect(host.textContent).toContain('github.com/mara/shop');
});

it('no longer says that the state is missing online once it has arrived there, and still shares only with a click', async () => {
  let upload = { ...uploadView, on: true, problem: 'offline' as string | null }, tell: (repositoryId: string) => void = () => undefined;
  studio.gitUpload = vi.fn(async () => upload); studio.onGitUpload = vi.fn((callback: typeof tell) => { tell = callback; return () => undefined; });
  const setup = { kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true };
  studio.teamAgentSetup = vi.fn(async (input: { upload?: boolean }) => ({ ...setup, ...input.upload && { uploaded: upload.problem === null } }));
  await show(); await press('Übernehmen'); await press('Geprüft, jetzt übernehmen'); await press('Für alle freigeben');
  await vi.waitFor(() => expect(said()).toContain('Dieser Stand ist noch nicht hochgeladen.'));
  upload = { ...upload, problem: null, waiting: false, lastSuccessAt: '2026-12-25T10:00:00.000Z' as never };
  await act(async () => tell('r1'));
  expect(host.querySelector('.git-upload')!.textContent).toBe('Hochgeladen zu github.com/mara/shop.');
  expect(said()).not.toContain('noch nicht hochgeladen');
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
  await press('Für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledOnce();
});

const takeBack = { ...look(), way: 'back', branch: 'main', stop: null, earlier: false, test: null, untested: false, studio: false };
it('takes an adopted result out of the project again and says who knows about it', async () => {
  const onTakenBack = vi.fn();
  studio.lookAtTakeBack = vi.fn(async () => takeBack); studio.takeBack = vi.fn(async () => ({ way: 'back', branch: 'main', commit: commit('d'), column: 'Prüfen', told: true }));
  studio.openTeamResult = vi.fn(async () => look({ adopted: true }));
  await show({ onTakenBack });
  await press('Zurücknehmen');
  expect(said()).toContain('Aus dem Projekt zurücknehmen?');
  await press('Zurücknehmen');
  expect(studio.takeBack).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true });
  expect(said()).toBe('Nicht mehr im ProjektNino sieht das jetzt an der Karte. Die Karte steht wieder unter „Prüfen“. Neue Läufe starten noch vom alten Stand.');
  expect(onTakenBack).toHaveBeenCalledOnce();
  expect(host.querySelector('.review-diff')).toBeNull();
  // The others get it the way they get everything.
  await press('Für alle freigeben'); await press('Ja, für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledOnce();
  expect(said()).toContain('Nicht mehr im Projekt'); expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
  studio.openTeamResult.mockResolvedValue(look());
  await press('Doch wieder übernehmen');
  await vi.waitFor(() => expect(said()).toContain('Noch nicht im Projekt'));
  await press('Übernehmen');
  expect(studio.testTeamResult).toHaveBeenCalledOnce();
});

it('says so when the colleague cannot hear that it is out again', async () => {
  studio.lookAtTakeBack = vi.fn(async () => takeBack); studio.takeBack = vi.fn(async () => ({ way: 'back', branch: 'main', commit: commit('d'), told: false }));
  studio.openTeamResult = vi.fn(async () => look({ adopted: true }));
  await show(); await press('Zurücknehmen'); await press('Zurücknehmen');
  expect(said()).toContain('Nino sieht an der Karte weiter „übernommen“. Sag am besten kurz Bescheid.');
});

it('leaves an adopted result alone after stepping back', async () => {
  studio.lookAtTakeBack = vi.fn(async () => takeBack); studio.takeBack = vi.fn();
  studio.openTeamResult = vi.fn(async () => look({ adopted: true }));
  await show(); await press('Zurücknehmen'); await press('Abbrechen');
  await vi.waitFor(() => expect(said()).toContain('Ins Projekt übernommen'));
  expect(studio.takeBack).not.toHaveBeenCalled();
});

it('offers no upload for a result that was adopted long ago', async () => {
  studio.gitUpload = vi.fn(async () => uploadView); studio.onGitUpload = vi.fn(() => () => undefined);
  studio.openTeamResult = vi.fn(async () => look({ adopted: true }));
  await show();
  await vi.waitFor(() => expect(said()).toContain('Ins Projekt übernommen'));
  expect(host.textContent).not.toContain('hochladen');
});

it('says how long a declined result can still be adopted', async () => {
  handedOver({ daysLeft: 12 }); await show({ declined: true });
  expect(studio.teamResults).toHaveBeenCalledExactlyOnceWith(scope);
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.Du kannst es noch 12 Tage übernehmen, dann löscht der Teamserver es.');
  await act(async () => root.unmount()); root = createRoot(host);
  handedOver({ daysLeft: 1 }); await show({ declined: true });
  expect(said()).toContain('noch 1 Tag übernehmen');
});

it('offers nothing any more once the server deleted a declined result', async () => {
  handedOver({ missing: true, removed: true }); await show({ declined: true });
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.Dieses Ergebnis liegt nicht mehr auf dem Teamserver.');
  expect(button('Doch übernehmen')).toBeUndefined();
});

it('names no time while nobody knows one', async () => {
  handedOver({}); await show({ declined: true });
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.'); expect(button('Doch übernehmen')).toBeDefined();
  await act(async () => root.unmount()); root = createRoot(host);
  studio.teamResults = vi.fn(async () => { throw failure('offline'); }); await show({ declined: true });
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.'); expect(button('Doch übernehmen')).toBeUndefined();
  handedOver({ daysLeft: 1 });
  await press('Teamstand neu laden');
  expect(button('Doch übernehmen')).toBeDefined();
});

it('asks before everybody starts from the new state, because a member without it could not start an agent any more', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  await show();
  expect(said()).toContain('Neue Läufe starten noch vom alten Stand.');
  await press('Für alle freigeben');
  expect(said()).toBe('Haben alle im Team diesen Stand schon, zum Beispiel über GitHub?Wer ihn nicht im eigenen Ordner hat, kann danach keinen Agenten mehr starten.');
  expect(button('Ja, für alle freigeben')?.disabled).toBe(true);
  await press('Abbrechen');
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
  expect(said()).toContain('Neue Läufe starten noch vom alten Stand.');
  await press('Für alle freigeben'); await press('Ja, für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, commit: commit('c') });
  expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.'); expect(button('Für alle freigeben')).toBeUndefined();
});

it('shares without a question what the others can fetch, and asks to upload it first otherwise', async () => {
  const state = (uploaded: boolean) => ({ kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true, uploaded });
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  studio.teamAgentSetup!.mockResolvedValue(state(false));
  await show(); await press('Für alle freigeben');
  expect(studio.teamAgentSetup).toHaveBeenLastCalledWith({ ...scope, upload: true });
  const question = 'Dieser Stand ist noch nicht hochgeladen.Lade ihn zuerst hoch, zum Beispiel mit „Push origin“ in GitHub Desktop. Sonst kann dein Team danach keinen Agenten mehr starten.';
  expect(said()).toBe(question);
  // Saying so is not enough.
  await press('Hochgeladen, jetzt freigeben');
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled(); expect(said()).toBe(question);
  expect(host.querySelector('.inline-error')?.textContent).toBe('Branchloom sieht den hochgeladenen Stand noch nicht. Hast du ihn aus diesem Projektordner hochgeladen?');
  studio.teamAgentSetup!.mockResolvedValue(state(true));
  await press('Hochgeladen, jetzt freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, commit: commit('c') });
  expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
  await act(async () => root.unmount()); root = createRoot(host);
  await show(); await press('Für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledTimes(2); expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
});

it('never says that an uploaded state is missing while it is being shared', async () => {
  let finish!: () => void;
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  studio.teamAgentSetup!.mockResolvedValue({ kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true, uploaded: true });
  studio.shareTeamProjectState!.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await show(); await press('Für alle freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledOnce();
  expect(said()).not.toContain('noch nicht hochgeladen'); expect(button('Für alle freigeben')?.disabled).toBe(true);
  await act(async () => finish());
  expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
});

it('leaves the last word about sharing to the person', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  studio.teamAgentSetup!.mockResolvedValue({ kind: 'commit', canManage: true, commit: commit('a'), revision: 1, checkoutPath: '/project', localCommit: commit('c'), ready: true, uploaded: false });
  await show(); await press('Für alle freigeben'); await press('Abbrechen');
  expect(studio.shareTeamProjectState).not.toHaveBeenCalled();
  await press('Für alle freigeben'); await press('Trotzdem freigeben');
  expect(studio.shareTeamProjectState).toHaveBeenCalledExactlyOnceWith({ ...scope, commit: commit('c') });
});

it('keeps the question open when the new state could not be shared', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ adopted: true, test: null }));
  studio.shareTeamProjectState!.mockRejectedValueOnce(failure('Der Teamserver ist nicht erreichbar.'));
  await show(); await press('Für alle freigeben'); await press('Ja, für alle freigeben');
  expect(host.querySelector('.inline-error')?.textContent).toBe('Der Teamserver ist nicht erreichbar.');
  await press('Ja, für alle freigeben');
  expect(said()).toContain('Neue Läufe starten jetzt von diesem Stand.');
});

it('says where the card stands now', async () => {
  studio.adoptTeamResult!.mockResolvedValue({ branch: 'main', commit: commit('c'), told: true, column: 'Done' });
  await show(); await press('Übernehmen'); await press('Geprüft, jetzt übernehmen');
  expect(said()).toContain('Die Karte steht jetzt unter „Done“.');
});

it('warns without a test and still needs both clicks', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ test: null }));
  await show(); await press('Übernehmen');
  expect(host.querySelector('[data-warning]')?.textContent).toBe('Dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.');
  await press('Geprüft, jetzt übernehmen');
  expect(studio.adoptTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, token: 'one', confirm: true, untested: true });
});

it('takes the name of another script while the project seems to have no test', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ test: null }));
  await show(); await press('Übernehmen');
  expect(host.querySelector('.adoption-script input')).toBeNull();
  await press('Abbrechen');
  studio.openTeamResult!.mockResolvedValue(look({ test: null, others: true }));
  await show({ target: { ...target } }); await press('Übernehmen');
  const input = host.querySelector<HTMLInputElement>('.adoption-script input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'check'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  studio.openTeamResult!.mockResolvedValue(look({ test: { ...tested('open'), script: 'check' } }));
  await act(async () => host.querySelector<HTMLFormElement>('.adoption-script')!.requestSubmit());
  expect(studio.setTeamResultTestScript).toHaveBeenCalledExactlyOnceWith({ target, script: 'check' }); expect(studio.adoptTeamResult).not.toHaveBeenCalled();
});

it.each(['fallback', 'edited', 'new commit'] as const)('never starts a different command after the test choice changes (%s)', async change => {
  studio.testTeamResult!.mockResolvedValueOnce(tested('failed', 'test failed'));
  await show(); await press('Übernehmen');
  const input = host.querySelector<HTMLInputElement>('.adoption-script input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'check');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const result = look({ test: { ...tested('open'), script: change === 'fallback' ? 'test' : 'check',
    changed: change === 'edited' ? 'a different command' : null } });
  if (change === 'new commit') result.head = { ...result.head, commit: commit('e') };
  studio.openTeamResult!.mockResolvedValue(result);
  await act(async () => host.querySelector<HTMLFormElement>('.adoption-script')!.requestSubmit());
  expect(studio.setTeamResultTestScript).toHaveBeenCalledExactlyOnceWith({ target, script: 'check' });
  expect(studio.testTeamResult).toHaveBeenCalledTimes(1);
  expect(studio.adoptTeamResult).not.toHaveBeenCalled();
});

it('holds the result back while its test fails, and takes another script', async () => {
  studio.testTeamResult!.mockResolvedValueOnce(tested('failed', 'page is broken'));
  await show(); await press('Übernehmen');
  expect(said()).toBe('Der Test ist nicht bestanden. Übernommen wurde nichts.');
  expect(host.textContent).toContain('page is broken'); expect(button('Geprüft, jetzt übernehmen')).toBeUndefined();
  const input = host.querySelector<HTMLInputElement>('.adoption-script input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'check'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  studio.openTeamResult!.mockResolvedValue(look({ test: { ...tested('open'), script: 'check' } }));
  await act(async () => host.querySelector<HTMLFormElement>('.adoption-script')!.requestSubmit());
  expect(studio.setTeamResultTestScript).toHaveBeenCalledExactlyOnceWith({ target, script: 'check' });
  expect(studio.testTeamResult).toHaveBeenCalledTimes(2); expect(button('Geprüft, jetzt übernehmen')).toBeDefined();
});

it('shows what a changed test would start', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ test: { ...tested('open'), changed: 'node other.js' } }));
  await show();
  expect(host.textContent).toContain('Dieses Ergebnis ändert den Test selbst. Er startet dann:'); expect(host.querySelector('.adoption-more code, .adoption-more pre')?.textContent).toBe('node other.js');
});

it('names conflicts and what is in the way, and offers nothing that would fail', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ conflicts: ['src/page.ts'], joined: true, test: null }));
  await show();
  expect(said()).toContain('Dieses Ergebnis und dein Projekt ändern dieselben Stellen.');
  expect(host.querySelector('.adoption-more')?.textContent).toContain('src/page.ts'); expect(button('Übernehmen')).toBeUndefined();
  studio.openTeamResult!.mockResolvedValue(look({ branch: 'release', conflicts: ['src/page.ts'], joined: true, test: null }));
  await press('Erneut prüfen');
  expect(said()).toContain('Dieses Ergebnis und release ändern dieselben Stellen.');
  studio.openTeamResult!.mockResolvedValue(look({ blocker: { reason: 'Das Ergebnis würde eigene Änderungen im Projektordner überschreiben.', files: ['notes.txt'] } }));
  await press('Erneut prüfen');
  expect(said()).toContain('Diese Dateien sind im Projektordner schon anders. Das Ergebnis würde sie überschreiben.'); expect(host.querySelector('.adoption-more')?.textContent).toContain('notes.txt');
  expect(button('Übernehmen')).toBeUndefined();
});

it('waits for an agent in the project folder and says so in every language', async () => {
  const there = 'Im Projektordner arbeitet gerade ein Agent. Danach geht es.', busy = look({ blocker: { reason: there, files: [] } });
  studio.openTeamResult!.mockResolvedValue(busy);
  await show();
  expect(said()).toBe(there); expect(button('Übernehmen')).toBeUndefined();
  studio.openTeamResult!.mockResolvedValue(look({ test: null }));
  await press('Erneut prüfen');
  // It began while the question was open.
  studio.adoptTeamResult!.mockRejectedValueOnce(failure(there));
  await press('Übernehmen'); await press('Geprüft, jetzt übernehmen');
  expect(host.querySelector('.inline-error')?.textContent).toBe(there);
  await press('Geprüft, jetzt übernehmen');
  expect(said()).toContain('Ins Projekt übernommen'); expect(host.querySelector('.inline-error')).toBeNull();

  studio.openTeamResult!.mockResolvedValue(busy);
  for (const [language, text] of [['en', 'An agent is working in the project folder right now.'], ['fr', 'Un agent travaille en ce moment dans le dossier du projet.'], ['zh-CN', '智能体正在项目文件夹中工作'], ['ru', 'В папке проекта сейчас работает агент.']] as const) {
    act(() => root.unmount()); root = createRoot(host);
    await act(async () => root.render(<UiLanguageContext value={language}><TeamResultAdoption target={target} name="Nino" declined={false} active offline={false} onDecided={decided} /></UiLanguageContext>));
    expect(said()).toContain(text);
  }
});

it('says that open files in the project stay, and that the test did not see them', async () => {
  studio.openTeamResult!.mockResolvedValue(look({ openFiles: true, test: tested('passed') }));
  await show(); await press('Übernehmen');
  expect(said()).toContain('Der Test lief ohne deine eigenen Änderungen im Projektordner. Sie bleiben, wie sie sind.');
  studio.openTeamResult!.mockResolvedValue(look({ openFiles: true, test: null, token: 'two' }));
  act(() => root.unmount()); root = createRoot(host);
  await show(); await press('Übernehmen');
  expect(said()).toContain('Deine eigenen Änderungen im Projektordner bleiben, wie sie sind.');
  studio.openTeamResult!.mockResolvedValue(look({ openFiles: true, test: tested('failed'), token: 'three' }));
  act(() => root.unmount()); root = createRoot(host); await show();
  expect(said()).toContain('Der Test lief ohne deine eigenen Änderungen im Projektordner.'); expect(said()).not.toContain('Sie bleiben');
});

it('looks again when something changed in between', async () => {
  studio.adoptTeamResult!.mockRejectedValueOnce(failure('The result or the project changed since it was shown.'));
  await show(); await press('Übernehmen');
  studio.openTeamResult!.mockResolvedValue(look({ token: 'two', fingerprint: 'g', joined: true }));
  await press('Geprüft, jetzt übernehmen');
  expect(said()).toContain('Seit du die Änderung geöffnet hast, kam etwas dazu.');
  await press('Angesehen, weiter');
  expect(studio.testTeamResult).toHaveBeenLastCalledWith({ ...target, token: 'two' });
  expect(said()).toContain('Im Projekt kam seitdem Neues dazu.');
});

it('declines with one click and can still adopt later', async () => {
  handedOver({});
  await show(); await press('Nicht übernehmen');
  expect(studio.declineTeamResult).toHaveBeenCalledExactlyOnceWith(target);
  expect(said()).toBe('Nicht übernommen. Nino sieht das an der Karte.');
  await press('Doch übernehmen');
  expect(said()).toContain('Noch nicht im Projekt');
});

it('asks for the project folder when this device has none', async () => {
  studio.openTeamResult!.mockRejectedValueOnce(failure('Choose the project folder on this device first.'));
  await show();
  expect(said()).toBe('Wähle zuerst den Ordner, in dem dein Projekt liegt.');
  await press('Projektordner wählen');
  expect(studio.chooseTeamAgentFolder).toHaveBeenCalledExactlyOnceWith(scope); expect(host.textContent).toContain('src/page.ts');
});

it('says in simple words why a result cannot be read', async () => {
  studio.openTeamResult!.mockRejectedValue(failure('The team server no longer has this result.'));
  await show();
  expect(host.textContent).toContain('Dieses Ergebnis liegt nicht mehr auf dem Teamserver.'); expect(button('Übernehmen')).toBeUndefined();
  await show({ offline: true });
  expect(button('Erneut prüfen')).toBeDefined();
});

describe('files without lines', () => {
  const file = (path: string, status: 'added' | 'modified' | 'deleted', size: { before: number | null; after: number | null }) =>
    ({ path, status, lines: [], added: 0, removed: 0, binary: true, hidden: 0, size });
  const files = [file('bell.ogg', 'added', { before: null, after: 2_516_582 }), file('gone.png', 'deleted', { before: 900, after: null }), file('train.png', 'modified', { before: 12_288, after: 41_984 })];
  const picture = (value: number) => ({ type: 'image/png', bytes: new Uint8Array([value]) });
  const facts = (path: string) => {
    const shown = [...host.querySelectorAll('.review-diff-file')].find(item => item.getAttribute('data-path') === path)!.querySelector('.review-diff-facts')!.cloneNode(true) as HTMLElement;
    for (const hidden of shown.querySelectorAll('.sr-only')) hidden.remove();
    return shown.textContent;
  };
  let made: Blob[], gone: string[];
  beforeEach(() => {
    made = []; gone = [];
    Object.assign(URL, { createObjectURL: (blob: Blob) => { made.push(blob); return `blob:${made.length}`; }, revokeObjectURL: (url: string) => { gone.push(url); } });
  });

  it('shows name and size before the adoption, and pictures before and after', async () => {
    const shown = look({ files });
    studio.openTeamResult!.mockResolvedValue(shown);
    studio.picturesOfTeamResult!.mockResolvedValue([{ path: 'gone.png', before: picture(1), after: null }, { path: 'train.png', before: picture(2), after: picture(3) }]);
    await show();
    expect(facts('bell.ogg')).toBe('Neu2,4 MB'); expect(facts('gone.png')).toBe('Gelöscht900 B'); expect(facts('train.png')).toBe('Geändert12 KB → 41 KB');
    expect(studio.picturesOfTeamResult).toHaveBeenCalledExactlyOnceWith({ ...target, scope: 'base', ignoreWhitespace: false, fingerprint: shown.fingerprint, paths: ['gone.png', 'train.png'] });
    expect([...host.querySelectorAll('img')].map(image => [image.getAttribute('src'), image.alt])).toEqual([['blob:1', 'gone.png'], ['blob:2', 'train.png, vorher'], ['blob:3', 'train.png, nachher']]);
    expect(made.map(blob => blob.type)).toEqual(['image/png', 'image/png', 'image/png']);
    expect(host.textContent).toContain('Binärdatei. Ein Textvergleich ist nicht möglich.');
    await show({ target: { ...target } });
    expect(gone).toEqual(['blob:1', 'blob:2', 'blob:3']);
  });

  it('says so when a picture cannot be shown', async () => {
    studio.openTeamResult!.mockResolvedValue(look({ files: [files[2]!] }));
    studio.picturesOfTeamResult!.mockRejectedValue(new Error('no'));
    await show();
    expect(host.querySelector('img')).toBeNull(); expect(host.querySelector('.review-diff-empty')?.textContent).toBe('Dieses Bild lässt sich hier nicht zeigen.');
    expect(button('Übernehmen')).toBeDefined();
  });
});

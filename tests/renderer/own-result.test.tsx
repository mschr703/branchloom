// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OwnResultNotice, TeamMemberResultPreview, type HandoverRights } from '../../src/renderer/components/TeamMemberResultPreview';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const id = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const target = { workspaceId: id(1), projectId: id(2), cardId: id(3), runId: id(4) }, base = 'a'.repeat(40), head = 'b'.repeat(40), seen = 'c'.repeat(40);
const preview = { runId: target.runId, cardId: target.cardId, baseCommit: base, headCommit: head, branch: null, commitCount: 1, commits: [], commitsTruncated: false, changedPaths: ['src/page.ts'], pathsTruncated: false, blockers: [] as string[], eligibleForContentReview: true };
const diff = { scope: 'base', ignoreWhitespace: false, runId: target.runId, cardId: target.cardId, baseCommit: base, headCommit: head, open: null as string | null, from: base, head: { commit: head, subject: 'Page', at: '2026-12-24T10:00:00Z' }, fingerprint: 'one',
  files: [{ path: 'src/page.ts', lines: [{ kind: 'added', text: 'export const page = true;', oldLine: null, newLine: 1 }], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }] };
const manifest = { protocolVersion: 1, transferId: id(9), ...target, memberId: id(5), deviceId: id(6), baseCommit: base, headCommit: head, bundleBytes: 10, bundleSha256: 'd'.repeat(64), changedPaths: ['src/page.ts'], createdAt: '2026-12-24T10:00:00Z' };
const receipt = { manifest, state: 'quarantined', receivedAt: '2026-12-24T10:01:00Z' };
const mine: HandoverRights = { owner: 'Mara', mayShare: true, noPickup: false, offline: false };

let host: HTMLElement, root: Root, studio: Record<string, ReturnType<typeof vi.fn>>;
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  studio = { previewTeamMemberResult: vi.fn(async () => preview), previewOwnResultDiff: vi.fn(async () => diff), expandOwnResultDiff: vi.fn(), pendingTeamMemberResultShare: vi.fn(async () => null),
    prepareTeamMemberResultShare: vi.fn(async () => manifest), sendTeamMemberResultShare: vi.fn(async () => receipt), cancelTeamMemberResultShare: vi.fn(async () => undefined), openTeamMemberWorktree: vi.fn(async () => 'folder') };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const show = (rights = mine, active = true, key = 'one') => act(async () => root.render(<UiLanguageContext value="de"><TeamMemberResultPreview key={key} {...target} rights={rights} active={active} /></UiLanguageContext>));
const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent === text);
const press = (text: string) => act(async () => button(text)!.click());
const said = () => host.querySelector('.adoption-bar [role="status"]')?.textContent;

it('reads nothing before somebody looks, then shows the changes and sends them with one click', async () => {
  await show(mine, false);
  for (const call of Object.values(studio)) expect(call).not.toHaveBeenCalled();
  await show();
  expect(host.textContent).toContain('src/page.ts');
  expect(said()).toBe('Passt alles? Dann geht das Ergebnis jetzt an Mara.');
  expect(host.textContent).not.toMatch(/Worktree|Basis|Commit|Paket|Host/);
  await press('An Mara senden');
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, confirmedHeadCommit: head });
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(said()).toBe('Ergebnis an Mara gesendetMara kann es jetzt ansehen und übernehmen.');
  // Opened again it is still known, and there is no second package.
  await show(mine, true, 'again');
  expect(said()).toContain('Ergebnis an Mara gesendet');
  expect(button('An Mara senden')).toBeUndefined();
});

it('confirms exactly the unsaved work that was on screen', async () => {
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, headCommit: base, commitCount: 0, open: { paths: ['a.ts', 'b.ts'], more: false, seen } });
  studio.previewOwnResultDiff!.mockResolvedValue({ ...diff, headCommit: base, open: seen });
  await show();
  expect(said()).toContain('2 Dateien sind noch nicht in Git gesichert. Das macht Branchloom vor dem Senden.');
  await press('An Mara senden');
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, confirmedHeadCommit: base, confirmedOpen: seen });
});

it('asks for another look when the folder changed after it was read', async () => {
  studio.prepareTeamMemberResultShare!.mockRejectedValueOnce(new Error("Error invoking remote method 'x': Error: The local result changed after inspection. Inspect it again before sharing."));
  await show();
  await press('An Mara senden');
  expect(said()).toContain('hat sich etwas geändert');
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  await press('Neu laden');
  expect(studio.previewOwnResultDiff).toHaveBeenCalledTimes(2);
  expect(button('An Mara senden')).toBeTruthy();
});

it('sends the same package after an interruption, also after a restart, or gives it up', async () => {
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(new Error('Could not reach the coordinator.'));
  await show();
  await press('An Mara senden');
  expect(said()).toContain('Das Senden wurde unterbrochen.');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  await show(mine, true, 'restart');
  expect(said()).toContain('Das Senden wurde unterbrochen.');
  await press('Nochmal versuchen');
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledTimes(1);
  expect(studio.sendTeamMemberResultShare).toHaveBeenLastCalledWith({ ...target, transferId: manifest.transferId });
  expect(said()).toContain('Ergebnis an Mara gesendet');

  localStorage.clear();
  await show(mine, true, 'give up');
  studio.pendingTeamMemberResultShare!.mockResolvedValue(null);
  await press('Abbrechen');
  expect(studio.cancelTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(button('An Mara senden')).toBeTruthy();
});

it('offers no way to send what nobody can pick up, what is not allowed or what is not ready', async () => {
  await show({ ...mine, noPickup: true });
  expect(said()).toContain('In diesem Cloud-Projekt kann noch niemand Ergebnisse abholen.');
  expect(host.textContent).toContain('src/page.ts');
  expect(host.querySelector('.primary-button')).toBeNull();
  await show({ ...mine, mayShare: false }, true, 'right');
  expect(said()).toContain('Mara kann es dir unter „Team → Mitglieder“ erlauben.');
  await show({ ...mine, offline: true }, true, 'offline');
  expect(said()).toContain('sobald der Teamserver erreichbar ist');
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, blockers: ['Submodules are not supported for member result transfer.'], eligibleForContentReview: false });
  await show(mine, true, 'blocked');
  expect(said()).toBe('So lässt sich das Ergebnis noch nicht senden.');
  expect(host.querySelectorAll('.own-result-blockers li')).toHaveLength(1);
  studio.previewOwnResultDiff!.mockResolvedValue({ ...diff, files: [] });
  await show(mine, true, 'nothing');
  expect(said()).toBe('Dein Agent hat nichts geändert.');
  expect(host.querySelector('.own-result-blockers')).toBeNull();
  expect(host.querySelector('.primary-button')).toBeNull();
});

it('says once why a result cannot be read here', async () => {
  studio.previewTeamMemberResult!.mockRejectedValue(new Error('This member result is unavailable on this device.'));
  await show();
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(studio.previewOwnResultDiff).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('wird gelesen');
});

it('leads from the card to the result and says when it was sent', async () => {
  const open = vi.fn(), notice = (rights: HandoverRights, key: string, shown = false) => act(async () => root.render(<UiLanguageContext value="de"><OwnResultNotice key={key} runId={target.runId} rights={rights} open={shown} onOpen={open} /></UiLanguageContext>));
  await notice(mine, 'a');
  expect(host.textContent).toContain('Dein Agent ist fertig. Sieh dir das Ergebnis an und schick es an Mara.');
  await press('Ergebnis ansehen');
  expect(open).toHaveBeenCalledOnce();
  await notice({ ...mine, noPickup: true }, 'b');
  expect(host.textContent).toBe('Dein Agent ist fertig. Sieh dir an, was er geändert hat.Ergebnis ansehen');
  await notice(mine, 'open', true);
  expect(host.textContent).toBe('Dein Agent ist fertig.');
  await show(); await press('An Mara senden');
  await notice(mine, 'c');
  expect(host.textContent).toContain('Ergebnis an Mara gesendet');
});

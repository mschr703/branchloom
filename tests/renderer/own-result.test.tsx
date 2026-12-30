// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OwnResultNotice, TeamMemberResultPreview, type HandoverRights } from '../../src/renderer/components/TeamMemberResultPreview';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { rememberSentResult, sentResult } from '../../src/renderer/sent-results';

const id = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const target = { workspaceId: id(1), projectId: id(2), cardId: id(3), runId: id(4) }, base = 'a'.repeat(40), head = 'b'.repeat(40), seen = 'c'.repeat(40);
const preview = { runId: target.runId, cardId: target.cardId, baseCommit: base, headCommit: head, branch: null, commitCount: 1, commits: [], commitsTruncated: false, changedPaths: ['src/page.ts'], pathsTruncated: false, blockers: [] as string[], eligibleForContentReview: true };
const diff = { scope: 'base', ignoreWhitespace: false, runId: target.runId, cardId: target.cardId, baseCommit: base, headCommit: head, open: null as string | null, from: base, head: { commit: head, subject: 'Page', at: '2026-12-24T10:00:00Z' }, fingerprint: 'one',
  files: [{ path: 'src/page.ts', lines: [{ kind: 'added', text: 'export const page = true;', oldLine: null, newLine: 1 }], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }] };
const manifest = { protocolVersion: 1, transferId: id(9), ...target, memberId: id(5), deviceId: id(6), baseCommit: base, headCommit: head, bundleBytes: 10, bundleSha256: 'd'.repeat(64), changedPaths: ['src/page.ts'], createdAt: '2026-12-24T10:00:00Z' };
const receipt = { manifest, state: 'quarantined', receivedAt: '2026-12-24T10:01:00Z' };
const deliveredResult = { transferId: manifest.transferId, runId: manifest.runId, memberId: manifest.memberId, receivedAt: receipt.receivedAt };
const mine: HandoverRights = { owner: 'Mara', mayShare: true, noPickup: false, offline: false, memberCorrections: true };
const priorAt = '2026-12-24T10:00:30Z';
const withdrawn = { ...mine, missingReceipt: priorAt };
const verifyRenewal = vi.fn(async (_at: string) => true);

let host: HTMLElement, root: Root, studio: Record<string, ReturnType<typeof vi.fn>>;
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  verifyRenewal.mockReset();
  studio = { previewTeamMemberResult: vi.fn(async () => preview), previewOwnResultDiff: vi.fn(async () => diff), expandOwnResultDiff: vi.fn(), pendingTeamMemberResultShare: vi.fn(async () => null),
    prepareTeamMemberResultShare: vi.fn(async () => manifest), sendTeamMemberResultShare: vi.fn(async () => receipt),
    checkTeamMemberResultShareReceipt: vi.fn(async () => receipt), cancelTeamMemberResultShare: vi.fn(async () => undefined), openTeamMemberWorktree: vi.fn(async () => 'folder') };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const show = (rights = mine, active = true, key = 'one', decision?: 'adopted' | 'declined' | null, onOpenMembers?: () => void) =>
  act(async () => root.render(<UiLanguageContext value="de"><TeamMemberResultPreview key={key} {...target} rights={rights} active={active}
    received={decision === undefined ? undefined : { ...deliveredResult, decision }} onOpenMembers={onOpenMembers} verifyRenewal={verifyRenewal} /></UiLanguageContext>));
const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent === text);
const press = (text: string) => act(async () => button(text)!.click());
const said = () => host.querySelector('.adoption-bar [role="status"]')?.textContent;

it('reads nothing before somebody looks, then shows the changes and sends them with one click', async () => {
  await show(mine, false);
  for (const call of Object.values(studio)) expect(call).not.toHaveBeenCalled();
  await show();
  expect(host.textContent).toContain('src/page.ts');
  expect(said()).toBe('Prüfe, welche Dateien du an Mara sendest.');
  expect(host.textContent).not.toMatch(/Worktree|Basis|Commit|Paket|Host/);
  await press('An Mara senden');
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, confirmedHeadCommit: head });
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(said()).toContain('Ergebnis an Mara gesendet');
  expect(said()).toContain('Mara prüft die Fassung.');
  expect(said()).toContain('Freigaben');
  expect(said()).toContain('Nach der Teamfreigabe');
  expect(said()).not.toContain('hat dein Ergebnis übernommen');
  // Opened again it is still known, and there is no second package.
  await show(mine, true, 'again');
  expect(said()).toContain('Ergebnis an Mara gesendet');
  expect(button('An Mara senden')).toBeUndefined();
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledTimes(1);
});

const ownerRun = { ...mine, owner: null, ownerCorrection: 'ready' as const, ownerCorrectionPickup: true };
const sharing = { ...mine, ownerCorrectionPickup: true, ownerId: id(10) };
const allowSharing = () => host.querySelector<HTMLInputElement>('.adoption-more label input[type="checkbox"]');

it('prepares the owner’s own correction only on request, and keeps transfer separate from approval', async () => {
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, ownerCorrection: 'ready', open: { seen, paths: ['src/page.ts'], more: false } });
  studio.previewOwnResultDiff!.mockResolvedValue({ ...diff, open: seen });
  await show(ownerRun);
  expect(allowSharing()).toBeNull();
  expect(said()).toContain('separat frei');
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  await press('Sichern und zur Prüfung übertragen');
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, confirmedHeadCommit: head, confirmedOpen: seen });
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(said()).toContain('Entscheidungen');
  expect(button('Für das Team übernehmen')).toBeUndefined();
});

it.each(['stale', 'unavailable', 'missing', 'group'] as const)('does not prepare an owner correction with %s eligibility', async state => {
  const onTeam = vi.fn();
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, ownerCorrection: state === 'missing' ? undefined : state });
  await show(state === 'group' ? { ...ownerRun, ownerCorrection: 'group', correctionBlocker: 'group' } : ownerRun, true, 'own', undefined, onTeam);
  expect(button('Zur Prüfung übertragen')).toBeUndefined();
  expect(button('Zum Übernehmen bereitlegen')).toBeUndefined();
  expect(allowSharing()).toBeNull();
  if (state === 'group') expect(said()).toContain('Karten der Gruppe');
  else {
    if (state === 'stale') {
      expect(said()).toContain('Starte die Karte dann erneut');
      await press('Ordner dieses Laufs öffnen');
      expect(studio.openTeamMemberWorktree).toHaveBeenCalledExactlyOnceWith(target);
    }
    await press('Team öffnen');
    expect(onTeam).toHaveBeenCalledTimes(1);
  }
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it('matches a lost owner receipt to its transfer without reading the outdated checkout or uploading again', async () => {
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  await act(async () => root.render(<UiLanguageContext value="de">
    <TeamMemberResultPreview {...target} rights={{ ...ownerRun, ownerCorrection: 'stale' }} active
      received={{ ...deliveredResult, decision: null }} ownerReview={<span>Review this transfer</span>} />
  </UiLanguageContext>));
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(host.textContent).toBe('Review this transfer');
  expect(studio.previewTeamMemberResult).not.toHaveBeenCalled();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it.each([false, true])('shares a member package with the owner’s chosen recipients only with fresh permission (%s)', async consent => {
  await show();
  expect(allowSharing()).toBeNull();
  await show({ ...sharing, memberCorrections: false });
  expect(allowSharing()).toBeNull();
  await show(sharing);
  expect(allowSharing()?.checked).toBe(false);
  expect(host.textContent).toContain('Commit-Daten');
  if (consent) await act(async () => allowSharing()!.click());
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  await press('An Mara senden');
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, confirmedHeadCommit: head });
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId,
    ...(consent && { allowOwnerShare: true }) });
  expect(allowSharing()).toBeNull();
});

it('drops sharing consent after a change of recipient, tab, restart and retry of a saved package', async () => {
  const consent = async () => {
    expect(allowSharing()?.checked).toBe(false);
    await act(async () => allowSharing()!.click());
    expect(allowSharing()?.checked).toBe(true);
  };
  await show(sharing);
  await consent();
  const another = { ...sharing, ownerId: id(11) };
  await show(another);
  await consent();
  await show(another, false);
  await show(another);
  await consent();
  await show(another, true, 'new');
  await consent();
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(Error('Timeout'));
  await press('An Mara senden');
  expect(allowSharing()).toBeNull();
  expect(studio.sendTeamMemberResultShare).toHaveBeenNthCalledWith(1, { ...target, transferId: manifest.transferId, allowOwnerShare: true });
  expect(said()).toContain('prüft den Eingang und sendet bei Bedarf ohne Erlaubnis zur Weitergabe');
  expect(said()).toContain('wenn das Paket sicher nicht angekommen ist');
  await press('Nochmal versuchen');
  expect(studio.sendTeamMemberResultShare).toHaveBeenNthCalledWith(2, { ...target, transferId: manifest.transferId });
});

const fileReview = { state: 'changed', before: 2, token: 'e'.repeat(64),
  added: ['src/page.ts'], removed: ['src/old.ts', 'C:\\Users\\Private\\key'] };
const checkedFiles = () => host.querySelector<HTMLInputElement>('.own-result > .adoption-more input[type="checkbox"]');

it('shows revised files without exposing hidden paths and pins consent to the displayed destination', async () => {
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, fileReview, open: { seen, paths: ['src/page.ts'], more: false } });
  studio.previewOwnResultDiff!.mockResolvedValue({ ...diff, open: seen });
  await show();
  expect(host.textContent).toContain('Gemeldet 2 · Jetzt 1');
  expect(host.textContent).toContain('+ src/page.ts');
  expect(host.textContent).toContain('− src/old.ts');
  expect(host.textContent).not.toContain('Private');
  expect(button('Sichern und an Mara senden')?.disabled).toBe(true);
  await act(async () => checkedFiles()!.click());
  expect(button('Sichern und an Mara senden')?.disabled).toBe(false);
  await show({ ...mine, owner: 'Sam' });
  expect(checkedFiles()?.checked).toBe(false);
  expect(button('Sichern und an Sam senden')?.disabled).toBe(true);
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  await act(async () => checkedFiles()!.click());
  await press('Sichern und an Sam senden');
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({
    ...target, confirmedHeadCommit: head, confirmedOpen: seen, confirmedFileSet: fileReview.token });
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({
    ...target, transferId: manifest.transferId, confirmedFileSet: fileReview.token });
});

it('names ordinary files in the revised list, because it has to be checked', async () => {
  const names = { added: ['app/[slug]/page.tsx'], removed: ['src/auth/password-reset.ts'] };
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, fileReview: { ...fileReview, ...names } });
  await show();
  expect(host.querySelector('.own-result > .adoption-more pre')?.textContent).toBe('+ app/[slug]/page.tsx\n− src/auth/password-reset.ts');
});

it('waits for the revised file list and its comparison when the outbox loads first', async () => {
  let read!: (value: typeof preview & { fileReview: typeof fileReview }) => void;
  let compare!: (value: typeof diff) => void;
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  studio.previewTeamMemberResult!.mockReturnValueOnce(new Promise(done => { read = done; }));
  studio.previewOwnResultDiff!.mockReturnValueOnce(new Promise(done => { compare = done; }));
  await show();
  expect(said()).toContain('Das Ergebnis wird gelesen');
  expect(button('Abbrechen')).toBeDefined();
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(studio.checkTeamMemberResultShareReceipt).not.toHaveBeenCalled();
  await act(async () => read({ ...preview, fileReview }));
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(button('Neu laden')).toBeUndefined();
  await act(async () => compare(diff));
  expect(checkedFiles()?.checked).toBe(false);
  expect(button('Nochmal versuchen')?.disabled).toBe(true);
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  await act(async () => checkedFiles()!.click());
  await press('Nochmal versuchen');
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({
    ...target, transferId: manifest.transferId, confirmedFileSet: fileReview.token });
});

it('can check a pending receipt without a board entry or a readable folder but never uploads on that path', async () => {
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  studio.previewTeamMemberResult!.mockRejectedValue(Error('This member result is unavailable on this device.'));
  studio.checkTeamMemberResultShareReceipt!.mockResolvedValueOnce(null);
  await show();
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(studio.checkTeamMemberResultShareReceipt).not.toHaveBeenCalled();
  await press('Eingang prüfen');
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(sentResult(target.runId)).toBeUndefined();
  expect(host.textContent).toContain('Der Eingang ist noch nicht bestätigt.');
  expect(button('Abbrechen')).toBeDefined();
  expect(button('Neu laden')).toBeDefined();
  await press('Eingang prüfen');
  expect(sentResult(target.runId)).toBe(receipt.receivedAt);
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('requires a fresh file review of a pending correction after restart without rebuilding it', async () => {
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, fileReview });
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  await show();
  expect(button('Nochmal versuchen')?.disabled).toBe(true);
  await act(async () => checkedFiles()!.click());
  await show(mine, true, 'restart');
  expect(checkedFiles()?.checked).toBe(false);
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  await act(async () => checkedFiles()!.click());
  await press('Nochmal versuchen');
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({
    ...target, transferId: manifest.transferId, confirmedFileSet: fileReview.token });
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
});

it('ignores held Enter and double clicks and requires a fresh check for another revised retry', async () => {
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, fileReview });
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(Error('Connection was interrupted'));
  await show();
  await act(async () => checkedFiles()!.click());
  const retry = button('Nochmal versuchen')!;
  expect(retry.disabled).toBe(false);
  const held = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true });
  await act(async () => {
    if (retry.dispatchEvent(held)) retry.click();
    retry.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
  });
  expect(held.defaultPrevented).toBe(true);
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  await press('Nochmal versuchen');
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({
    ...target, transferId: manifest.transferId, confirmedFileSet: fileReview.token });
  expect(checkedFiles()?.checked).toBe(false);
  expect(button('Nochmal versuchen')?.disabled).toBe(true);
  await act(async () => checkedFiles()!.click());
  await press('Nochmal versuchen');
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledTimes(2);
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(sentResult(target.runId)).toBe(receipt.receivedAt);
});

it('never approves a revised set when the comparison has already moved', async () => {
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, fileReview });
  studio.previewOwnResultDiff!.mockResolvedValueOnce({ ...diff, open: seen });
  await show();
  expect(checkedFiles()).toBeNull();
  expect(button('An Mara senden')).toBeUndefined();
  await press('Neu laden');
  expect(checkedFiles()?.checked).toBe(false);
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
});

it.each([['none', 'keine Dateiänderungen gemeldet'], ['empty', 'nichts mehr übrig'], ['hidden', 'Lesezugriff']])(
  'does not offer an individual correction with a %s file list', async (state, reason) => {
    studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, fileReview: { state } });
    if (state === 'empty') studio.previewOwnResultDiff!.mockResolvedValueOnce({ ...diff, files: [] });
    await show();
    expect(said()).toContain(reason);
    expect(button('An Mara senden')).toBeUndefined();
    expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
    await show({ ...mine, memberCorrections: false }, true, 'regular');
    expect(button('An Mara senden')?.disabled).toBe(false);
  });

it('explains why removing an older saved file may still leave a blocked result', async () => {
  studio.prepareTeamMemberResultShare!.mockRejectedValueOnce(new Error('These files seem to contain credentials, so the result cannot be sent: config/keys.json'));
  await show();
  await press('An Mara senden');
  expect(host.textContent).toContain('reicht Löschen allein nicht');
  await press('Neu laden');
  expect(studio.previewTeamMemberResult).toHaveBeenCalledTimes(2);
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it.each([null, { ...receipt, manifest: undefined }, { ...receipt, state: 'unknown' }])(
  'keeps the existing handover pending when a delivery reply is incomplete (%#)', async reply => {
    studio.sendTeamMemberResultShare!.mockResolvedValueOnce(reply);
    await show();
    await press('An Mara senden');
    expect(said()).toContain('Das Senden wurde unterbrochen.');
    expect(host.textContent).toContain('Der Eingang ist noch nicht bestätigt.');
    expect(button('An Mara senden')).toBeUndefined();
    expect(button('Abbrechen')).toBeTruthy();
    expect(sentResult(target.runId)).toBeUndefined();
    await press('Nochmal versuchen');
    expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledOnce();
    expect(studio.sendTeamMemberResultShare).toHaveBeenLastCalledWith({ ...target, transferId: manifest.transferId });
    expect(sentResult(target.runId)).toBe(receipt.receivedAt);
  });

it('retains the old receipt through restart and prepares a fresh handover only after review and a second deliberate click', async () => {
  rememberSentResult(target.runId, priorAt);
  await show(withdrawn);
  expect(said()).toContain('Die frühere Sendung ist nicht mehr verfügbar.');
  expect(button('An Mara senden')).toBeUndefined();
  await press('Erneut prüfen');
  expect(studio.previewOwnResultDiff).toHaveBeenCalledTimes(2);
  expect(button('Erneut an Mara senden')).toBeTruthy();
  await show(withdrawn, true, 'restart');
  expect(button('Erneut an Mara senden')).toBeUndefined();
  expect(sentResult(target.runId)).toBe(priorAt);
  expect(verifyRenewal).not.toHaveBeenCalled();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  await press('Erneut prüfen');
  await press('Erneut an Mara senden');
  expect(verifyRenewal).toHaveBeenCalledExactlyOnceWith(priorAt);
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, confirmedHeadCommit: head });
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(sentResult(target.runId)).toBe(receipt.receivedAt);
  expect(said()).toContain('Ergebnis an Mara gesendet');
  await show(withdrawn, true, 'older-board');
  expect(button('Erneut prüfen')).toBeUndefined();
});

it('checks for another delivery and any change to the sender’s rights before preparing a replacement', async () => {
  rememberSentResult(target.runId, priorAt);
  for (const [i, change] of [{ memberCorrections: false }, { mayShare: false }, { offline: true }, { canUseCopy: false },
    { owner: null }, { noPickup: true }, { correctionBlocker: 'group' as const }].entries()) {
    await show({ ...withdrawn, ...change }, true, String(i));
    expect(button('Erneut prüfen')).toBeUndefined();
  }
  await show(withdrawn);
  await press('Erneut prüfen');
  verifyRenewal.mockResolvedValueOnce(false);
  await press('Erneut an Mara senden');
  expect(button('Erneut an Mara senden')).toBeUndefined();
  await show(withdrawn, true, 'one', null);
  expect(said()).toContain('Ergebnis an Mara gesendet');
  expect(button('Erneut prüfen')).toBeUndefined();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it('refuses to reuse a pending transfer found during a fresh handover', async () => {
  rememberSentResult(target.runId, priorAt);
  await show(withdrawn);
  await press('Erneut prüfen');
  const pending = { ...manifest, transferId: id(77) };
  studio.pendingTeamMemberResultShare!.mockResolvedValueOnce(pending);
  await press('Erneut an Mara senden');
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
  await press('Verwerfen und neu prüfen');
  expect(studio.cancelTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: pending.transferId });
  expect(button('Erneut an Mara senden')).toBeTruthy();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it('distinguishes saving the inspected files from sending them and waits for the receipt', async () => {
  let saved!: (value: typeof manifest) => void, delivered!: (value: typeof receipt) => void;
  studio.prepareTeamMemberResultShare!.mockReturnValueOnce(new Promise(resolve => { saved = resolve; }));
  studio.sendTeamMemberResultShare!.mockReturnValueOnce(new Promise(resolve => { delivered = resolve; }));
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, headCommit: base, commitCount: 0, open: { paths: ['a.ts', 'b.ts'], more: false, seen } });
  studio.previewOwnResultDiff!.mockResolvedValue({ ...diff, headCommit: base, open: seen });
  await show();
  expect(said()).toContain('2 Dateien sind noch nicht in Git gesichert. Das macht Branchloom vor dem Senden.');
  const label = 'Sichern und an Mara senden';
  await press(label);
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, confirmedHeadCommit: base, confirmedOpen: seen });
  expect(said()).toBe('Dateien werden auf diesem Gerät gesichert …');
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(button(label)?.disabled).toBe(true);
  await act(async () => saved(manifest));
  expect(said()).toBe('Ergebnis wird gesendet …');
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(button(label)?.disabled).toBe(true);
  await act(async () => delivered(receipt));
  expect(said()).toContain('Ergebnis an Mara gesendet');
});

it('follows the owner’s decision without equating adoption with release or opening a new copy', async () => {
  const members = vi.fn();
  await show(mine, true, 'decision', null, members);
  expect(said()).toContain('Mara prüft die Fassung.');
  expect(button('Zu den Mitgliedern')).toBeUndefined();
  await show(mine, true, 'decision', 'adopted', members);
  expect(said()).toContain('Mara hat dein Ergebnis übernommen.');
  expect(said()).toContain('Nach der Teamfreigabe');
  expect(said()).toContain('Team → Mitglieder');
  expect(said()).toContain('ob „Getrennte Kopie wählen …“ auf diesem Gerät verfügbar ist.');
  expect(said()).not.toContain('Mara prüft');
  expect(members).not.toHaveBeenCalled();
  await press('Zu den Mitgliedern');
  expect(members).toHaveBeenCalledOnce();
  await show({ ...mine, canUseCopy: false }, true, 'decision', 'adopted', members);
  expect(said()).toContain('Bitte Mara um die Startfreigabe');
  expect(said()).not.toContain('Getrennte Kopie');
  expect(button('Zu den Mitgliedern')).toBeUndefined();
  await show(mine, true, 'decision', 'declined', members);
  expect(button('Zu den Mitgliedern')).toBeUndefined();
  expect(said()).toContain('Mara hat dein Ergebnis nicht übernommen.');
  expect(said()).not.toMatch(/Teamfreigabe|Getrennte Kopie/);
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.openTeamMemberWorktree).not.toHaveBeenCalled();
});

it.each([true, false])('keeps unsent work on the earlier team version and opens only the original run folder (mayShare %s)', async mayShare => {
  const rights = { ...sharing, mayShare, canUseCopy: true, earlierCorrection: true }, members = vi.fn();
  await act(async () => root.render(<UiLanguageContext value="de">
    <OwnResultNotice runId={target.runId} rights={rights} open={false} onOpen={vi.fn()} />
    <TeamMemberResultPreview {...target} rights={rights} active onOpenMembers={members} />
  </UiLanguageContext>));
  expect(host.querySelector('.own-result-notice')?.textContent).toContain('älteren Teamstand');
  expect(said()).toContain('Sichere deine Änderungen aus dem Ordner dieses Laufs.');
  expect(said()).not.toContain('Du darfst hier noch keine Ergebnisse senden.');
  expect(said()).toContain('Branchloom überträgt sie nicht automatisch.');
  expect(button('An Mara senden')).toBeUndefined();
  expect(allowSharing()).toBeNull();
  expect(studio.openTeamMemberWorktree).not.toHaveBeenCalled();
  await press('Ordner dieses Laufs öffnen');
  expect(studio.openTeamMemberWorktree).toHaveBeenCalledExactlyOnceWith(target);
  await press('Team öffnen');
  expect(members).toHaveBeenCalledOnce();
  await show(rights, true, 'adopted', 'adopted');
  expect(said()).toContain('Mara hat dein Ergebnis übernommen.');
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it('can check a pending receipt when the preview alone reports an earlier version, without resending', async () => {
  studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, earlierCorrection: true });
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  await show(sharing);
  expect(said()).toContain('älteren Teamstand');
  expect(button('Ordner dieses Laufs öffnen')).toBeDefined();
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(studio.checkTeamMemberResultShareReceipt).not.toHaveBeenCalled();
  await press('Eingang prüfen');
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(said()).toContain('Ergebnis an Mara gesendet');
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('shows the older team version to the author and reconciles only the receipt, never another send', async () => {
  const members = vi.fn(), received = { ...deliveredResult, decision: null, outdated: true as const };
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  const review = () => act(async () => root.render(<UiLanguageContext value="de">
    <OwnResultNotice runId={target.runId} rights={withdrawn} received={received} open={false} onOpen={vi.fn()} />
    <TeamMemberResultPreview {...target} rights={withdrawn} received={received} active onOpenMembers={members} />
  </UiLanguageContext>));
  rememberSentResult(target.runId, priorAt);
  await review();
  expect(host.querySelector('.own-result-notice')?.textContent).toContain('älteren Teamstand');
  expect(said()).toContain('Du kannst dieses Paket nicht erneut senden.');
  expect(said()).toContain('Mit Startfreigabe');
  expect(said()).toContain('Team → Mitglieder');
  expect(said()).not.toMatch(/Mara prüft|frühere Sendung|nicht mehr verfügbar|übernommen/);
  expect(button('Erneut an Mara senden')).toBeUndefined();
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(button('Zu den Mitgliedern')).toBeUndefined();
  expect(button('Erneut prüfen')).toBeUndefined();
  expect(studio.openTeamMemberWorktree).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('distinguishes the original run folder from the shared copy after acceptance', async () => {
  const members = vi.fn();
  await show(mine, true, 'accepted', 'adopted', members);
  await press('Ordner dieses Laufs öffnen');
  expect(studio.openTeamMemberWorktree).toHaveBeenCalledExactlyOnceWith(target);
  expect(members).not.toHaveBeenCalled();
  await press('Zu den Mitgliedern');
  expect(members).toHaveBeenCalledOnce();
  expect(studio.openTeamMemberWorktree).toHaveBeenCalledOnce();
});

it('after sign-in rechecks the matching receipt alone and never repeats a delivery', async () => {
  const members = vi.fn();
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  studio.checkTeamMemberResultShareReceipt!.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await show(mine, true, 'session', null, members);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Prüfe dein Konto oben rechts.');
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(button('Abbrechen')).toBeDefined();
  expect(button('Ordner dieses Laufs öffnen')).toBeUndefined();
  expect(members).not.toHaveBeenCalled();
  await press('Team öffnen');
  expect(members).toHaveBeenCalledOnce();
  await press('Erneut prüfen');
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledTimes(2);
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenLastCalledWith({ ...target, transferId: manifest.transferId });
  expect(said()).toContain('Ergebnis an Mara gesendet');
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('rechecks lost permission without silently reusing the original confirmation', async () => {
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 403).'));
  await show();
  await press('An Mara senden');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Team → Mitglieder');
  expect(button('Team öffnen')).toBeUndefined();
  expect(button('Nochmal versuchen')).toBeUndefined();
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  await press('Erneut prüfen');
  expect(said()).toContain('Das Senden wurde unterbrochen.');
  expect(button('Nochmal versuchen')).toBeDefined();
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledTimes(1);
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledTimes(1);
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('keeps the existing handover for owners and projects without individual corrections', async () => {
  await show({ ...mine, memberCorrections: false });
  expect(said()).toBe('Passt alles? Dann geht das Ergebnis jetzt an Mara.');
  await show({ ...mine, memberCorrections: false }, true, 'regular', null);
  expect(said()).toContain('Mara kann es jetzt ansehen und übernehmen.');
  await show({ ...mine, owner: null }, true, 'own');
  expect(button('Zum Übernehmen bereitlegen')).toBeTruthy();
  await show({ ...mine, owner: null }, true, 'own', null);
  expect(said()).toContain('Du findest es im Team unter „Entscheidungen“.');
  expect(said()).not.toContain('Teamfreigabe');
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

it.each(['recipient', 'offline', 'another delivery'])(
  'keeps the prepared package and requires fresh consent after a change during preparation (%s)', async change => {
    let finish!: (value: typeof manifest) => void;
    studio.previewTeamMemberResult!.mockResolvedValue({ ...preview, fileReview });
    studio.prepareTeamMemberResultShare!.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await show();
    await act(async () => checkedFiles()!.click());
    await press('An Mara senden');
    expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({
      ...target, confirmedHeadCommit: head, confirmedFileSet: fileReview.token });

    if (change === 'recipient') await show({ ...mine, owner: 'Sam' });
    else if (change === 'offline') await show({ ...mine, offline: true });
    else await show(mine, true, 'one', null);
    // This delivery belongs to the same run but differs from the one visible on the board.
    await act(async () => finish({ ...manifest, transferId: id(77) }));
    expect(button('Abbrechen')).toBeDefined();
    expect(studio.checkTeamMemberResultShareReceipt).not.toHaveBeenCalled();
    await show();
    expect(checkedFiles()?.checked).toBe(false);
    expect(button('Nochmal versuchen')?.disabled).toBe(true);
    await act(async () => checkedFiles()!.click());
    expect(button('Nochmal versuchen')?.disabled).toBe(false);
    expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledTimes(1);
    expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
    expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
    expect(sentResult(target.runId)).toBeUndefined();
  });

it('does not upload a delayed package with consent after the server lost the sharing capability', async () => {
  let finish!: (value: typeof manifest) => void;
  studio.prepareTeamMemberResultShare!.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await show(sharing);
  await act(async () => allowSharing()!.click());
  await press('An Mara senden');
  await show({ ...sharing, ownerCorrectionPickup: false });
  await act(async () => finish(manifest));
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
  await show(sharing);
  expect(allowSharing()).toBeNull();
  await press('Nochmal versuchen');
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
});

it('holds a prepared version back if the member loses permission during saving', async () => {
  let saved!: (value: typeof manifest) => void;
  studio.prepareTeamMemberResultShare!.mockReturnValueOnce(new Promise(resolve => { saved = resolve; }));
  await show();
  await press('An Mara senden');
  expect(said()).toBe('Dateien werden für den Versand vorbereitet …');
  await show({ ...mine, mayShare: false });
  await act(async () => saved(manifest));
  expect(said()).toContain('Du darfst hier noch keine Ergebnisse senden.');
  expect(button('Nochmal versuchen')).toBeUndefined();
  await show();
  expect(said()).toContain('Das Senden wurde unterbrochen.');
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  await press('Nochmal versuchen');
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledTimes(1);
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
});

it.each([
  ['Programs cannot be sent: tools/setup.exe', 'Programme lassen sich nicht senden: tools/setup.exe'],
  ['These files seem to contain credentials, so the result cannot be sent: config/keys.json', 'In diesen Dateien stehen vermutlich Zugangsdaten, deshalb lässt sich das Ergebnis nicht senden: config/keys.json'],
  ['Git submodules cannot be sent: engine/a, app/b, lib/c (+3)', 'Git-Submodule lassen sich nicht senden: engine/a, app/b, lib/c (+3)'],
  ['The member result bundle exceeds the transfer limit.', 'Das Paket ist zu groß für die Übertragung.'],
  ['Wait for the current member package preparation to finish.', 'Die Dateien werden noch für den Versand vorbereitet.'],
  ['Wait for the current member result upload to finish.', 'Das Ergebnis wird noch gesendet.'],
  ['Wait for the current receipt check or cancellation to finish.', 'Branchloom prüft noch den Eingang oder bricht den Versand ab.'],
])('names the known reason for refusing to prepare the transfer: %s', async (reason, shown) => {
  studio.prepareTeamMemberResultShare!.mockRejectedValueOnce(new Error("Error invoking remote method 'prepare': Error: " + reason));
  await show();
  await press('An Mara senden');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(shown);
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it.each(['locales/sk-SK.json', 'app/[slug]/data.json', 'packages/@map/data.json', 'src/data/Straßen & Wege.json', 'src/token_store.ts',
  'src/task-dependency-graph-view.tsx', 'src/AbstractSingletonProxyFactoryBean.java', 'images/0f8fad5b-d9cb-469f-a165-70867728950e.png',
])('names an ordinary file that holds the result back: %s', async path => {
  studio.prepareTeamMemberResultShare!.mockRejectedValueOnce(new Error('Programs cannot be sent: ' + path));
  await show();
  await press('An Mara senden');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Programme lassen sich nicht senden: ' + path);
});

it('offers only the working folder and local discard when this run has three deliveries (HTTP 422)', async () => {
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(Error(
    "Error invoking remote method 'sendTeamMemberResultShare': Error: The team server has three results of this run already. Let the card run again to send another one."));
  await show();
  await press('An Mara senden');
  const actions = () => [...host.querySelectorAll('.own-result > .adoption-bar .adoption-buttons button')].map(button => button.textContent);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('schon drei Ergebnisse');
  expect(host.textContent).toContain('nur das Paket aus dem Postausgang');
  expect(actions()).toEqual(['Ordner dieses Laufs öffnen', 'Versand lokal verwerfen']);
  await press('Ordner dieses Laufs öffnen');
  expect(studio.openTeamMemberWorktree).toHaveBeenCalledExactlyOnceWith(target);
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
  await press('Versand lokal verwerfen');
  expect(studio.cancelTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(host.textContent).toContain('Versand lokal verworfen.');
  expect(actions()).toEqual(['Ordner dieses Laufs öffnen']);
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledOnce();
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledOnce();
  expect(sentResult(target.runId)).toBeUndefined();
});

it.each([
  'Member result upload status is uncertain. Check this transfer ID before retrying the same package.',
  'The team server takes no more results right now. Try again later. Your result stays on this device.',
])('keeps the existing delivery on an uncertain or temporary reply: %s', async reason => {
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(Error(reason));
  await show();
  await press('An Mara senden');
  expect(button('Versand lokal verwerfen')).toBeUndefined();
  expect(button('Nochmal versuchen')).toBeDefined();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledOnce();
  await press('Nochmal versuchen');
  expect(studio.sendTeamMemberResultShare).toHaveBeenLastCalledWith({ ...target, transferId: manifest.transferId });
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledOnce();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('explains a full team server and keeps the same result available', async () => {
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(new Error('The team server has no room left for results. Your result stays on this device.'));
  await show();
  await press('An Mara senden');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Auf dem Teamserver ist kein Platz mehr für Ergebnisse. Dein Ergebnis bleibt auf diesem Gerät.');
  expect(button('Nochmal versuchen')).toBeTruthy();
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledTimes(1);
});

it.each([
  'Programs cannot be sent: C:\\Users\\Private\\app.exe',
  'Programs cannot be sent: tools/app.exe, /Private/app.exe',
  'Programs cannot be sent: tools/../Private/app.exe',
  'Programs cannot be sent: tools/ghp_PrivateValue.exe',
  'Programs cannot be sent: app.exe\nBearer Private',
  'Programs cannot be sent: tools/\u202eexe.Private',
  `Programs cannot be sent: tools/sk-Private${'0'.repeat(20)}.exe`,
  `Programs cannot be sent: tools/BLC1.Private${'0'.repeat(20)}.exe`,
  'Could not open the isolated review folder: Private',
  'Internal failure at Private',
])('never repeats private details in an error: %s', async reason => {
  studio.prepareTeamMemberResultShare!.mockRejectedValueOnce(new Error(reason));
  await show();
  await press('An Mara senden');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Prüfe die Dateien im Ordner und versuche es erneut.');
  expect(host.textContent).not.toContain('Private');
});

it('sends the same package after an interruption, also after a restart, or gives it up', async () => {
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(new Error('Could not reach the coordinator.'));
  await show();
  await press('An Mara senden');
  expect(said()).toContain('Das Senden wurde unterbrochen.');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).not.toContain('Could not reach the coordinator');
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  await show(mine, true, 'restart');
  expect(said()).toContain('Das Senden wurde unterbrochen.');
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledTimes(1);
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

it('reconciles a lost reply when the same delivery appears on the board, without uploading twice', async () => {
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(Error('Connection was interrupted'));
  await show();
  await press('An Mara senden');
  expect(studio.checkTeamMemberResultShareReceipt).not.toHaveBeenCalled();
  await show(mine, true, 'one', null);
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(sentResult(target.runId)).toBe(receipt.receivedAt);
  expect(said()).toContain('Ergebnis an Mara gesendet');
  await show(mine, true, 'one', 'adopted');
  expect(said()).toContain('Mara hat dein Ergebnis übernommen.');
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledOnce();
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledOnce();
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledOnce();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('checks only the receipt on restart, even if the working folder is gone', async () => {
  studio.pendingTeamMemberResultShare!.mockResolvedValue(manifest);
  studio.previewTeamMemberResult!.mockRejectedValue(Error('This member result is unavailable on this device.'));
  studio.checkTeamMemberResultShareReceipt!.mockResolvedValueOnce(null);
  await show(mine, true, 'restart', null);
  expect(said()).not.toContain('gesendet');
  expect(host.textContent).toContain('Der Eingang ist noch nicht bestätigt.');
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(studio.previewOwnResultDiff).not.toHaveBeenCalled();
  expect(sentResult(target.runId)).toBeUndefined();
  await press('Erneut prüfen');
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledTimes(2);
  expect(sentResult(target.runId)).toBe(receipt.receivedAt);
  expect(said()).toContain('Ergebnis an Mara gesendet');
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
});

it.each([{ mayShare: false }, { canUseCopy: false }])('offers local cancellation after a lost grant, including without a preview %j', async change => {
  studio.pendingTeamMemberResultShare!.mockResolvedValueOnce(manifest);
  studio.previewTeamMemberResult!.mockRejectedValue(Error('Missing /private/folder'));
  await show({ ...mine, ...change }, true, 'revoked', null);
  expect(host.textContent).not.toContain('/private/folder');
  expect(said()).toContain('Du darfst hier noch keine Ergebnisse senden.');
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(button('Erneut prüfen')).toBeUndefined();
  await press('Abbrechen');
  expect(studio.cancelTeamMemberResultShare).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: manifest.transferId });
  expect(studio.checkTeamMemberResultShareReceipt).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(sentResult(target.runId)).toBeUndefined();
});

it('neither confirms a different transfer nor resolves a reply that belongs to a different device', async () => {
  for (const field of ['workspaceId', 'projectId', 'cardId', 'runId', 'transferId', 'memberId']) {
    studio.pendingTeamMemberResultShare!.mockResolvedValueOnce({ ...manifest, [field]: id(70) });
    await show(mine, true, field, null);
    expect(studio.checkTeamMemberResultShareReceipt).not.toHaveBeenCalled();
    expect(button('Nochmal versuchen')).toBeUndefined();
    expect(sentResult(target.runId)).toBeUndefined();
  }
  studio.pendingTeamMemberResultShare!.mockResolvedValueOnce(manifest);
  studio.checkTeamMemberResultShareReceipt!.mockResolvedValueOnce({ ...receipt, manifest: { ...manifest, deviceId: id(77) } });
  await show(mine, true, 'different-device', null);
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledOnce();
  expect(said()).not.toContain('gesendet');
  expect(sentResult(target.runId)).toBeUndefined();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('ignores a stale receipt if access changes while the lookup is in flight', async () => {
  let resolve!: (value: typeof receipt) => void;
  studio.pendingTeamMemberResultShare!.mockResolvedValueOnce(manifest);
  studio.checkTeamMemberResultShareReceipt!.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await show(mine, true, 'same', null);
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(button('Abbrechen')).toBeUndefined();
  await show({ ...mine, mayShare: false }, true, 'same', null);
  await act(async () => resolve(receipt));
  expect(button('Abbrechen')).toBeTruthy();
  expect(sentResult(target.runId)).toBeUndefined();
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledOnce();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
});

it('drops an outstanding lookup and its preview when the project changes in place', async () => {
  let resolve!: (value: typeof receipt) => void;
  const onSent = vi.fn();
  studio.pendingTeamMemberResultShare!.mockResolvedValueOnce(manifest);
  studio.checkTeamMemberResultShareReceipt!.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const view = (projectId: string) => act(async () => root.render(<UiLanguageContext value="de">
    <TeamMemberResultPreview {...target} projectId={projectId} rights={mine} active onSent={onSent}
      received={projectId === target.projectId ? { ...deliveredResult, decision: null } : undefined} />
  </UiLanguageContext>));
  await view(target.projectId);
  expect(host.textContent).toContain('src/page.ts');
  studio.previewTeamMemberResult!.mockRejectedValueOnce(Error('No file'));
  await view(id(99));
  await act(async () => resolve(receipt));
  expect(host.textContent).not.toContain('src/page.ts');
  expect(onSent).not.toHaveBeenCalled();
  expect(sentResult(target.runId)).toBeUndefined();
  expect(studio.checkTeamMemberResultShareReceipt).toHaveBeenCalledOnce();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it('does not prepare a second transfer when only the preview is available', async () => {
  studio.pendingTeamMemberResultShare!.mockRejectedValueOnce(Error('Outbox unavailable'));
  await show();
  expect(host.textContent).toContain('src/page.ts');
  expect(button('An Mara senden')).toBeUndefined();
  expect(studio.checkTeamMemberResultShareReceipt).not.toHaveBeenCalled();
  expect(studio.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(studio.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it('asks before discarding an outdated transfer and never sends the new files automatically', async () => {
  studio.sendTeamMemberResultShare!.mockRejectedValueOnce(new Error('The local result changed after packaging. Cancel and inspect it again.'));
  await show();
  await press('An Mara senden');
  expect(said()).toContain('Die Dateien haben sich seit dem Sichern geändert.');
  expect(said()).toContain('Deine Dateien bleiben erhalten.');
  expect(button('Nochmal versuchen')).toBeUndefined();
  expect(studio.cancelTeamMemberResultShare).not.toHaveBeenCalled();
  studio.cancelTeamMemberResultShare!.mockRejectedValueOnce(new Error('Cannot remove /synthetic/path/file.bundle'));
  await press('Verwerfen und neu prüfen');
  expect(host.textContent).not.toContain('/synthetic/path');
  expect(host.textContent).toContain('Der Versand ließ sich nicht verwerfen.');
  await press('Verwerfen und neu prüfen');
  expect(studio.cancelTeamMemberResultShare).toHaveBeenLastCalledWith({ ...target, transferId: manifest.transferId });
  expect(studio.previewOwnResultDiff).toHaveBeenCalledTimes(2);
  expect(studio.prepareTeamMemberResultShare).toHaveBeenCalledTimes(1);
  expect(studio.sendTeamMemberResultShare).toHaveBeenCalledTimes(1);
  expect(button('An Mara senden')).toBeTruthy();
});

it('offers no way to send what nobody can pick up, what is not allowed or what is not ready', async () => {
  await show({ ...mine, noPickup: true });
  expect(said()).toContain('In diesem Cloud-Projekt kann noch niemand Ergebnisse abholen.');
  expect(said()).not.toContain('nächsten Update');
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

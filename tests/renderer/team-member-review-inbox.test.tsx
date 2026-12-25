// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamMemberReviewInbox } from '../../src/renderer/components/TeamMemberReviewInbox';
import type { HostedTeamWorkspace } from '../../src/main/team-local-service';
import type { MemberTransferReceipt } from '../../src/main/team-member-transfer-store';
import type { CardDiffView } from '../../src/shared/diff-review';

const workspaceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const projectId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const memberId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const cardId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const transferId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

const hosted: HostedTeamWorkspace = {
  workspaceId, projectId, name: 'Example team', coordinatorUrl: 'http://127.0.0.1:5000',
  defaultMemberAccess: 'none', members: [{ id: memberId, workspaceId, displayName: 'Dana Dev',
    role: 'developer', roleRevision: 0, projectAccess: 'edit', extraCapabilities: ['share_result'], revokedAt: null }],
};
const receipt: MemberTransferReceipt = {
  state: 'quarantined', receivedAt: '2026-11-29T00:00:00.000Z',
  manifest: { protocolVersion: 1, workspaceId, projectId, cardId, runId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    memberId, deviceId: '11111111-1111-4111-8111-111111111111', transferId,
    baseCommit: 'a'.repeat(40), headCommit: 'b'.repeat(40), bundleBytes: 2048,
    bundleSha256: 'c'.repeat(64), changedPaths: ['src/example.ts'], createdAt: '2026-11-29T00:00:00.000Z' },
};

const diff = { transferId, cardId, baseCommit: 'a'.repeat(40), headCommit: 'b'.repeat(40),
  hostHeadNow: 'a'.repeat(40), hostRelation: 'at-base' as const, fingerprint: 'd'.repeat(64),
  scope: 'base' as const, ignoreWhitespace: false, from: 'a'.repeat(40), commits: 1, complete: true,
  head: { commit: 'b'.repeat(40), subject: 'Water the beds', at: '2026-11-29T00:00:00.000Z' },
  files: [{ path: 'src/example.ts', status: 'modified' as const, added: 1, removed: 1, hidden: 0, lines: [
    { kind: 'hunk' as const, text: '@@ -10 +10 @@', oldLine: null, newLine: null },
    { kind: 'removed' as const, text: 'old', oldLine: 10, newLine: null },
    { kind: 'added' as const, text: 'new', oldLine: null, newLine: 10 },
  ] }] };
/** Answers like the app: only the whole result with all white space is complete. */
const views = (commits = 2, hidden = 1) => vi.fn(async ({ view }: { view: CardDiffView }) => ({ ...diff, ...view, commits,
  from: view.scope === 'base' ? diff.from : '9'.repeat(40), complete: view.scope === 'base' && !(view.ignoreWhitespace && hidden),
  files: diff.files.map((file) => ({ ...file, hidden: view.ignoreWhitespace ? hidden : 0 })) }));

const readyItem = { id: 8, projectId, cardId, sourceKind: 'member-transfer', transferId,
  manifestSha256: 'e'.repeat(64), targetBranch: 'main', sourceHead: 'b'.repeat(40),
  targetHead: 'a'.repeat(40), cardFingerprint: 'f'.repeat(64), previewToken: '2'.repeat(64), state: 'ready',
  reason: null, createdAt: '2026-11-29T00:00:00.000Z', updatedAt: '2026-11-29T00:00:00.000Z',
  integratedHead: null, approvalMode: null };
const script = { scriptName: 'test', scriptBody: 'vitest run', preScript: 'node prepare.js',
  postScript: 'node cleanup.js', scriptHash: '1'.repeat(64), sourceHead: 'b'.repeat(40),
  targetHead: 'a'.repeat(40), transferId };

async function render(fetchReceipts = vi.fn().mockResolvedValue([receipt]),
  openReview = vi.fn().mockResolvedValue({ transferId, hostAdvancedSinceBase: false, reviewPath: 'C:\\reviews\\example' }),
  previewDiff = vi.fn().mockResolvedValue(diff),
  integrationQueue = vi.fn().mockResolvedValue([]),
  queueIntegration = vi.fn().mockResolvedValue({}),
  extraApi: Record<string, unknown> = {}) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamMemberReceipts: fetchReceipts, openHostedTeamMemberReview: openReview,
    previewHostedTeamMemberReviewDiff: previewDiff, integrationQueue,
    enqueueHostedTeamMemberIntegration: queueIntegration,
    prepareIntegration: vi.fn().mockResolvedValue({}),
    integrationEvidence: vi.fn().mockResolvedValue({ configuredScript: null, review: null, test: null }),
    previewIntegrationTestScript: vi.fn().mockRejectedValue(new Error('No test configured')),
    setIntegrationTestScript: vi.fn().mockResolvedValue('test'),
    attestIntegrationReview: vi.fn().mockResolvedValue({}),
    runIntegrationTest: vi.fn().mockResolvedValue({}),
    approveIntegration: vi.fn().mockResolvedValue({}),
    ...extraApi,
  } });
  await act(async () => { root.render(<TeamMemberReviewInbox hosted={hosted} board={null} />); });
  return { host, root, fetchReceipts, openReview, previewDiff, integrationQueue, queueIntegration };
}

const button = (host: HTMLElement, label: string) => [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === label);
const press = (host: HTMLElement, label: string) => { button(host, label)!.click(); };
async function choose(host: HTMLElement, scope: string) {
  const select = host.querySelector<HTMLSelectElement>('.review-diff-scope select')!;
  await act(async () => { select.value = scope; select.dispatchEvent(new Event('change', { bubbles: true })); });
}

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('host member result inbox', () => {
  it('shows quarantined results and only imports after an explicit click', async () => {
    const { host, root, fetchReceipts, openReview, previewDiff } = await render();
    try {
      expect(fetchReceipts).toHaveBeenCalledWith(projectId);
      expect(host.textContent).toContain('Dana Dev');
      expect(host.textContent).toContain('Empfangen, noch nicht integriert');
      expect(openReview).not.toHaveBeenCalled();
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(openReview).toHaveBeenCalledWith({ projectId, transferId });
      expect(previewDiff).toHaveBeenCalledExactlyOnceWith({ projectId, transferId, view: { scope: 'base', ignoreWhitespace: false } });
      expect(host.textContent).toContain('Der Projektstand wurde nicht geändert');
      expect(host.textContent).toContain('Änderungen im isolierten Checkout');
      expect(host.textContent).toContain('Der Diff allein ist kein Testnachweis oder eine Freigabe');
      expect(host.querySelector('.review-diff-file')?.textContent).toContain('src/example.ts');
      expect(host.querySelector('.review-diff-line.added')?.textContent).toContain('new');
    } finally { await act(async () => root.unmount()); }
  });

  it('does not show another workspace result and reports an import failure', async () => {
    const wrong = { ...receipt, manifest: { ...receipt.manifest, workspaceId: '22222222-2222-4222-8222-222222222222' } };
    const openReview = vi.fn().mockRejectedValue(new Error('Bundle verification failed'));
    const { host, root } = await render(vi.fn().mockResolvedValue([wrong, receipt]), openReview);
    try {
      expect(host.querySelectorAll('.team-member-review-list>li')).toHaveLength(1);
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(host.textContent).toContain('Bundle verification failed');
      expect(host.textContent).not.toContain('Der Projektstand wurde nicht geändert');
    } finally { await act(async () => root.unmount()); }
  });

  it('keeps the isolated review visible when the bounded diff cannot be displayed', async () => {
    const previewDiff = vi.fn().mockRejectedValue(new Error('Member result diff exceeds the 256 KiB preview limit.'));
    const { host, root } = await render(undefined, undefined, previewDiff);
    try {
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(host.textContent).toContain('Review-Checkout geprüft');
      expect(host.textContent).toContain('256 KiB preview limit');
      expect(host.textContent).toContain('C:\\reviews\\example');
      expect(host.querySelector('.review-diff-file')).toBeNull();
    } finally { await act(async () => root.unmount()); }
  });

  it('warns when the host branch diverged from the imported base', async () => {
    const { host, root } = await render(undefined, undefined,
      vi.fn().mockResolvedValue({ ...diff, hostRelation: 'diverged' }));
    try {
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(host.textContent).toContain('von der reservierten Git-Basis entfernt');
      expect(host.textContent).not.toContain('Zur Übernahme vormerken');
    } finally { await act(async () => root.unmount()); }
  });

  it('queues an exact imported transfer only after the owner opens its diff', async () => {
    const integrationQueue = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{
      id: 8, cardId, sourceKind: 'member-transfer', transferId, targetBranch: 'main', state: 'queued', reason: null,
    }]);
    const queueIntegration = vi.fn().mockResolvedValue({});
    const { host, root } = await render(undefined, undefined, undefined, integrationQueue, queueIntegration);
    try {
      expect(queueIntegration).not.toHaveBeenCalled();
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(host.textContent).toContain('Zur Übernahme vormerken');
      await act(async () => {
        const button = [...host.querySelectorAll('button')].find((candidate) => candidate.textContent === 'Zur Übernahme vormerken');
        button?.click();
      });
      expect(queueIntegration).toHaveBeenCalledWith({ projectId, transferId });
      expect(host.textContent).toContain('Wartet auf Git-Prüfung');
      expect(host.textContent).not.toContain('Geprüft übernehmen');
    } finally { await act(async () => root.unmount()); }
  });

  it('does not offer queueing when its current state cannot be loaded', async () => {
    const integrationQueue = vi.fn().mockRejectedValue(new Error('Coordinator unavailable'));
    const { host, root, queueIntegration } = await render(undefined, undefined, undefined, integrationQueue);
    try {
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      expect(host.textContent).toContain('Integrationsstand nicht verfügbar: Coordinator unavailable');
      expect(host.textContent).not.toContain('Zur Übernahme vormerken');
      expect(queueIntegration).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); }
  });

  it('requires separate diff, exact script, test and merge decisions for a ready member result', async () => {
    const confirmation = vi.fn().mockReturnValue(true);
    vi.stubGlobal('confirm', confirmation);
    const review = { current: true, sourceHead: readyItem.sourceHead, targetHead: readyItem.targetHead };
    const test = { current: true, state: 'passed', exitCode: 0, sourceHead: readyItem.sourceHead,
      targetHead: readyItem.targetHead, scriptHash: script.scriptHash, outputTail: '7 tests passed' };
    const evidence = vi.fn().mockResolvedValueOnce({ configuredScript: 'test', review: null, test: null })
      .mockResolvedValueOnce({ configuredScript: 'test', review, test })
      .mockResolvedValueOnce({ configuredScript: 'test', review, test });
    const integrationQueue = vi.fn().mockResolvedValueOnce([readyItem]).mockResolvedValueOnce([readyItem])
      .mockResolvedValueOnce([{ ...readyItem, state: 'integrated' }]);
    const attest = vi.fn().mockResolvedValue({ configuredScript: 'test', review, test: null });
    const runTest = vi.fn().mockResolvedValue(test);
    const approve = vi.fn().mockResolvedValue({ ...readyItem, state: 'integrated' });
    const { host, root } = await render(undefined, undefined, undefined, integrationQueue, undefined,
      { integrationEvidence: evidence, previewIntegrationTestScript: vi.fn().mockResolvedValue(script),
        attestIntegrationReview: attest, runIntegrationTest: runTest, approveIntegration: approve });
    const button = (label: string) => [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(label)) as HTMLButtonElement | undefined;
    try {
      await act(async () => { button('Isoliert prüfen')?.click(); });
      expect(host.textContent).toContain('1 · Diff prüfen');
      expect(host.querySelector('.team-member-review-script')).toBeNull();
      expect(button('Geprüft übernehmen')).toBeUndefined();
      expect(attest).not.toHaveBeenCalled(); expect(runTest).not.toHaveBeenCalled(); expect(approve).not.toHaveBeenCalled();
      await act(async () => { button('Diff geprüft bestätigen')?.focus(); button('Diff geprüft bestätigen')?.click(); });
      expect(attest).toHaveBeenCalledWith({ cardId, confirm: true,
        expectedMember: { transferId, previewToken: readyItem.previewToken,
          sourceHead: readyItem.sourceHead } });
      expect(host.textContent).toContain('2 · Test prüfen');
      expect(document.activeElement?.textContent).toBe('2 · Test prüfen');
      expect(host.textContent).toContain('node prepare.js');
      expect(host.textContent).toContain('vitest run');
      expect(host.textContent).toContain('node cleanup.js');
      expect(host.textContent).toContain('keine Sicherheitssandbox');
      expect(host.textContent).toContain('Branchloom teilt keine Host-Abhängigkeiten');
      expect(evidence).toHaveBeenCalledTimes(1);
      expect(integrationQueue).toHaveBeenCalledTimes(1);
      expect(button('Geprüft übernehmen')).toBeUndefined();
      await act(async () => { button('npm run test starten')?.click(); });
      expect(runTest).toHaveBeenCalledWith(cardId, script.scriptHash,
        { transferId, previewToken: readyItem.previewToken, sourceHead: readyItem.sourceHead });
      expect(button('Geprüft übernehmen')?.disabled).toBe(false);
      await act(async () => { button('Geprüft übernehmen')?.click(); });
      expect(approve).toHaveBeenCalledWith({ cardId, confirm: true,
        expectedMember: { transferId, previewToken: readyItem.previewToken,
          sourceHead: readyItem.sourceHead } });
      expect(host.textContent).toContain('Ergebnis in main übernommen');
      expect(host.textContent).toContain('In main übernommen');
      expect(host.textContent).not.toContain('Empfangen, noch nicht integriert');
      expect(confirmation).toHaveBeenCalledTimes(3);
    } finally { await act(async () => root.unmount()); }
  });

  describe('in a project without a test', () => {
    const review = { current: true, sourceHead: readyItem.sourceHead, targetHead: readyItem.targetHead };
    const expectedMember = { transferId, previewToken: readyItem.previewToken, sourceHead: readyItem.sourceHead };
    /** The owner opened the result and confirmed the comparison. */
    async function reviewed(untested: { script: string | null; others: boolean } | undefined, confirmed = true, extra: Record<string, unknown> = {}) {
      const confirmation = vi.fn().mockReturnValue(confirmed), approve = vi.fn().mockResolvedValue({ ...readyItem, state: 'integrated' });
      vi.stubGlobal('confirm', confirmation);
      const evidence = { configuredScript: null, review, test: null, untested };
      const shown = await render(undefined, undefined, undefined, vi.fn().mockResolvedValue([readyItem]), undefined,
        { integrationEvidence: vi.fn().mockResolvedValue(evidence), approveIntegration: approve, ...extra });
      await act(async () => { press(shown.host, 'Isoliert prüfen'); });
      return { ...shown, confirmation, approve };
    }

    it('warns and adopts after a confirmation of its own', async () => {
      const { host, root, confirmation, approve } = await reviewed({ script: null, others: false });
      try {
        expect(host.textContent).toContain('Dieses Projekt hat keinen Test. Niemand hat geprüft, ob danach noch alles läuft.');
        expect(host.textContent).toContain('Integrationstest: nicht vorhanden');
        // There is no script to name, so nobody is asked for one.
        expect(host.querySelector('.team-member-review-script-config')).toBeNull();
        expect(host.textContent).not.toContain('Übernahme erst nach bestandenem Test');
        expect(button(host, 'Geprüft übernehmen')).toBeUndefined();
        await act(async () => { press(host, 'Ohne Test übernehmen'); });
        expect(confirmation).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Dana Dev'));
        expect(approve).toHaveBeenCalledExactlyOnceWith({ cardId, confirm: true, withoutTest: true, expectedMember });
      } finally { await act(async () => root.unmount()); }
    });

    it('adopts nothing when the confirmation is refused', async () => {
      const { host, root, approve } = await reviewed({ script: null, others: false }, false);
      try {
        await act(async () => { press(host, 'Ohne Test übernehmen'); });
        expect(approve).not.toHaveBeenCalled();
      } finally { await act(async () => root.unmount()); }
    });

    it('lets the owner name one of the other scripts instead', async () => {
      const save = vi.fn().mockResolvedValue('check');
      const { host, root } = await reviewed({ script: null, others: true }, true, { setIntegrationTestScript: save });
      try {
        expect(host.querySelector('.team-member-review-script-config')).toBeNull();
        await act(async () => { press(host, 'Test eintragen'); });
        const field = host.querySelector<HTMLInputElement>('.team-member-review-script-config input')!;
        expect(document.activeElement).toBe(field);
        await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'check'); field.dispatchEvent(new Event('input', { bubbles: true })); });
        await act(async () => { press(host, 'Skript speichern'); });
        expect(save).toHaveBeenCalledExactlyOnceWith({ projectId, scriptName: 'check' });
      } finally { await act(async () => root.unmount()); }
    });

    it.each([['a test that nobody set up', { script: 'test', others: false }], ['no answer about it', undefined]])('offers no way around with %s', async (_name, untested) => {
      const { host, root } = await reviewed(untested);
      try {
        expect(button(host, 'Ohne Test übernehmen')).toBeUndefined();
        expect(host.textContent).toContain('Übernahme erst nach bestandenem Test');
        // The test that is there only needs to be saved.
        expect(host.querySelector<HTMLInputElement>('.team-member-review-script-config input')!.value).toBe(untested?.script ?? '');
      } finally { await act(async () => root.unmount()); }
    });

    it('asks to look at the changes first', async () => {
      const { host, root } = await reviewed({ script: null, others: false }, true, { integrationEvidence: vi.fn().mockResolvedValue({ configuredScript: null, review: null, test: null, untested: { script: null, others: false } }) });
      try {
        expect(host.textContent).toContain('1 · Diff prüfen');
        expect(button(host, 'Ohne Test übernehmen')).toBeUndefined();
      } finally { await act(async () => root.unmount()); }
    });
  });

  it('sends the displayed transfer token and disables approval after a concurrent transfer swap', async () => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
    const swapped = { ...readyItem, transferId: '99999999-9999-4999-8999-999999999999',
      sourceHead: '9'.repeat(40), previewToken: '9'.repeat(64) };
    const integrationQueue = vi.fn().mockResolvedValueOnce([readyItem]).mockResolvedValueOnce([swapped]);
    const attest = vi.fn().mockRejectedValue(new Error('Prepared member transfer changed'));
    const approve = vi.fn();
    const { host, root } = await render(undefined, undefined, undefined, integrationQueue, undefined,
      { integrationEvidence: vi.fn().mockResolvedValue({ configuredScript: 'test', review: null, test: null }),
        previewIntegrationTestScript: vi.fn().mockResolvedValue(script),
        attestIntegrationReview: attest, approveIntegration: approve });
    const button = (label: string) => [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(label)) as HTMLButtonElement | undefined;
    try {
      await act(async () => { button('Isoliert prüfen')?.click(); });
      await act(async () => { button('Diff geprüft bestätigen')?.click(); });
      expect(attest).toHaveBeenCalledWith({ cardId, confirm: true,
        expectedMember: { transferId, previewToken: readyItem.previewToken,
          sourceHead: readyItem.sourceHead } });
      expect(host.textContent).toContain('Prepared member transfer changed');
      expect(host.textContent).toContain('Für diese Karte ist bereits ein anderes Ergebnis');
      expect(button('Geprüft übernehmen')).toBeUndefined();
      expect(approve).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); }
  });

  it('reads a result with the same choices as the own card, but without comments', async () => {
    const expand = vi.fn().mockResolvedValue({ files: [{ path: 'src/example.ts', lines: [
      ...Array.from({ length: 9 }, (_, index) => ({ kind: 'context', text: `line ${index + 1}`, oldLine: index + 1, newLine: index + 1 })),
      ...diff.files[0]!.lines.slice(1)] }], tooLarge: [] });
    const previewDiff = views(3);
    const { host, root } = await render(undefined, undefined, previewDiff, undefined, undefined, { expandHostedTeamMemberReviewDiff: expand });
    try {
      await act(async () => { press(host, 'Isoliert prüfen'); });
      expect(host.textContent).toContain('Von der Basis aaaaaaaa bis zum Ergebnis bbbbbbbb, 3 Commits');
      expect(host.querySelector('.review-diff-status')?.textContent).toBe('Geändert');
      expect(host.querySelector('button.review-diff-gutter')).toBeNull();
      await act(async () => { (host.querySelector('button.review-diff-fold') as HTMLButtonElement).click(); });
      expect(expand).toHaveBeenCalledExactlyOnceWith({ projectId, transferId, scope: 'base', ignoreWhitespace: false,
        fingerprint: diff.fingerprint, paths: ['src/example.ts'] });
      expect(host.querySelector('.review-diff-lines')?.textContent).toContain('line 9');
      expect(document.activeElement?.className).toBe('review-diff-gutter');
      await act(async () => { host.querySelector<HTMLElement>('.review-diff-line.added code')!.click(); });
      expect(host.querySelector('textarea')).toBeNull();
      await choose(host, 'commit');
      expect(previewDiff).toHaveBeenLastCalledWith({ projectId, transferId, view: { scope: 'commit', ignoreWhitespace: false } });
      expect(host.textContent).toContain('Water the beds');
      expect(host.textContent).toContain('Nur ein Teil des Ergebnisses');
    } finally { await act(async () => root.unmount()); }
  });

  it('shows both versions side by side as soon as there is room', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1000 } as DOMRect);
    const { host, root } = await render();
    try {
      await act(async () => { press(host, 'Isoliert prüfen'); });
      expect(host.querySelector('.review-diff-lines')?.hasAttribute('data-split')).toBe(true);
      await act(async () => { press(host, 'Im Text'); });
      expect(host.querySelector('.review-diff-lines')?.hasAttribute('data-split')).toBe(false);
    } finally { await act(async () => root.unmount()); }
  });

  it('offers no other comparison when the result is a single commit', async () => {
    const { host, root } = await render();
    try {
      await act(async () => { press(host, 'Isoliert prüfen'); });
      expect(host.querySelector('.review-diff')).not.toBeNull();
      expect(host.querySelector('.review-diff-scope')).toBeNull();
    } finally { await act(async () => root.unmount()); }
  });

  it.each(['the last commit', 'white space left out'])('takes a confirmation only while every change is shown: %s', async (part) => {
    const attest = vi.fn().mockResolvedValue({ configuredScript: null, review: { current: true }, test: null });
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
    const { host, root } = await render(undefined, undefined, views(), vi.fn().mockResolvedValue([readyItem]), undefined, { attestIntegrationReview: attest });
    const scroll = Element.prototype.scrollIntoView = vi.fn();
    try {
      await act(async () => { press(host, 'Isoliert prüfen'); });
      expect(button(host, 'Diff geprüft bestätigen')?.disabled).toBe(false);
      expect(button(host, 'Alle Änderungen zeigen')).toBeUndefined();
      if (part === 'the last commit') await choose(host, 'commit');
      else await act(async () => { host.querySelector<HTMLInputElement>('.review-diff-check input')!.click(); });
      expect(button(host, 'Diff geprüft bestätigen')?.disabled).toBe(true);
      expect(host.textContent).toContain('Oben fehlt gerade ein Teil der Änderungen.');
      await act(async () => { press(host, 'Diff geprüft bestätigen'); });
      expect(attest).not.toHaveBeenCalled();
      await act(async () => { press(host, 'Alle Änderungen zeigen'); });
      expect(document.activeElement).toBe(host.querySelector('.review-diff h4'));
      expect(scroll).toHaveBeenCalledOnce();
      expect(host.textContent).not.toContain('Oben fehlt gerade ein Teil der Änderungen.');
      await act(async () => { press(host, 'Diff geprüft bestätigen'); });
      expect(attest).toHaveBeenCalledOnce();
    } finally { await act(async () => root.unmount()); }
  });

  it('takes a confirmation while white space is left out but nothing is missing', async () => {
    localStorage.setItem('branchloom:diff-view:v1', JSON.stringify({ ignoreWhitespace: true }));
    const previewDiff = views(1, 0);
    const { host, root } = await render(undefined, undefined, previewDiff, vi.fn().mockResolvedValue([readyItem]));
    try {
      await act(async () => { press(host, 'Isoliert prüfen'); });
      expect(previewDiff).toHaveBeenCalledWith({ projectId, transferId, view: { scope: 'base', ignoreWhitespace: true } });
      expect(button(host, 'Diff geprüft bestätigen')?.disabled).toBe(false);
    } finally { await act(async () => root.unmount()); }
  });

  it('keeps a finished review while only a part of the result is shown', async () => {
    const { host, root } = await render(undefined, undefined, views(), vi.fn().mockResolvedValue([readyItem]), undefined, {
      integrationEvidence: vi.fn().mockResolvedValue({ configuredScript: 'test', review: { current: true }, test: null }),
      previewIntegrationTestScript: vi.fn().mockResolvedValue(script) });
    try {
      await act(async () => { press(host, 'Isoliert prüfen'); });
      await choose(host, 'commit');
      expect(host.textContent).toContain('2 · Test prüfen');
      expect(button(host, 'npm run test starten')?.disabled).toBe(false);
    } finally { await act(async () => root.unmount()); }
  });

  it('takes no step after a comparison that can no longer be read, and recovers', async () => {
    const previewDiff = views();
    const { host, root } = await render(undefined, undefined, previewDiff, vi.fn().mockResolvedValue([readyItem]));
    try {
      await act(async () => { press(host, 'Isoliert prüfen'); });
      previewDiff.mockRejectedValueOnce(new Error("Error invoking remote method 'previewHostedTeamMemberReviewDiff': Error: The isolated review checkout changed after review import."));
      await choose(host, 'commit');
      expect(host.querySelector('[role=alert]')?.textContent).toContain('Diff-Vorschau nicht verfügbar: ');
      expect(host.textContent).not.toContain('Error invoking');
      expect(host.querySelector('.review-diff-file')).toBeNull();
      expect(button(host, 'Diff geprüft bestätigen')).toBeUndefined();
      await choose(host, 'base');
      expect(host.querySelector('[role=alert]')).toBeNull();
      expect(button(host, 'Diff geprüft bestätigen')?.disabled).toBe(false);
    } finally { await act(async () => root.unmount()); }
  });

  it('ignores a delayed manual refresh from a project that is no longer open', async () => {
    let finishOldRefresh!: (value: MemberTransferReceipt[]) => void;
    const oldRefresh = new Promise<MemberTransferReceipt[]>((resolve) => { finishOldRefresh = resolve; });
    const fetchReceipts = vi.fn().mockResolvedValueOnce([receipt])
      .mockImplementationOnce(() => oldRefresh).mockResolvedValueOnce([]);
    const { host, root } = await render(fetchReceipts);
    try {
      expect(host.textContent).toContain('Dana Dev');
      await act(async () => { (host.querySelector('button.text-button') as HTMLButtonElement).click(); });
      expect(fetchReceipts).toHaveBeenCalledTimes(2);
      const nextProject = { ...hosted, projectId: '22222222-2222-4222-8222-222222222222',
        workspaceId: '33333333-3333-4333-8333-333333333333' };
      await act(async () => { root.render(<TeamMemberReviewInbox hosted={nextProject} board={null} />); });
      expect(fetchReceipts).toHaveBeenLastCalledWith(nextProject.projectId);
      expect(host.textContent).toContain('Noch kein Ergebnis wurde ausdrücklich geteilt');
      await act(async () => { finishOldRefresh([receipt]); });
      expect(host.textContent).not.toContain('Dana Dev');
      expect(host.textContent).toContain('Noch kein Ergebnis wurde ausdrücklich geteilt');
    } finally { await act(async () => root.unmount()); }
  });

  it('discards delayed integration evidence after switching projects', async () => {
    let resolveEvidence!: (value: unknown) => void;
    const delayedEvidence = new Promise((resolve) => { resolveEvidence = resolve; });
    const fetchReceipts = vi.fn().mockResolvedValueOnce([receipt]).mockResolvedValueOnce([]);
    const { host, root } = await render(fetchReceipts, undefined, undefined,
      vi.fn().mockResolvedValue([readyItem]), undefined,
      { integrationEvidence: vi.fn().mockImplementation(() => delayedEvidence) });
    try {
      await act(async () => { (host.querySelector('button.secondary-button') as HTMLButtonElement).click(); });
      const nextProject = { ...hosted, projectId: '22222222-2222-4222-8222-222222222222',
        workspaceId: '33333333-3333-4333-8333-333333333333' };
      await act(async () => { root.render(<TeamMemberReviewInbox hosted={nextProject} board={null} />); });
      await act(async () => { resolveEvidence({ configuredScript: 'test', review: { current: true }, test: { state: 'passed', current: true } }); });
      expect(host.textContent).toContain('Noch kein Ergebnis wurde ausdrücklich geteilt');
      expect(host.textContent).not.toContain('Geprüft übernehmen');
      expect(host.textContent).not.toContain('Testbefehl ansehen');
    } finally { await act(async () => root.unmount()); }
  });
});

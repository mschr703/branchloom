// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SharedDesignView } from '../../src/renderer/components/SharedDesignView';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const target = { workspaceId: 'team', projectId: 'sample' };
const scope = { ...target, expectedMemberId: 'reader' };
const approved = { workspaceId: target.workspaceId, revision: 3, text: 'Contrast', requestScreenshot: true, allowOwnerReview: true };
const rules = { ...target, memberId: scope.expectedMemberId, projectName: 'Sample', approved };
const ownerGuide = { ...target, history: [], draft: approved, approved, revision: approved.revision };
const picture = 'A'.repeat(480 * 300 * 4);
const local = { sessionId: 'local-run', source: 'agent', image: 'data:image/png;base64,aa',
  cardTitle: 'Local layout', cardId: 'local-card', capturedAt: new Date().toISOString(), revision: approved.revision };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

function setup(owner = false) {
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createImageData: () => ({ data: new Uint8ClampedArray(480 * 300 * 4) }), putImageData: draw,
  } as unknown as CanvasRenderingContext2D);
  const shared = { runId: 'run-a', cardId: 'card-a', cardTitle: 'Shared layout', revision: approved.revision,
    memberId: 'author', memberName: 'Designer', sharedAt: Date.now(), expiresAt: Date.now() + 1_000 };
  const list = { ...scope, owner, approvedRevision: approved.revision, canShare: true,
    items: owner ? [shared, { ...shared, runId: 'run-b', cardId: 'card-b' }] : [] };
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { workspaceId: target.workspaceId, id: scope.expectedMemberId },
      projects: [{ id: target.projectId, archived: false }] }),
    teamDesignGuide: vi.fn().mockResolvedValue(owner ? { ...rules, ownerGuide } : rules),
    teamDesignProofs: vi.fn().mockResolvedValue(owner ? [] : [local, { ...local, sessionId: 'gap',
      cardId: 'gap-card', source: 'missing', image: null }]),
    sharedProofs: vi.fn().mockResolvedValue(list), sharedProofImage: vi.fn().mockResolvedValue({
      runId: shared.runId, expiresAt: shared.expiresAt, picture,
    }),
    previewTeamProof: vi.fn(), publishTeamProof: vi.fn(), cancelTeamProof: vi.fn().mockResolvedValue(undefined),
    teamBoard: vi.fn(), designProofs: vi.fn(), designGuide: vi.fn(), decideTeamDesign: vi.fn(),
    agents: vi.fn().mockResolvedValue([]), conversationAgent: vi.fn().mockResolvedValue({ settings: { agentId: null } }),
  };
  vi.stubGlobal('studio', api);
  const onOpenCard = vi.fn();
  const render = (expectedMemberId = scope.expectedMemberId, initialProofCardId?: string) => act(async () => root.render(
    <SharedDesignView {...target} expectedMemberId={expectedMemberId} initialProofCardId={initialProofCardId} onOpenCard={onOpenCard} />));
  return { render, api, list, shared, draw, onOpenCard };
}
const click = (label: string) => act(async () => {
  [...host.querySelectorAll('button')].find(button => button.textContent === label)!.click();
});
const source = (selector: string) => host.querySelector<HTMLButtonElement>(selector + ' .design-proof-card')!;

it.each([['de', 'Zurück zur Karte', 'Alle Karten anzeigen'], ['en', 'Back to card', 'Show all cards'],
  ['fr', 'Retour à la carte', 'Afficher toutes les cartes'], ['zh-CN', '返回卡片', '显示所有卡片'],
  ['ru', 'К карточке', 'Все карточки']] as const)('returns to the right card from an empty filtered view in %s', async (language, back, all) => {
  const { api, onOpenCard } = setup();
  api.teamBoard.mockResolvedValue({ cards: [{ id: 'target-1', title: 'Source' }, { id: 'target-2', title: 'Source' }] });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <SharedDesignView {...scope} initialProofCardId="target-2" onOpenCard={onOpenCard} />
  </UiLanguageContext.Provider>));
  expect(host.querySelector('.design-proof-filter')?.textContent).toContain('#target-2');
  expect(host.querySelector('.design-proof-list')).toBeNull();
  await click(back);
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('target-2');
  await click(all);
  expect(host.querySelector('.design-proof-list')).not.toBeNull();
  expect(api.publishTeamProof).not.toHaveBeenCalled();
});

it('opens only the requested card and returns to that exact ID even on duplicate titles and prefixes', async () => {
  const { render, api, onOpenCard } = setup(true);
  api.teamBoard.mockResolvedValue({ cards: ['card-a', 'card-b', 'card-bb'].map(id => ({ id, title: 'Layout' })) });
  api.teamDesignProofs.mockResolvedValue([{ ...local, cardId: 'card-a', cardTitle: 'Hidden layout' },
    { ...local, sessionId: 'second', cardId: 'card-b' }]);
  await render(scope.expectedMemberId, 'card-b');
  expect(api.teamBoard).toHaveBeenCalledExactlyOnceWith({ ...scope, focusCardId: 'card-b' });
  expect(host.querySelector('.design-proof-filter')?.textContent).toContain('#card-b · Layout');
  expect(host.querySelectorAll('.design-proof-entry')).toHaveLength(1);
  expect(host.querySelectorAll('.design-proof-list figure')).toHaveLength(1);
  expect(host.textContent).not.toContain('Hidden layout');
  await act(async () => source('.design-proof-entry').click());
  await click('Zurück zur Karte');
  expect(onOpenCard.mock.calls).toEqual([['card-b'], ['card-b']]);
  await click('Alle Karten anzeigen');
  expect(host.querySelectorAll('.design-proof-entry')).toHaveLength(2);
  expect(host.textContent).toContain('Hidden layout');
  expect(api.sharedProofImage).not.toHaveBeenCalled();
  expect(api.previewTeamProof).not.toHaveBeenCalled();
  expect(api.publishTeamProof).not.toHaveBeenCalled();
  expect(api.designProofs).not.toHaveBeenCalled();
});

it('distinguishes no captures, a missing card and loss of project access without falling back to other cards', async () => {
  const { render, api, onOpenCard } = setup(true);
  api.teamBoard.mockResolvedValue({ cards: [{ id: 'empty', title: 'Empty' }] });
  await render(scope.expectedMemberId, 'empty');
  expect(host.textContent).toContain('keine eigenen Aufnahmen');
  expect(host.textContent).toContain('keine Bildfreigaben sichtbar');
  expect(host.textContent).not.toContain('Shared layout');
  await click('Zurück zur Karte');
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('empty');
  await render(scope.expectedMemberId, 'deleted');
  expect(host.textContent).toContain('Karte nicht im Board');
  expect(host.querySelector('.design-proof-entry')).toBeNull();
  api.teamWorkspace.mockResolvedValue({ member: { id: 'other', workspaceId: target.workspaceId }, projects: [{ id: target.projectId }] });
  await render(scope.expectedMemberId, 'card-a');
  expect(host.textContent).toContain('Zugriff auf die Kartenaufnahmen');
  expect(host.textContent).not.toContain('Zurück zur Karte');
  expect(api.sharedProofs).toHaveBeenCalledTimes(1);
  expect(api.teamDesignProofs).toHaveBeenCalledTimes(1);
  expect(api.teamBoard).toHaveBeenCalledTimes(2);
});

it('ignores a late card response and fails closed if the project is archived during a lookup', async () => {
  const { render, api } = setup(true);
  let resolve!: (value: unknown) => void;
  api.teamBoard.mockReturnValueOnce(new Promise(done => { resolve = done; }))
    .mockResolvedValue({ cards: [{ id: 'card-b', title: 'Current' }] });
  await render(scope.expectedMemberId, 'card-a');
  await render(scope.expectedMemberId, 'card-b');
  await act(async () => { resolve({ cards: [{ id: 'card-a', title: 'Superseded' }] }); });
  expect(host.textContent).toContain('Current');
  expect(host.textContent).not.toContain('Superseded');
  expect(api.sharedProofs).toHaveBeenCalledTimes(1);
  api.teamWorkspace.mockResolvedValueOnce({ member: { workspaceId: target.workspaceId, id: scope.expectedMemberId },
    projects: [{ id: target.projectId, archived: false }] }).mockResolvedValue({ member: {
    workspaceId: target.workspaceId, id: scope.expectedMemberId }, projects: [{ id: target.projectId, archived: true }] });
  await render(scope.expectedMemberId, 'card-a');
  expect(host.textContent).toContain('Zugriff auf die Kartenaufnahmen');
  expect(host.textContent).not.toContain('Shared layout');
  expect(api.sharedProofs).toHaveBeenCalledTimes(1);
  expect(api.sharedProofImage).not.toHaveBeenCalled();
});

it('keeps unsaved rules while opening exact, same-titled source cards without fetching pixels or reading each card', async () => {
  const { render, api, onOpenCard } = setup(true);
  const input = () => host.querySelector<HTMLTextAreaElement>('#design-rule-text')!;
  await render();
  await click('Designregeln');
  expect(api.teamDesignProofs).not.toHaveBeenCalled();
  expect(api.sharedProofs).not.toHaveBeenCalled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), 'Unsent rule');
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Kartenaufnahmen');
  expect(input().closest('[hidden]')).not.toBeNull();
  expect(api.sharedProofs).toHaveBeenCalledExactlyOnceWith(scope);
  expect(api.teamDesignProofs).toHaveBeenCalledExactlyOnceWith(scope);
  expect(host.querySelectorAll('.design-proof-entry')).toHaveLength(2);
  await act(async () => source('.design-proof-entry:last-child').click());
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('card-b');
  expect(api.sharedProofImage).not.toHaveBeenCalled();
  expect(api.teamBoard).not.toHaveBeenCalled();
  expect(api.designProofs).not.toHaveBeenCalled();
  expect(api.designGuide).not.toHaveBeenCalled();
  await click('Designregeln');
  expect(input().value).toBe('Unsent rule');
  expect(host.querySelector('.design-proof-entry')).toBeNull();
  expect(api.decideTeamDesign).not.toHaveBeenCalled();
});

it('keeps local captures and missing images linked to their source without sharing when approval is absent', async () => {
  const { render, api, onOpenCard } = setup();
  api.teamDesignGuide.mockResolvedValue({ ...rules, approved: { ...approved, allowOwnerReview: false } });
  await render(); await click('Kartenaufnahmen');
  await act(async () => source('figcaption').click());
  await act(async () => source('.design-proof-missing').click());
  expect(onOpenCard.mock.calls).toEqual([['local-card'], ['gap-card']]);
  expect(host.textContent).toContain('keine Bildfreigabe');
  expect(host.textContent).not.toContain('Bild für Owner prüfen');
  expect(api.sharedProofs).not.toHaveBeenCalled();
  expect(api.previewTeamProof).not.toHaveBeenCalled();
  expect(api.publishTeamProof).not.toHaveBeenCalled();
});

it('hides expiring metadata, source links and pixels together without waiting for another refresh', async () => {
  const { render, api, draw } = setup(true);
  await render(); await click('Kartenaufnahmen'); await click('Bild ansehen');
  expect(api.sharedProofImage).toHaveBeenCalledExactlyOnceWith({ ...scope, runId: 'run-a' });
  expect(draw).toHaveBeenCalledOnce();
  expect(host.querySelector('canvas')).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
  expect(host.querySelector('canvas, .design-proof-card')).toBeNull();
  expect(host.textContent).not.toContain('Shared layout');
  expect(host.textContent).toContain('Noch keine Bilder freigegeben');
});

it('does not trust another member, a different rule revision or an unexpected owner flag', async () => {
  const { render, api, shared, list } = setup();
  api.sharedProofs.mockResolvedValueOnce({ ...list, items: [shared] })
    .mockResolvedValueOnce({ ...list, approvedRevision: 1, items: [{ ...shared, memberId: scope.expectedMemberId, revision: 1 }] })
    .mockResolvedValueOnce({ ...list, owner: true, items: [shared] });
  await render(); await click('Kartenaufnahmen');
  for (let i = 0; i < 3; i++) {
    if (i) await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Shared layout');
    expect(host.textContent).not.toContain('Bild ansehen');
  }
  expect(api.sharedProofImage).not.toHaveBeenCalled();
});

it('drops an outstanding owner image when the approved rules change during review', async () => {
  const { render, api, draw, shared } = setup(true);
  let resolve!: (value: object) => void;
  api.sharedProofImage.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render(); await click('Kartenaufnahmen'); await click('Bild ansehen');
  api.teamDesignGuide.mockResolvedValue({ ...rules, approved: null, ownerGuide: { ...ownerGuide, approved: null, revision: 4 } });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(host.textContent).not.toContain('Shared layout');
  await act(async () => resolve({ runId: shared.runId, expiresAt: shared.expiresAt, picture }));
  expect(draw).not.toHaveBeenCalled();
  expect(host.querySelector('canvas, .design-proof-card')).toBeNull();
  expect(api.publishTeamProof).not.toHaveBeenCalled();
});

it('cancels a late preview token and clears the previous reader’s images on an account change', async () => {
  const { render, api, draw } = setup();
  let resolve!: (value: object) => void;
  api.previewTeamProof.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render(); await click('Kartenaufnahmen'); await click('Bild für Owner prüfen');
  expect(api.previewTeamProof).toHaveBeenCalledExactlyOnceWith({ ...scope, runId: local.sessionId });
  api.teamDesignGuide.mockResolvedValue({ ...rules, memberId: 'next-reader' });
  await render('next-reader');
  expect(host.querySelector('img, .design-proof-card')).toBeNull();
  await act(async () => resolve({ token: 'retired', revision: approved.revision, picture, expiresAt: Date.now() + 100_000 }));
  expect(api.cancelTeamProof).toHaveBeenCalledExactlyOnceWith('retired');
  expect(api.publishTeamProof).not.toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain(local.cardTitle);
});

it('keeps own captures and explains withheld shared images without asking for them', async () => {
  const { render, api, onOpenCard } = setup();
  const member = { workspaceId: target.workspaceId, id: scope.expectedMemberId };
  api.teamWorkspace.mockResolvedValue({ member: { ...member, planningOnly: true }, projects: [{ id: target.projectId, archived: false, canReadCode: false }] } as never);
  await render(); await click('Kartenaufnahmen');
  expect(api.sharedProofs).not.toHaveBeenCalled();
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.textContent!.split('Code-Belege sind bei „Nur Planung“ gesperrt').length).toBe(2);
  await act(async () => source('figcaption').click());
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('local-card');
  expect(host.textContent).not.toContain('Bild für Owner prüfen');
});

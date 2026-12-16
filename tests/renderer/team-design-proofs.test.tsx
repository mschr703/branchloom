// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TeamDesignProofs } from '../../src/renderer/components/TeamDesignProofs';

const picture = 'A'.repeat(480 * 300 * 4);
const scope = { projectId: 'project', workspaceId: 'workspace', expectedMemberId: 'member' };
const runId = 'local-run', title = 'Getränkeautomat', revision = 2;
const local = { sessionId: runId, source: 'agent', image: 'data:image/png;base64,aa', cardTitle: title,
  cardId: 'card', capturedAt: new Date().toISOString(), revision };

async function render(owner = false, draw = true, hosted = false) {
  const node = document.createElement('div'), root = createRoot(node);
  document.body.append(node);
  const item = { runId, revision, cardTitle: title, cardId: 'card', memberId: scope.expectedMemberId, memberName: 'Member',
    sharedAt: Date.now(), expiresAt: Date.now() + 120_000 };
  const shared = { ...scope, owner, canShare: true, approvedRevision: revision, items: [item] };
  const empty = { ...shared, items: [] };
  let list = owner ? shared : empty;
  const studio = {
    teamDesignProofs: async () => owner ? [] : [local],
    sharedProofs: vi.fn(async () => list),
    hostedDesignProofs: vi.fn(async () => ({ ...list, canShare: false })),
    hostedDesignProofImage: vi.fn(async () => ({ picture, runId, expiresAt: item.expiresAt })),
    sharedProofImage: vi.fn(async () => ({ picture, runId, expiresAt: item.expiresAt })),
    previewTeamProof: vi.fn(async () => ({ token: 'once', picture, revision, cardTitle: title, expiresAt: item.expiresAt })),
    publishTeamProof: vi.fn(async () => list = shared),
    cancelTeamProof: vi.fn(async () => undefined),
    removeTeamProof: vi.fn(async () => list = empty),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  const putImageData = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(draw ?
    { createImageData: () => ({ data: new Uint8ClampedArray(480 * 300 * 4) }), putImageData } as unknown as CanvasRenderingContext2D : null);
  await act(async () => { root.render(hosted
    ? <TeamDesignProofs hosted scope={{ workspaceId: scope.workspaceId, projectId: scope.projectId }} />
    : <TeamDesignProofs scope={scope} projectName="Testprojekt" />); });
  const click = async (label: string) => {
    await act(async () => { [...node.querySelectorAll('button')].find(button => button.textContent === label)!.click(); });
  };
  return { studio, putImageData, click, node, close: async () => {
    await act(async () => { root.unmount(); });
    node.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  } };
}

it('requires a separate decision for each exact local preview and allows revocation', async () => {
  const f = await render();
  try {
    expect(f.studio.previewTeamProof).not.toHaveBeenCalled();
    await f.click('Bild für Owner prüfen');
    expect(f.studio.previewTeamProof).toHaveBeenCalledWith({ ...scope, runId });
    expect(f.putImageData).toHaveBeenCalledOnce();
    expect(f.node.textContent).toContain('Testprojekt');
    await f.click('Abbrechen');
    expect(f.studio.cancelTeamProof).toHaveBeenCalledWith('once');
    expect(f.studio.publishTeamProof).not.toHaveBeenCalled();
    await f.click('Bild für Owner prüfen');
    await f.click('Dieses Bild mit dem Owner teilen');
    expect(f.studio.publishTeamProof).toHaveBeenCalledWith('once');
    expect(f.node.querySelector('canvas')).toBeNull();
    await f.click('Freigabe aufheben');
    expect(f.studio.removeTeamProof).toHaveBeenCalledWith({ ...scope, runId });
    expect(f.node.textContent).toContain('Noch keine Bilder freigegeben');
  } finally { await f.close(); }
});

it('does not permit sharing if the preview failed to draw', async () => {
  const f = await render(false, false);
  try {
    await f.click('Bild für Owner prüfen');
    expect(f.node.textContent).toContain('nicht anzeigen');
    await f.click('Dieses Bild mit dem Owner teilen');
    expect(f.studio.publishTeamProof).not.toHaveBeenCalled();
  } finally { await f.close(); }
});

it('uses only read-only local owner operations, fetches on demand and hides a revoked capture', async () => {
  const f = await render(true, true, true);
  try {
    expect(f.studio.hostedDesignProofs).toHaveBeenCalledWith({ workspaceId: scope.workspaceId, projectId: scope.projectId });
    expect(f.studio.hostedDesignProofImage).not.toHaveBeenCalled();
    expect(f.node.textContent).toContain(title);
    expect(f.node.textContent).not.toMatch(/Freigabe aufheben|Bild für Owner prüfen|gesperrt/);
    await f.click('Bild ansehen');
    expect(f.studio.hostedDesignProofImage).toHaveBeenCalledWith({ ...scope, runId, revision });
    expect(f.putImageData).toHaveBeenCalledOnce();
    f.studio.hostedDesignProofs.mockRejectedValueOnce(new Error('Zugriff fehlt'));
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(f.node.querySelector('canvas')).toBeNull();
    expect(f.node.textContent).not.toContain(title);
    expect(f.studio.sharedProofs).not.toHaveBeenCalled();
    expect(f.studio.sharedProofImage).not.toHaveBeenCalled();
    expect(f.studio.publishTeamProof).not.toHaveBeenCalled();
  } finally { await f.close(); }
});

it('loads one owner image only upon request and clears it after removal', async () => {
  const f = await render(true);
  try {
    expect(f.studio.sharedProofImage).not.toHaveBeenCalled();
    expect(f.node.textContent).toContain(title);
    await f.click('Bild ansehen');
    expect(f.studio.sharedProofImage).toHaveBeenCalledWith({ ...scope, runId });
    expect(f.putImageData).toHaveBeenCalledOnce();
    await f.click('Freigabe aufheben');
    expect(f.node.querySelector('canvas')).toBeNull();
  } finally { await f.close(); }
});

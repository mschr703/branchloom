// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProfileButton, TopbarProfile, makePortrait } from '../../src/renderer/components/TeamProfile';
import { profileChanged } from '../../src/shared/team-profile';

const scope = { workspaceId: 'w', projectId: 'p', memberId: 'm', expectedMemberId: 'm' };
const initial = { memberId: 'm', displayName: 'Jo', picture: null, revision: 5 };
let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.(); cleanup = undefined;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

async function setup() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const api = {
    teamMemberProfile: vi.fn().mockResolvedValue(initial),
    saveTeamMemberProfile: vi.fn().mockResolvedValue({ ...initial, displayName: 'Sam', revision: 6 }),
  };
  vi.stubGlobal('studio', api);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const oldShow = HTMLDialogElement.prototype.showModal;
  const oldClose = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  cleanup = async () => {
    await act(async () => root.unmount());
    host.remove();
    HTMLDialogElement.prototype.showModal = oldShow;
    HTMLDialogElement.prototype.close = oldClose;
  };
  const saved = vi.fn();
  await act(async () => root.render(<>
    <ProfileButton scope={scope} onSaved={saved} />
    <TopbarProfile {...scope} />
  </>));
  await act(async () => host.querySelector('button')!.click());
  const dialog = document.querySelector<HTMLDialogElement>('.team-profile-dialog')!;
  const update = async (value: string) => {
    const input = dialog.querySelector<HTMLInputElement>('input[autocomplete=nickname]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const save = dialog.querySelector<HTMLButtonElement>('button[type=submit]')!;
  return { api, saved, dialog, update, save };
}

it('keeps the login stable and only writes the explicitly confirmed display profile', async () => {
  const { api, saved, dialog, update, save } = await setup();
  expect(dialog.open).toBe(true);
  expect(document.querySelector('.topbar-profile')?.textContent).toBe('JO');
  expect(save.disabled).toBe(true);
  await update(' Sam ');
  expect(document.querySelector('.topbar-profile')?.textContent).toBe('JO');
  expect(api.saveTeamMemberProfile).not.toHaveBeenCalled();
  await act(async () => save.click());
  expect(api.saveTeamMemberProfile).toHaveBeenCalledExactlyOnceWith({ ...scope,
    change: { expectedRevision: 5, picture: null, displayName: 'Sam' } });
  expect(saved).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.topbar-profile')?.textContent).toBe('SA');
  expect(dialog.isConnected).toBe(false);
});

it('preserves a draft on conflict and does not echo raw service details', async () => {
  const { api, saved, dialog, update, save } = await setup();
  api.saveTeamMemberProfile.mockRejectedValue(Error('internal: ' + profileChanged));
  await update('Kim');
  await act(async () => save.click());
  expect(saved).not.toHaveBeenCalled();
  expect(document.querySelector('.topbar-profile')?.textContent).toBe('JO');
  expect(dialog.querySelector('[role=alert]')!.textContent).toBe(profileChanged);
  expect(dialog.querySelector<HTMLInputElement>('input[autocomplete=nickname]')!.value).toBe('Kim');
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Profil schließen"]')!.click());
  expect(api.saveTeamMemberProfile).toHaveBeenCalledTimes(1);
});

it('omits image metadata, crops the centre and releases the decoded image', async () => {
  const close = vi.fn();
  const bitmap = { width: 300, height: 200, close };
  const read = vi.fn().mockResolvedValue(bitmap);
  vi.stubGlobal('createImageBitmap', read);
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage, fillRect: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(96 * 96 * 4).fill(120) }),
  } as unknown as CanvasRenderingContext2D);
  await expect(makePortrait(new File(['x'], 'image.svg', { type: 'image/svg+xml' }))).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  const result = await makePortrait(new File(['metadata'], 'private.png', { type: 'image/png' }));
  expect(atob(result)).toBe('x'.repeat(96 * 96 * 3));
  expect(drawImage).toHaveBeenCalledWith(bitmap, 50, 0, 200, 200, 0, 0, 96, 96);
  expect(close).toHaveBeenCalledTimes(1);
});

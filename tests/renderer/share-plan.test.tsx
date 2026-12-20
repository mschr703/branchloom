// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TransferPreview, TransferSource } from '../../src/shared/team-plan-transfer';
import { SharePlan } from '../../src/renderer/components/SharePlan';
import { transferChoiceText } from '../../src/renderer/components/transfer-choice-language';
import { accountText } from '../../src/renderer/components/account-language';
import { teamAccessText } from '../../src/renderer/components/team-access-language';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const source: TransferSource = { projectId: 'private-plan', workspaceId: 'studio', expectedMemberId: 'owner' };
const preview: TransferPreview = {
  ...source, previewId: 'preview-1', name: 'Release map', used: 2, limit: 3, previouslyImported: false, localChanged: false,
  git: { head: '0123456789abcdef', remote: true, ahead: 2, changes: 3, files: ['src/panel.ts'] },
  cards: 9, columns: 4, archived: 1, criteria: 7, ideas: 2, nodes: 3, edges: 1, sections: 1, lines: 2, drafts: 4,
  dependencies: 2, excluded: { notes: 3, images: 4, attachments: 1, references: 8, automation: 2 },
  blocked: false, review: [{ title: 'Search', detail: 'Find the open requests' }],
};
const receipt = { id: 'shared-plan', name: 'Team release map', digest: 'digest' };
const de = accountText('de');

function setup(changes: Partial<TransferPreview> = {}) {
  const api = {
    previewTeamTransfer: vi.fn().mockResolvedValue({ ...preview, ...changes }),
    cancelTeamTransfer: vi.fn().mockResolvedValue(undefined),
    confirmTeamTransfer: vi.fn().mockResolvedValue(receipt),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  const busy = vi.fn(), onOpen = vi.fn(), onStopped = vi.fn();
  const render = (identity = source, lang: LanguagePreference = 'de') => act(async () => {
    root.render(<UiLanguageContext.Provider value={lang}>
      <SharePlan team={{ workspaceId: identity.workspaceId, memberId: identity.expectedMemberId, role: 'owner',
        workspaceName: 'North Studio', source: 'personal', displayName: 'Alex', projects: [] }}
        project={{ id: identity.projectId, name: preview.name, path: '/drafts/release' }}
        busy={busy} onOpen={onOpen} onStopped={onStopped} />
    </UiLanguageContext.Provider>);
  });
  const button = () => host.querySelector<HTMLButtonElement>('.primary-button')!;
  const click = (element: HTMLElement) => act(async () => { element.click(); });
  const alert = () => host.querySelector('[role="alert"]')?.textContent;
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  return { api, host, render, busy, onOpen, onStopped, button, click, alert };
}

const choices: NonNullable<TransferPreview['choices']> = [
  { id: 'idea', kind: 'idea', title: 'Reviewed idea', selected: false },
  { id: 'draft', kind: 'node', title: 'Optional box', selected: false },
  { id: 'edge', kind: 'edge', title: 'Visible edge', selected: false, requires: ['draft'], endpoints: ['Optional box','Accepted'] },
  { id: 'private', kind: 'node', title: '', selected: false, withheld: true },
  { id: 'placeholder', kind: 'node', title: '', selected: false, attachment: true },
];

async function expandChoices(host: HTMLElement) {
  const panel = host.querySelector<HTMLDetailsElement>('.transfer-choices details')!;
  await act(async () => { panel.open = true; panel.dispatchEvent(new Event('toggle')); });
  return [...host.querySelectorAll<HTMLInputElement>('.transfer-choice-list input')];
}

it.each(LANGUAGE_OPTIONS)('requires a new review after selecting a private sketch in $value', async ({ value }) => {
  const { host, api, render, click, button } = setup({ choices });
  const t = transferChoiceText(value);
  await render(source, value);
  expect(host.textContent).toContain(t('title'));
  expect(host.textContent).not.toContain('Optional box');
  const fields = await expandChoices(host);
  expect(fields).toHaveLength(5);
  expect(fields.every(item => !item.checked)).toBe(true);
  expect(fields[2]!.disabled).toBe(true);
  expect(fields[3]!.disabled).toBe(true);
  expect(host.textContent).toContain(t('placeholder'));
  await click(fields[1]!);
  expect(fields[2]!.disabled).toBe(false);
  await click(fields[2]!);
  expect(button().disabled).toBe(true);
  expect(host.textContent).not.toContain('Find the open requests');
  expect(api.previewTeamTransfer).toHaveBeenCalledTimes(1);
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
  await click(fields[1]!);
  expect(fields[2]!.checked).toBe(false);
  expect(fields[2]!.disabled).toBe(true);
  expect(button().disabled).toBe(false);
  await click(fields[0]!);
  api.previewTeamTransfer.mockResolvedValueOnce({ ...preview, previewId: 'updated',
    choices: choices.map(item => ({ ...item, selected: item.id === 'idea' })),
    review: [{ title: 'Reviewed idea', detail: 'The exact selected text' }] });
  await click([...host.querySelectorAll('button')].find(item => item.textContent === t('check'))!);
  expect(api.previewTeamTransfer).toHaveBeenLastCalledWith({ ...source, includeIds: ['idea'] });
  expect(host.textContent).toContain('The exact selected text');
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
  await click(button());
  expect(api.confirmTeamTransfer).toHaveBeenCalledExactlyOnceWith({
    ...source, previewId: 'updated', confirmed: true, retainLocalChanges: false,
  });
});

it('does not let a pending request pick other entries or carry its choices to another team', async () => {
  const { api, host, render } = setup({ choices: choices.map(item => ({ ...item, selected: item.id === 'idea' })), canCancel: true });
  await render();
  const inputs = await expandChoices(host);
  expect(inputs[0]!.checked).toBe(true);
  expect(inputs.every(field => field.disabled)).toBe(true);
  const target = { ...source, workspaceId: 'next', expectedMemberId: 'other' };
  api.previewTeamTransfer.mockResolvedValueOnce({ ...preview, ...target, previewId: 'different', choices });
  await render(target);
  expect(api.previewTeamTransfer).toHaveBeenLastCalledWith(target);
  expect((await expandChoices(host)).every(field => !field.checked)).toBe(true);
});

it.each(LANGUAGE_OPTIONS)('reviews the local plan, omissions and Git status before sharing in $value', async ({ value }) => {
  const { host, api, render, button, onOpen, busy } = setup();
  const t = accountText(value);
  await render(source, value);
  expect(api.previewTeamTransfer).toHaveBeenCalledExactlyOnceWith(source);
  expect(host.textContent).toContain('North Studio');
  expect(host.textContent).toContain('2 / 3');
  expect(host.textContent).toContain('Find the open requests');
  expect(host.textContent).toContain('Whiteboard · ' + t('elements') + '6');
  expect(host.textContent).toContain(t('refs') + '8');
  expect(host.textContent).toContain(t('notes') + '3');
  expect(host.textContent).toContain(t('privateMore'));
  expect(host.textContent).toContain(t('gitOnly'));
  expect(host.textContent).toContain('0123456789');
  expect(host.textContent).toContain('src/panel.ts');
  expect(button().textContent).toBe(t('confirmTransfer'));
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
  expect(onOpen).not.toHaveBeenCalled();
  expect(busy).not.toHaveBeenCalled();
});

const workflow = { templates: 3, order: [{ first: 'Milestone · #a1a1a1', next: 'Review · #b2b2b2' }] };

it.each(LANGUAGE_OPTIONS)('shows local workflow order and private templates without sending preview fields in $value', async ({ value }) => {
  const { host, api, render, click, button } = setup({ workflow });
  const t = accountText(value);
  await render(source, value);
  expect(host.textContent).toContain(t('workflowOrder'));
  expect(host.textContent).toContain('Milestone · #a1a1a1 → Review · #b2b2b2');
  expect(host.textContent).toContain(t('workflowGates'));
  expect(host.textContent).toContain(t('localTemplates') + '3');
  expect(host.textContent).not.toContain(t('checkOrder'));
  await click(button());
  expect(api.confirmTeamTransfer).toHaveBeenCalledExactlyOnceWith({
    ...source, previewId: preview.previewId, confirmed: true, retainLocalChanges: false,
  });
});

it('warns before recovering an earlier plan with different dependencies', async () => {
  const visible = setup({ workflow, previouslyImported: true, localChanged: true });
  await visible.render();
  expect(visible.host.textContent).toContain(de('checkOrder'));
  expect(visible.host.textContent).not.toContain(de('workflowGates'));
  expect(visible.button().disabled).toBe(true);
});

it('never reveals blocked order labels', async () => {
  const blocked = setup({ workflow, blocked: true });
  await blocked.render();
  expect(blocked.host.textContent).not.toContain('Milestone');
  expect(blocked.host.textContent).not.toContain(de('workflowOrder'));
});

it('confirms only the reviewed identity and preview once, then opens the returned team project', async () => {
  const { api, render, button, busy, onOpen } = setup();
  let resolve!: (value: typeof receipt) => void;
  api.confirmTeamTransfer.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await render();
  await act(async () => { button().click(); button().click(); });
  expect(busy.mock.calls).toEqual([[true]]);
  expect(api.confirmTeamTransfer).toHaveBeenCalledExactlyOnceWith({
    ...source, previewId: preview.previewId, confirmed: true, retainLocalChanges: false,
  });
  expect(onOpen).not.toHaveBeenCalled();
  await act(async () => resolve(receipt));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith({ workspaceId: source.workspaceId, workspaceName: 'North Studio',
    projectId: receipt.id, projectName: receipt.name, expectedMemberId: source.expectedMemberId }, false);
  expect(busy.mock.calls).toEqual([[true], [false]]);
});

it.each([true,false])('can stop a pending transfer at capacity without resending the plan, edited=%s', async edited => {
  const { host, api, onStopped, render, button, click } = setup({ canCancel: true, pendingChanges: edited, used: 3 });
  await render();
  expect(host.textContent).toContain(edited ? de('edited') : de('notConfirmed'));
  expect(host.textContent).toContain('/drafts/release');
  expect(button().disabled).toBe(true);
  await click(host.querySelector<HTMLButtonElement>('.secondary-button')!);
  expect(api.cancelTeamTransfer).toHaveBeenCalledExactlyOnceWith({ ...source, previewId: preview.previewId, confirmed: true });
  expect(onStopped).toHaveBeenCalledOnce();
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
});

it('keeps new transfers disabled when there is no project slot left', async () => {
  const { api, render, alert, button, click } = setup({ used: preview.limit });
  await render();
  expect(alert()).toBe(de('full'));
  expect(button().disabled).toBe(true);
  await click(button());
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
});

it('withholds blocked review text and points to the affected item without confirming', async () => {
  const { api, render, alert, button, host, click } = setup({ blocked: true, blockedAt: { area: 'card', index: 4 } });
  await render();
  expect(alert()).toContain(de('secret'));
  expect(alert()).toContain(de('cards') + ' · 4');
  expect(host.textContent).not.toContain(preview.review[0]!.detail);
  expect(button().disabled).toBe(true);
  await click(button());
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
});

it('explains why a confirmed import with newly blocked local content cannot be opened', async () => {
  const { api, render, alert, button, host, click } = setup({ previouslyImported: true, localChanged: true, blocked: true });
  await render();
  expect(alert()).toContain(de('secret'));
  expect(host.textContent).not.toContain(preview.review[0]!.detail);
  expect(button().disabled).toBe(true);
  await click(button());
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
});

it('allows recovery at capacity only after explicitly retaining later local changes', async () => {
  const { api, render, button, host, click, alert } = setup({ previouslyImported: true, localChanged: true, used: 3 });
  await render();
  expect(alert()).toBeUndefined();
  expect(host.textContent).toContain(de('receipt'));
  expect(button().textContent).toBe(de('open'));
  expect(button().disabled).toBe(true);
  await click(host.querySelector('input[type="checkbox"]')!);
  expect(button().disabled).toBe(false);
  await click(button());
  expect(api.confirmTeamTransfer).toHaveBeenCalledExactlyOnceWith({
    ...source, previewId: preview.previewId, confirmed: true, retainLocalChanges: true,
  });
});

it.each(['projectId', 'workspaceId', 'expectedMemberId'] as const)('rejects a preview for a different %s', async field => {
  const { api, render, alert, host, button } = setup({ [field]: 'wrong' });
  await render();
  expect(alert()).toBeTruthy();
  expect(host.textContent).not.toContain(preview.review[0]!.detail);
  expect(button()).toBeNull();
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
});

it('ignores a late response from a previous membership and confirms only the new preview', async () => {
  const { api, render, button, host, click } = setup();
  const next = { ...source, expectedMemberId: 'replacement' };
  let resolve!: (result: TransferPreview) => void;
  api.previewTeamTransfer.mockReturnValueOnce(new Promise(done => { resolve = done; }))
    .mockResolvedValueOnce({ ...preview, ...next, name: 'Current plan', previewId: 'preview-2' });
  await render();
  expect(button()).toBeNull();
  await render(next);
  await act(async () => resolve(preview));
  expect(host.textContent).toContain('Current plan');
  expect(host.textContent).not.toContain(preview.name);
  await click(button());
  expect(api.confirmTeamTransfer).toHaveBeenCalledExactlyOnceWith({
    ...next, previewId: 'preview-2', confirmed: true, retainLocalChanges: false,
  });
});

it.each([
  ['CLOUD_UPDATE', 'unsupported'], ['PLAN_PENDING', 'pending'], ['PLAN_ACTIVE', 'busy'], ['CLOUD_FULL', 'full'],
] as const)('keeps the project local on %s and allows a new preview', async (code, key) => {
  const { api, render, alert, host, click, button } = setup();
  api.previewTeamTransfer.mockRejectedValueOnce(new Error('internal detail ' + code));
  await render();
  expect(alert()).toBe(de(key));
  expect(host.textContent).not.toContain('internal detail');
  expect(button()).toBeNull();
  const retry = host.querySelector('button')!;
  expect(retry.textContent).toBe(teamAccessText.de.retry);
  await click(retry);
  expect(api.previewTeamTransfer).toHaveBeenCalledTimes(2);
  expect(button().disabled).toBe(false);
  expect(api.confirmTeamTransfer).not.toHaveBeenCalled();
});

it('requires a new review after the local plan changes during confirmation', async () => {
  const { api, render, alert, host, click, button, busy, onOpen } = setup();
  api.confirmTeamTransfer.mockRejectedValueOnce(new Error('PLAN_CHANGED'));
  await render();
  await click(button());
  expect(alert()).toBe(de('updated'));
  expect(onOpen).not.toHaveBeenCalled();
  expect(busy).toHaveBeenLastCalledWith(false);
  api.previewTeamTransfer.mockResolvedValueOnce({ ...preview, previewId: 'revised' });
  await click(host.querySelector('button')!);
  expect(api.confirmTeamTransfer).toHaveBeenCalledTimes(1);
  await click(button());
  expect(api.confirmTeamTransfer).toHaveBeenLastCalledWith(expect.objectContaining({ previewId: 'revised' }));
  expect(onOpen).toHaveBeenCalledOnce();
});

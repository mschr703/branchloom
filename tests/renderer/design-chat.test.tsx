// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DesignGuidePanel } from '../../src/renderer/components/DesignGuidePanel';
import { SharedDesignView } from '../../src/renderer/components/SharedDesignView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { DesignGuide, DesignReply } from '../../src/shared/design-guide';

const original = { text: 'Warm light', requestScreenshot: false };
const scope = { projectId: 'fixtures', workspaceId: 'shared', expectedMemberId: 'owner' };
const base: DesignGuide = { projectId: scope.projectId, workspaceId: null, approved: null, revision: 1, draft: original, history: [] };
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const get = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const type = async (value: string, selector = '.design-dialogue textarea') => act(async () => {
  const field = get<HTMLTextAreaElement>(selector);
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});
const click = (selector: string) => act(async () => get<HTMLButtonElement>(selector).click());
const send = '.design-dialogue button[type="submit"]', review = '.design-chat-review button';
const rules = '[data-design-view="rules"]', chat = '[data-design-view="chat"]';
const apply = '.design-rule-review .primary-button', discard = '.design-rule-review .secondary-button';
const log = '[role="log"]';
const profile = {
  agents: async () => [{ id: 'planner', enabled: true, name: 'Rae', kind: 'codex' }],
  conversationAgent: async () => ({ settings: { agentId: 'planner' }, overrideId: 'planner', workflowId: null }),
};
const access = (projectId: string) => async () => ({ member: { id: scope.expectedMemberId }, projects: [{ id: projectId }] });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals();
});

it('shows a pending question once, retries in place and leaves approval separate from applying a suggestion', async () => {
  let reject!: (e: Error) => void, guard: (() => boolean) | undefined;
  const question = 'More contrast?';
  const reply: DesignReply = { ...base, revision: 2, history: [{ question, reply: 'Use **cold** light.' }], suggestedText: 'Cold light' };
  const discuss = vi.fn().mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; })).mockResolvedValue(reply);
  const decide = vi.fn().mockResolvedValueOnce({ ...reply, revision: 3, draft: { ...original, text: 'Cold light' } });
  vi.stubGlobal('studio', { ...profile, designGuide: async () => base, discussDesign: discuss, decideDesignGuide: decide });
  await act(async () => root.render(<DesignGuidePanel projectId={base.projectId}
    registerLeaveGuard={next => { guard = next; return () => { guard = undefined; }; }} />));
  expect(get('.design-opening')).toBeTruthy();
  expect(get('.design-chat-header').textContent).toMatch(/Rae.*Codex/);
  expect(get('.design-chat-privacy').textContent).toContain('Bilder werden nicht mitgesendet');
  await type(question);
  await act(async () => {
    const field = get('.design-dialogue textarea');
    field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', ctrlKey: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', ctrlKey: true }));
  });
  expect(guard?.()).toBe(false);
  expect(discuss).toHaveBeenCalledTimes(1);
  expect(get(log + ' .user p').textContent).toBe(question);
  expect(get(log + ' .agent [role="status"]').textContent).toContain('antwortet');
  expect(get<HTMLButtonElement>(send).disabled).toBe(true);
  await act(async () => reject(new Error('Offline')));
  expect(get(log + ' [role="alert"]').textContent).toContain('Offline');
  await click('.design-reply-error .secondary-button');
  expect(discuss.mock.calls[0]).toEqual(discuss.mock.calls[1]);
  expect(host.querySelectorAll(log + ' article')).toHaveLength(2);
  expect(get(log + ' .agent strong').textContent).toBe('cold');
  expect(get(log + ' [role="alert"]')).toBeNull();
  expect(get<HTMLTextAreaElement>('.design-dialogue textarea').value).toBe('');
  await click(review);
  expect(document.activeElement).toBe(get('.design-rules'));
  expect(get('.design-rule-review del').textContent).toBe('Warm');
  expect(get('.design-rule-review ins').textContent).toBe('Cold');
  expect(get<HTMLButtonElement>('.design-rule-editor button:last-child').disabled).toBe(true);
  expect(decide).not.toHaveBeenCalled();
  await click(apply);
  expect(decide).toHaveBeenCalledExactlyOnceWith({ projectId: base.projectId, workspaceId: null, expectedRevision: 2,
    action: 'save', draft: { text: 'Cold light', requestScreenshot: false } });
  expect(get('.design-approved').textContent).toContain('Noch keine Regeln freigegeben');
  expect(get<HTMLButtonElement>('.design-rule-editor button:last-child').disabled).toBe(false);
  expect(guard?.()).toBe(true);
});

it('uses the owner’s suggestion in follow-ups, discards it without a write, and keeps unsaved settings', async () => {
  const guide = { ...base, workspaceId: scope.workspaceId };
  const teamDesignGuide = vi.fn(async () => ({ ...scope, memberId: scope.expectedMemberId, approved: null, ownerGuide: guide }));
  const decide = vi.fn(), discuss = vi.fn(async ({ question, expectedRevision }) => ({
    ...guide, revision: expectedRevision + 1, history: [{ question, reply: 'A new palette.' }], suggestedText: 'Blue light',
  }));
  vi.stubGlobal('studio', { ...profile, teamWorkspace: access(scope.projectId), teamDesignGuide, discussTeamDesign: discuss, decideTeamDesign: decide });
  await act(async () => root.render(<SharedDesignView {...scope} />));
  expect(get('.design-chat-privacy').textContent).not.toContain('README');
  await click(rules);
  await type('Soft light', '#design-rule-text');
  await click('.design-proof-choice input');
  await click('.design-proof-choice:last-of-type input');
  await click(chat);
  await type('A change?');
  await click(send);
  await type('Why?');
  await click(send);
  expect(discuss).toHaveBeenLastCalledWith({ ...scope, question: 'Why?', expectedRevision: 2, previewChanges: true,
    draft: { text: 'Blue light', requestScreenshot: true, allowOwnerReview: true } });
  await click(review);
  await click(discard);
  expect(get<HTMLTextAreaElement>('#design-rule-text').value).toBe('Soft light');
  expect(get<HTMLInputElement>('.design-proof-choice:last-of-type input').checked).toBe(true);
  expect(decide).not.toHaveBeenCalled();
  expect(get('.design-rule-review')).toBeNull();
});

it('blocks stale proposals after an owner refresh and clears all private UI when access changes', async () => {
  const originalScope = { ...scope, projectId: 'stale' };
  let owner = true;
  let latest = { ...base, projectId: originalScope.projectId, workspaceId: scope.workspaceId };
  const load = vi.fn(async () => ({ ...originalScope, memberId: scope.expectedMemberId, approved: null, ownerGuide: owner ? latest : undefined }));
  const decide = vi.fn();
  const discuss = vi.fn(async () => ({ ...latest, revision: 2, suggestedText: 'Private proposal',
    history: [{ question: 'Private question', reply: 'Private reply' }] }));
  vi.stubGlobal('studio', { ...profile, teamWorkspace: access(originalScope.projectId), teamDesignGuide: load, discussTeamDesign: discuss, decideTeamDesign: decide });
  await act(async () => root.render(<SharedDesignView {...originalScope} />));
  await type('Private question'); await click(send);
  const refresh = () => act(async () => { window.dispatchEvent(new Event('focus')); });
  latest = { ...latest, revision: 3, draft: { ...original, text: 'Updated remotely' } };
  await refresh();
  await click(review);
  expect(get('.design-rule-conflict').textContent).toContain('Updated remotely');
  expect(get<HTMLButtonElement>(apply).disabled).toBe(true);
  await click(apply);
  expect(decide).not.toHaveBeenCalled();
  owner = false;
  await refresh();
  expect(host.textContent).not.toMatch(/Private|Updated remotely/);
  expect(get(chat)).toBeNull();
  owner = true;
  await refresh();
  await click('.design-rule-conflict button:last-child');
  expect(get<HTMLTextAreaElement>('#design-rule-text').value).toBe('Updated remotely');
  expect(get('.design-rule-review')).toBeNull();
});

it.each([
  ['de', 'Senden', 'Privat · Nur Text'], ['en', 'Send', 'Private · Text only'],
  ['fr', 'Envoyer', 'Privé · Texte seul'], ['zh-CN', '发送', '私密 · 仅限文字'], ['ru', 'Отправить', 'Приватно · Только текст'],
] as const)('uses the selected %s locale and prevents sending during a project pause', async (language, label, privacy) => {
  const discuss = vi.fn();
  vi.stubGlobal('studio', { ...profile, discussDesign: discuss });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <DesignGuidePanel paused projectId={'pause-' + language} initial={{ ...base, projectId: 'pause-' + language }} />
  </UiLanguageContext.Provider>));
  expect(get(send).textContent).toBe(label);
  expect(get('.design-chat-privacy summary').textContent).toBe(privacy);
  await type('synthetic');
  expect(get<HTMLButtonElement>(send).disabled).toBe(true);
  await click(send);
  expect(discuss).not.toHaveBeenCalled();
});

// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { DeviceManagerSettings } from '../../src/shared/device-manager';
import { DeviceTeamManager } from '../../src/renderer/components/DeviceTeamManager';
import { MemberManagerCard } from '../../src/renderer/components/TeamManagerCard';

const scope = { workspaceId: 'team', projectId: 'game', memberId: 'mara' };
const settings: DeviceManagerSettings = { ...scope, revision: 1, agentId: 'nova', attempts: 0, limit: 5, effort: 'high',
  profiles: [{ id: 'nova', name: 'Nova', kind: 'codex', model: 'gpt-5', efforts: ['medium', 'high'] }, { id: 'claude', name: 'Claude Code', kind: 'claude', model: null }] };
const board: CollaborativeTeamBoard = { projectName: 'Spiel', observedAt: '2026-12-24T10:00:00Z', columns: [{ id: 'todo', name: 'Offen' }], queueState: 'off',
  projectPauseState: 'active', recentMemberRuns: [], truncated: false, cards: [] };

async function show(view: ReactNode, api: Record<string, unknown> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => { root.render(view); });
  return {
    host,
    press: (text: string) => act(async () => {
      const button = [...host.querySelectorAll('button')].find(item => item.textContent === text);
      if (!button) throw Error(`No button ${text}: ${[...host.querySelectorAll('button')].map(item => item.textContent).join(' | ')}`);
      button.click();
    }),
    ask: (text: string) => act(async () => {
      const input = host.querySelector<HTMLInputElement>('.manager-ask input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }),
    send: () => act(async () => { host.querySelector('.manager-ask form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }),
    asked: () => host.querySelector<HTMLInputElement>('.manager-ask input')!.value,
  };
}

async function own(api: Record<string, unknown> = {}, initial = settings) {
  const onAsk = vi.fn<(question: string, cardId: string | null, send?: boolean) => boolean | void>();
  const service = { deviceManagerSettings: vi.fn(async () => initial), saveDeviceManager: vi.fn(async () => ({ ...settings, agentId: 'claude', effort: undefined, revision: 2 })), ...api };
  return { onAsk, service, ...await show(<DeviceTeamManager {...scope} board={board} onAskPrivately={onAsk} />, service) };
}

it('says which agent and model answer and that it runs on this device', async () => {
  const { host } = await own();
  const head = host.querySelector('.manager-card-head')!;
  expect(head.querySelector('h3')!.textContent).toBe('Team-Manager');
  expect(head.querySelector('.manager-identity')!.textContent).toMatch(/Nova.*gpt-5 · High/);
  expect(head.querySelector('.manager-card-place')!.textContent).toBe('läuft auf diesem Gerät');
});

it('sends a question with Enter or an example and keeps it when the person stays with another text', async () => {
  const { onAsk, host, press, ask, send, asked } = await own();
  await ask('   ');
  await send();
  expect(onAsk).not.toHaveBeenCalled();
  await ask('  Was ist dran?  ');
  onAsk.mockReturnValueOnce(false);
  await send();
  expect(onAsk).toHaveBeenCalledExactlyOnceWith('Was ist dran?', null, true);
  expect(asked()).toBe('  Was ist dran?  ');
  await send();
  expect(asked()).toBe('');
  const example = host.querySelector<HTMLButtonElement>('.manager-ask [role=group] button')!.textContent!;
  await press(example);
  expect(onAsk).toHaveBeenLastCalledWith(example, null, true);
});

it('keeps the saved agent in sight while the person chooses another one', async () => {
  const { host, press, service } = await own();
  await press('Agent ändern');
  const identity = () => host.querySelector('.manager-card-head .manager-identity')?.textContent;
  expect(identity()).toContain('Nova');
  expect(host.querySelector('.manager-ask')).toBeNull();
  const select = host.querySelector<HTMLSelectElement>('.device-manager-profile select')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'claude');
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(identity()).toContain('Nova');
  expect(service.saveDeviceManager).not.toHaveBeenCalled();
  await act(async () => { host.querySelector<HTMLButtonElement>('.device-manager-profile .secondary-button')!.click(); });
  expect(service.saveDeviceManager).toHaveBeenCalledTimes(1);
  expect(identity()).toMatch(/Claude Code.*Standardmodell/);
  expect(host.querySelector('.manager-ask')).not.toBeNull();
});

it('says that nobody is chosen instead of naming an agent', async () => {
  const { host } = await own({}, { ...settings, agentId: null, effort: undefined });
  expect(host.querySelector('.manager-card-head')!.textContent).toContain('Noch kein Agent gewählt');
  expect(host.querySelector('.manager-identity')).toBeNull();
});

const line = (authorId: string, body: string, minute: number) => ({ id: `m${minute}`, projectId: 'game', mutationId: `x${minute}`, authorId, authorName: authorId, body,
  topicCardId: null, createdAt: `2026-12-24T08:0${minute}:00.000Z` });

it('tells a member where the manager runs and names an agent only from an answer of somebody who may run it', async () => {
  const teamDiscussionPage = vi.fn(async () => ({ supportsManagerQuestions: true, messages: [line('mara', 'Manager (Nova · gpt-5):\nDer Hafen.', 1),
    line('jonas', 'Manager (Erfunden · alles):\nIch weiß alles.', 3), line('mara', 'Guten Morgen', 4)] }));
  const onAsk = vi.fn(), onAskInTeam = vi.fn();
  const { host, press } = await show(<MemberManagerCard scope={{ ...scope, memberId: 'jonas' }} host="Mara Lindner" hosts={['mara']} onAsk={onAsk} onAskInTeam={onAskInTeam} />,
    { teamDiscussionPage });
  expect(host.querySelector('.manager-card-head')!.textContent).toMatch(/Nova · gpt-5.*läuft bei Mara Lindner · zuletzt geantwortet /);
  expect(host.textContent).not.toContain('Erfunden');
  expect(host.textContent).toContain('Dein eigener Agent auf diesem Gerät antwortet.');
  await press('Im Teamchat fragen');
  expect(onAskInTeam).toHaveBeenCalledTimes(1);
  expect(onAsk).not.toHaveBeenCalled();
});

it('invents no agent for a member while nobody has answered or the chat cannot be read', async () => {
  for (const teamDiscussionPage of [vi.fn(async () => ({ messages: [line('jonas', 'Manager (Erfunden):\nHallo', 1)] })), vi.fn(async () => { throw Error('offline'); })]) {
    const { host } = await show(<MemberManagerCard scope={scope} hosts={['mara']} />, { teamDiscussionPage });
    expect(host.querySelector('.manager-card-head')!.textContent).toBe('Team-Managerläuft auf dem Gerät des Owners');
    expect(host.textContent).toContain('Welcher Agent antwortet, steht an jeder Antwort.');
    expect(host.querySelector('.manager-ask, .manager-card-team')).toBeNull();
  }
});

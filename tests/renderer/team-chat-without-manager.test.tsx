// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { TeamManagerSettings } from '../../src/main/team-manager-settings';
import type { AgentPreset, WorkflowAgentSettings } from '../../src/shared/types';

const workspaceId = 'workspace', projectId = 'project';
const people = [{ id: 'mara', displayName: 'Mara Lindner', role: 'owner' }, { id: 'jonas', displayName: 'Jonas Weber', role: 'member' }];
const unset: TeamManagerSettings = { workspaceId, agentId: null, agentName: null, repliesSupported: true, memberQuestionsEnabled: false,
  model: null, effort: null, initiative: 'attentive', revision: 0, updatedAt: null };
const nora: TeamManagerSettings = { ...unset, agentId: 'codex', agentName: 'Nora', agentKind: 'codex', agentEnabled: true, memberQuestionsEnabled: true, revision: 1 };
const claude: AgentPreset = { id: 'claude', name: 'Claude Code', kind: 'claude', command: 'claude', args: [], model: null, enabled: true };
const codex: AgentPreset = { ...claude, id: 'codex', name: 'Codex CLI', kind: 'codex', command: 'codex' };
const setManager = 'Team-Manager festlegen';

const previousStudio = window.studio;
const dialogMethods = ['showModal', 'close'] as const;
const previousDialog = dialogMethods.map(name => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name));
let finish: (() => Promise<void>) | undefined;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  // The test environment has no modal dialogs.
  dialogMethods.forEach(name => Object.defineProperty(HTMLDialogElement.prototype, name, { configurable: true, value: vi.fn() }));
});
afterEach(async () => {
  await finish?.(); finish = undefined;
  Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio });
  dialogMethods.forEach((name, index) => {
    const before = previousDialog[index];
    if (before) Object.defineProperty(HTMLDialogElement.prototype, name, before);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  });
});

/** A team that runs on the device of its owner. */
async function chat({ settings = {}, who = 'owner', planning = true, language = 'de', own = { agentId: null, model: null, effort: null }, agents = [codex, claude], members = people }:
  { settings?: Partial<TeamManagerSettings>; who?: 'owner' | 'owner elsewhere' | 'member'; planning?: boolean; language?: LanguagePreference;
    own?: WorkflowAgentSettings; agents?: AgentPreset[]; members?: typeof people } = {}) {
  let current: TeamManagerSettings = { ...unset, ...settings };
  const service = {
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]), listTeamTopicMutes: vi.fn().mockResolvedValue([]),
    listTeamManagerReplies: vi.fn().mockResolvedValue([]), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [] }),
    teamDiscussionPage: vi.fn(async () => ({ messages: [], supportsManagerQuestions: false })),
    teamProjectMembers: vi.fn().mockResolvedValue(members),
    teamManagerSettings: vi.fn(async () => current), agents: vi.fn().mockResolvedValue(agents), codexModels: vi.fn().mockResolvedValue([]),
    workflowAgentSettings: vi.fn().mockResolvedValue(own), requestTeamManagerReply: vi.fn(), postTeamProjectMessage: vi.fn(),
    saveTeamManagerSettings: vi.fn(async ({ agentId, model, effort }: TeamManagerSettings) => {
      const agent = agents.find(item => item.id === agentId);
      return current = { ...current, agentId, agentName: agent?.name ?? null, agentKind: agent?.kind, agentEnabled: true, model, effort, revision: current.revision + 1 };
    }),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: service });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  finish = async () => { await act(async () => { root.unmount(); }); host.remove(); };
  const owner = who !== 'member';
  await act(async () => { root.render(<UiLanguageContext.Provider value={language}><TeamProjectDiscussion workspaceId={workspaceId} projectId={projectId}
    memberId={owner ? 'mara' : 'jonas'} canPost canPropose={planning} canUseDescriptions={owner} canAskManager={owner} localOwner={who === 'owner'} active /></UiLanguageContext.Provider>); });
  const field = () => host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
  const button = (text: string, within: ParentNode = host) => [...within.querySelectorAll('button')].find(item => item.textContent === text);
  return {
    host, service, field, button,
    dialog: () => host.querySelector<HTMLDialogElement>('.team-manager-dialog'),
    press: (text: string, within?: ParentNode) => act(async () => { button(text, within)!.click(); }),
    write: (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), value);
      field().setSelectionRange(value.length, value.length);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    }),
    empty: () => host.querySelector('.team-discussion-empty')!.textContent,
    note: () => host.querySelector('.team-mention-list [role=option] small')?.textContent,
    hint: () => host.querySelector<HTMLElement>('.team-discussion-compose .team-manager-privacy[role=status]')!,
  };
}

const lines = [
  { why: 'none is set', settings: {}, note: 'noch nicht festgelegt', hint: 'Mara Lindner hat noch keinen Team-Manager festgelegt.' },
  { why: 'it is switched off', settings: { ...nora, agentEnabled: false }, note: 'ausgeschaltet', hint: 'Der Team-Manager Nora ist ausgeschaltet.' },
  { why: 'members may not ask', settings: { ...nora, memberQuestionsEnabled: false }, note: 'antwortet dir hier nicht',
    hint: 'Der Team-Owner hat Fragen von Mitgliedern nicht freigegeben.' },
  { why: 'its program cannot answer', settings: { ...nora, agentKind: 'gemini' as const }, note: 'antwortet dir hier nicht',
    hint: 'Nora (Gemini CLI) kann das hier noch nicht übernehmen. Bisher geht es nur mit Codex CLI und Claude Code.' },
];

describe('a team chat whose manager cannot answer', () => {
  it.each(lines)('promises a member nothing and names the reason while $why', async ({ settings, note, hint }) => {
    const view = await chat({ who: 'member', settings });
    expect(view.empty()).toContain('Mit @ sprichst du jemanden direkt an.');
    expect(view.empty()).not.toContain('@Manager');
    await view.write('@');
    expect(view.note()).toBe(note);
    await view.write('@Manager Was ist als Nächstes dran?');
    expect(view.hint().textContent).toBe(hint + ' Deine Nachricht geht trotzdem ans Team.');
    expect(view.button(setManager)).toBeUndefined();
    expect(view.button('Senden')!.disabled).toBe(false);
  });

  it('tells a member without the right to plan why the manager stays silent', async () => {
    const view = await chat({ who: 'member', planning: false, settings: nora });
    expect(view.empty()).not.toContain('@Manager');
    await view.write('@Manager Was ist als Nächstes dran?');
    expect(view.hint().textContent).toBe('Den Team-Manager fragen nur Mitglieder mit Planungsrecht. Deine Nachricht geht trotzdem ans Team.');
  });

  it('names the owner in general while the list of members is missing', async () => {
    const view = await chat({ who: 'member', members: [] });
    await view.write('@Manager Hallo?');
    expect(view.hint().textContent).toBe('Der Team-Owner hat noch keinen Team-Manager festgelegt. Deine Nachricht geht trotzdem ans Team.');
  });

  it('sends an owner on another device to the device with the team server', async () => {
    const view = await chat({ who: 'owner elsewhere' });
    await view.write('@Manager Hallo?');
    expect(view.hint().textContent).toBe('Noch kein Team-Manager gewählt. Wähle ihn auf dem Gerät mit dem Teamserver. Deine Nachricht geht trotzdem ans Team.');
    expect(view.button(setManager)).toBeUndefined();
  });

  it('keeps the promise where the manager does answer', async () => {
    const view = await chat({ who: 'member', settings: nora });
    expect(view.empty()).toContain('Mit @Manager fragst du den Manager.');
    await view.write('@');
    expect(view.note()).toBe('antwortet im Chat');
    await view.write('@Manager Was ist als Nächstes dran?');
    expect(view.hint().textContent).toBe('Der Manager antwortet hier im Chat, für alle sichtbar.');
  });

  it('does not call an answer visible to everyone that rests on card descriptions', async () => {
    const view = await chat({ settings: { ...nora, descriptionsSupported: true } });
    await view.write('@Manager Was ist als Nächstes dran?');
    expect(view.hint().textContent).toBe('Der Manager antwortet hier im Chat.');
    await act(async () => { view.host.querySelector<HTMLInputElement>('.team-manager-describe input')!.click(); });
    expect(view.hint().textContent).toBe('Der Manager antwortet hier im Chat, für alle sichtbar.');
  });

  it.each([['en', 'Mara Lindner has not set a team manager yet. Your message still goes to the team.'],
    ['fr', 'Mara Lindner n’a pas encore défini de gestionnaire d’équipe. Votre message part quand même à l’équipe.'],
    ['zh-CN', 'Mara Lindner 尚未设置团队管理器。 你的消息仍会发送给团队。'],
    ['ru', 'Mara Lindner: менеджер команды ещё не назначен. Ваше сообщение всё равно уйдёт команде.']] as const)('says it in %s', async (language, text) => {
    const view = await chat({ who: 'member', language });
    await view.write('@Manager Hallo?');
    expect(view.hint().textContent).toBe(text);
  });
});

describe('an owner whose team has no manager yet', () => {
  it('sees what the button is for and gets it again right under the question', async () => {
    const view = await chat();
    expect(view.host.querySelector('.team-manager-configure')!.textContent).toBe(setManager);
    expect(view.empty()).not.toContain('@Manager');
    await view.write('@Manager Was ist als Nächstes dran?');
    expect(view.hint().textContent).toBe(`Noch kein Team-Manager gewählt. Deine Nachricht geht trotzdem ans Team.${setManager}`);
    await view.press(setManager, view.hint());
    expect(view.dialog()).not.toBeNull();
    expect(view.service.saveTeamManagerSettings).not.toHaveBeenCalled();
  });

  it('gets the agent of the private conversation as a suggestion that only counts once it is saved', async () => {
    const view = await chat({ own: { agentId: 'claude', model: 'opus', effort: 'high' } });
    await view.write('@Manager Was ist als Nächstes dran?');
    await view.press(setManager, view.hint());
    const dialog = view.dialog()!;
    expect(dialog.querySelector<HTMLSelectElement>('.team-manager-fields select')!.value).toBe('claude');
    expect(dialog.textContent).toContain('Vorschlag: derselbe Agent wie in deinem privaten Gespräch. Er gilt erst, wenn du speicherst.');
    expect(view.service.saveTeamManagerSettings).not.toHaveBeenCalled();
    await view.press('Auswahl speichern', dialog);
    expect(view.service.saveTeamManagerSettings).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId, agentId: 'claude',
      model: 'opus', effort: 'high', memberQuestionsEnabled: false }));
    expect(view.dialog()).toBeNull();
    // The question is still there, now with somebody to ask.
    expect(view.field().value).toBe('@Manager Was ist als Nächstes dran?');
    expect(view.hint().textContent).toBe('Der Manager antwortet hier im Chat, für alle sichtbar.');
    await vi.waitFor(() => expect(document.activeElement).toBe(view.field()));
    expect(view.service.requestTeamManagerReply).not.toHaveBeenCalled();
  });

  it('keeps nothing when the owner closes the suggestion', async () => {
    const view = await chat({ own: { agentId: 'claude', model: null, effort: null } });
    await view.press(setManager);
    await act(async () => { view.dialog()!.querySelector<HTMLButtonElement>('header button')!.click(); });
    expect(view.dialog()).toBeNull();
    expect(view.service.saveTeamManagerSettings).not.toHaveBeenCalled();
    expect(view.host.querySelector('.team-manager-configure')!.textContent).toBe(setManager);
  });

  it.each([['is switched off', { ...claude, enabled: false }], ['cannot give advice', { ...claude, kind: 'gemini' as const }]])(
    'suggests nobody when the private agent %s', async (_, agent) => {
      const view = await chat({ own: { agentId: 'claude', model: null, effort: null }, agents: [codex, agent] });
      await view.press(setManager);
      expect(view.dialog()!.querySelector<HTMLSelectElement>('.team-manager-fields select')!.value).toBe('');
      expect(view.dialog()!.textContent).not.toContain('Vorschlag:');
    });

  it('still opens the choice when the private setting cannot be read', async () => {
    const view = await chat();
    view.service.workflowAgentSettings.mockRejectedValue(new Error('locked'));
    await view.press(setManager);
    expect(view.dialog()!.querySelector<HTMLSelectElement>('.team-manager-fields select')!.value).toBe('');
    expect(view.dialog()!.querySelector('[role=alert]')).toBeNull();
  });

  it('is not talked out of a manager that is already chosen', async () => {
    const view = await chat({ settings: nora, own: { agentId: 'claude', model: null, effort: null } });
    await act(async () => { view.host.querySelector<HTMLButtonElement>('.team-manager-configure')!.click(); });
    expect(view.dialog()!.querySelector<HTMLSelectElement>('.team-manager-fields select')!.value).toBe('codex');
    expect(view.dialog()!.textContent).not.toContain('Vorschlag:');
  });
});
